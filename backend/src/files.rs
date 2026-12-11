//! Salinan file hasil generate di database (tabel job_files) selama 72 jam, untuk dilihat admin.
//! Gambar disimpan langsung saat selesai. Video diunduh dari Nexabot oleh loop berkala begitu selesai (file Omni
//! di sana hanya bertahan 30 menit). Lewat 72 jam dihapus otomatis.
use crate::error::{ApiResult, AppError};
use crate::nexabot::{self, Engine};
use crate::state::AppState;
use axum::body::Body;
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::Response;

/// Lama file disimpan.
pub const KEEP_HOURS: i32 = 72;
/// Batas ukuran satu file (video 15 dtk 1080p jauh di bawah ini).
pub(crate) const MAX_BYTES: usize = 60 * 1024 * 1024;
/// Potongan terbesar per permintaan Range (memori server tetap kecil walau videonya besar).
const RANGE_CHUNK: i64 = 2 * 1024 * 1024;
/// Video yang selesai lebih lama dari ini sudah tidak dicoba diunduh (file Nexabot dihapus di menit ke-30).
const ARCHIVE_WINDOW_MINUTES: i32 = 28;

pub async fn save(db: &sqlx::PgPool, job_id: i64, mime: &str, bytes: &[u8]) -> Result<(), sqlx::Error> {
    if bytes.is_empty() || bytes.len() > MAX_BYTES {
        return Ok(());
    }
    sqlx::query(
        "INSERT INTO job_files (job_id, mime, size, data, expires_at) VALUES ($1, $2, $3, $4, now() + make_interval(hours => $5)) \
         ON CONFLICT (job_id) DO NOTHING",
    )
    .bind(job_id)
    .bind(mime)
    .bind(bytes.len() as i32)
    .bind(bytes)
    .bind(KEEP_HOURS)
    .execute(db)
    .await?;
    Ok(())
}

async fn download(state: &AppState, engine: Engine, upstream: &str) -> Result<Vec<u8>, String> {
    let mut res = nexabot::open_file(state, engine, upstream, None).await.map_err(|e| e.message)?;
    if res.content_length().is_some_and(|n| n as usize > MAX_BYTES) {
        return Err("file terlalu besar".into());
    }
    let mut buf = Vec::with_capacity(res.content_length().unwrap_or(0) as usize);
    while let Some(chunk) = res.chunk().await.map_err(|e| e.to_string())? {
        if buf.len() + chunk.len() > MAX_BYTES {
            return Err("file terlalu besar".into());
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(buf)
}

/// Unduh video yang baru selesai dan belum punya salinan. Dipanggil tiap menit; satu per satu supaya ringan.
pub async fn archive_videos(state: &AppState) -> Result<usize, sqlx::Error> {
    let rows: Vec<(i64, String, String)> = sqlx::query_as(
        "SELECT j.id, j.engine, j.upstream_id FROM gen_jobs j \
         WHERE j.kind = 'video' AND j.state = 'done' AND j.upstream_id NOT LIKE 'pending-%' \
         AND j.finished_at > now() - make_interval(mins => $1) \
         AND NOT EXISTS (SELECT 1 FROM job_files f WHERE f.job_id = j.id) \
         ORDER BY j.id LIMIT 10",
    )
    .bind(ARCHIVE_WINDOW_MINUTES)
    .fetch_all(&state.db)
    .await?;
    let mut saved = 0;
    for (id, engine, upstream) in rows {
        let Some(engine) = Engine::parse(&engine) else { continue };
        match download(state, engine, &upstream).await {
            Ok(bytes) => {
                save(&state.db, id, "video/mp4", &bytes).await?;
                saved += 1;
            }
            Err(error) => tracing::warn!(job = id, %error, "simpan salinan video gagal"),
        }
    }
    Ok(saved)
}

/// Salin file dari database ke disk per potongan 4 MB (memori tetap kecil walau videonya besar). false = tidak ada salinan.
pub async fn copy_to_file(db: &sqlx::PgPool, job_id: i64, dest: &std::path::Path) -> Result<bool, String> {
    use tokio::io::AsyncWriteExt;
    const CHUNK: i32 = 4 * 1024 * 1024;
    let size: Option<i32> = sqlx::query_scalar("SELECT size FROM job_files WHERE job_id = $1 AND expires_at > now()")
        .bind(job_id)
        .fetch_optional(db)
        .await
        .map_err(|e| e.to_string())?;
    let Some(size) = size else { return Ok(false) };
    let mut file = tokio::fs::File::create(dest).await.map_err(|e| e.to_string())?;
    let mut offset = 0i32;
    while offset < size {
        let part: Vec<u8> = sqlx::query_scalar("SELECT substring(data FROM $2 FOR $3) FROM job_files WHERE job_id = $1")
            .bind(job_id)
            .bind(offset + 1)
            .bind(CHUNK.min(size - offset))
            .fetch_one(db)
            .await
            .map_err(|e| e.to_string())?;
        if part.is_empty() {
            break;
        }
        file.write_all(&part).await.map_err(|e| e.to_string())?;
        offset += part.len() as i32;
    }
    file.flush().await.map_err(|e| e.to_string())?;
    Ok(true)
}

/// Hapus salinan yang sudah lewat 72 jam.
pub async fn purge(db: &sqlx::PgPool) -> Result<u64, sqlx::Error> {
    Ok(sqlx::query("DELETE FROM job_files WHERE expires_at < now()").execute(db).await?.rows_affected())
}

/// "bytes=a-b" / "bytes=a-" → (awal, akhir) inklusif, akhir dipotong ke ukuran file dan RANGE_CHUNK.
fn parse_range(h: &str, size: i64) -> Option<(i64, i64)> {
    let (a, b) = h.strip_prefix("bytes=")?.split_once('-')?;
    let (start, end) = if a.is_empty() {
        let n: i64 = b.parse().ok()?;
        ((size - n).max(0), size - 1)
    } else {
        let start: i64 = a.parse().ok()?;
        let end = if b.is_empty() { size - 1 } else { b.parse::<i64>().ok()?.min(size - 1) };
        (start, end)
    };
    (start <= end && start < size).then_some((start, end.min(start + RANGE_CHUNK - 1)))
}

/// Kirim salinan dari database bila ada dan belum kedaluwarsa. None = tidak ada salinan.
pub async fn serve(state: &AppState, job_id: i64, headers: &HeaderMap) -> ApiResult<Option<Response>> {
    let meta: Option<(String, i32)> =
        sqlx::query_as("SELECT mime, size FROM job_files WHERE job_id = $1 AND expires_at > now()").bind(job_id).fetch_optional(&state.db).await?;
    let Some((mime, size)) = meta else { return Ok(None) };
    let size = i64::from(size);
    let range = headers.get(header::RANGE).and_then(|v| v.to_str().ok());
    let (status, start, end) = match range {
        Some(r) => match parse_range(r, size) {
            Some((s, e)) => (StatusCode::PARTIAL_CONTENT, s, e),
            None => {
                return Response::builder()
                    .status(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header(header::CONTENT_RANGE, format!("bytes */{size}"))
                    .body(Body::empty())
                    .map(Some)
                    .map_err(|_| AppError::internal());
            }
        },
        None => (StatusCode::OK, 0, size - 1),
    };
    // substring() pada bytea dengan STORAGE EXTERNAL hanya membaca potongan yang diminta.
    let data: Vec<u8> = sqlx::query_scalar("SELECT substring(data FROM $2 FOR $3) FROM job_files WHERE job_id = $1")
        .bind(job_id)
        // substring() bytea menerima integer (bukan bigint); ukuran file dibatasi MAX_BYTES jadi selalu muat.
        .bind((start + 1) as i32)
        .bind((end - start + 1) as i32)
        .fetch_one(&state.db)
        .await?;
    let mut res = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CONTENT_LENGTH, data.len())
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CACHE_CONTROL, "private, max-age=3600");
    if status == StatusCode::PARTIAL_CONTENT {
        res = res.header(header::CONTENT_RANGE, format!("bytes {start}-{}/{size}", start + data.len() as i64 - 1));
    }
    res.body(Body::from(data)).map(Some).map_err(|_| AppError::internal())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn range_parsing() {
        assert_eq!(parse_range("bytes=0-", 100), Some((0, 99)));
        assert_eq!(parse_range("bytes=10-19", 100), Some((10, 19)));
        assert_eq!(parse_range("bytes=90-500", 100), Some((90, 99)));
        assert_eq!(parse_range("bytes=-10", 100), Some((90, 99)));
        assert_eq!(parse_range("bytes=100-", 100), None);
        assert_eq!(parse_range("bytes=x-", 100), None);
        let big = 10 * RANGE_CHUNK;
        assert_eq!(parse_range("bytes=0-", big), Some((0, RANGE_CHUNK - 1)));
    }
}
