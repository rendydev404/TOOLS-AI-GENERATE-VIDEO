//! Hapus watermark ✦ Gemini (pojok kanan bawah) dari video Omni/Veo sebelum pengguna melihatnya.
//!
//! Caranya sama dengan mesin "Remove WM" Nexabot (gemini-watermark-remover, MIT): watermark adalah logo putih yang
//! ditempel dengan alpha tetap, jadi piksel asli bisa dihitung balik: asli = (w − α·255) / (1 − α). Peta α per resolusi
//! diukur dari video hasil Omni (backend/tools/wm), lalu pita tepi 2–3 px dihaluskan untuk sisa artefak kompresi.
//! Hanya kotak kecil di sekitar logo yang dihitung; sisa video hanya di-encode ulang (libx264, 2 thread, nice 10).
//!
//! Alur: penyedia (Nexabot/SnapGen) selesai → job tetap 'processing' dengan finished_at terisi → `worker` mengunduh, mengecek watermark
//! (korelasi rata-rata frame dengan peta α), membersihkan, menyimpan ke job_files (72 jam), lalu job jadi 'done'.
//! Video dari link produk (purpose 'link') diselesaikan `link_render::worker`: dibersihkan dengan cara yang sama, lalu
//! ucapannya dicek dan diberi subtitle.
//! Bila pembersihan gagal, video asli tetap diberikan (kredit pengguna tidak hangus), dicatat di log.
use crate::nexabot::Engine;
use crate::state::AppState;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::OnceLock;
use std::time::Duration;
use tokio::io::AsyncReadExt;
use tokio::sync::Notify;

const ALPHA_720_PNG: &[u8] = include_bytes!("../assets/wm/alpha_720.png");
const BAND_720_PNG: &[u8] = include_bytes!("../assets/wm/band_720.png");
const ALPHA_720_GRAY: &[u8] = include_bytes!("../assets/wm/alpha_720.gray");
const ALPHA_1080_PNG: &[u8] = include_bytes!("../assets/wm/alpha_1080.png");
const BAND_1080_PNG: &[u8] = include_bytes!("../assets/wm/band_1080.png");
const ALPHA_1080_GRAY: &[u8] = include_bytes!("../assets/wm/alpha_1080.gray");

/// Korelasi minimum rata-rata frame dengan peta α supaya dianggap ada watermark. Video bertanda: 0,68–0,97;
/// video bersih: −0,1–0,06.
const MIN_NCC: f64 = 0.4;
/// Batas waktu satu pembersihan (video 15 dtk 1080p jauh di bawah ini).
const CLEAN_TIMEOUT: Duration = Duration::from_secs(5 * 60);
/// Unduhan dari Nexabot gagal terus selama ini sejak selesai: berikan apa adanya (file Omni hilang di menit ke-30).
const GIVE_UP_MINUTES: i32 = 25;

/// Letak & peta watermark untuk satu ukuran video.
#[derive(Debug, PartialEq)]
pub struct Geometry {
    /// Sisi kotak yang dihitung (logo + margin), piksel.
    pub size: u32,
    pub x: u32,
    pub y: u32,
    alpha_png: &'static [u8],
    band_png: &'static [u8],
    alpha_gray: &'static [u8],
    /// Kekuatan penghalusan pita tepi.
    sigma: &'static str,
}

/// Watermark diskalakan menurut sisi pendek video: 720 → logo 48 px, pusatnya 120 px dari tepi kanan & bawah;
/// 1080 → 72 px, 180 px. Ukuran lain belum pernah dihasilkan, jadi dilewati.
pub fn geometry(width: u32, height: u32) -> Option<Geometry> {
    let (size, centre, alpha_png, band_png, alpha_gray, sigma) = match width.min(height) {
        720 => (64, 120, ALPHA_720_PNG, BAND_720_PNG, ALPHA_720_GRAY, "1.5"),
        1080 => (96, 180, ALPHA_1080_PNG, BAND_1080_PNG, ALPHA_1080_GRAY, "2"),
        _ => return None,
    };
    let x = width.checked_sub(centre + size / 2)?;
    let y = height.checked_sub(centre + size / 2)?;
    Some(Geometry { size, x, y, alpha_png, band_png, alpha_gray, sigma })
}

/// Korelasi (NCC) dua gambar abu-abu berukuran sama.
fn ncc(a: &[f64], b: &[u8]) -> f64 {
    let n = a.len().min(b.len()) as f64;
    if n == 0.0 {
        return 0.0;
    }
    let ma = a.iter().sum::<f64>() / n;
    let mb = b.iter().map(|&v| v as f64).sum::<f64>() / n;
    let (mut ab, mut aa, mut bb) = (0.0, 0.0, 0.0);
    for (x, &y) in a.iter().zip(b) {
        let (dx, dy) = (x - ma, y as f64 - mb);
        ab += dx * dy;
        aa += dx * dx;
        bb += dy * dy;
    }
    if aa <= 0.0 || bb <= 0.0 { 0.0 } else { ab / (aa * bb).sqrt() }
}

/// Rata-rata kotak watermark dari 2 frame per detik, dibandingkan dengan peta α.
async fn detect(input: &Path, g: &Geometry) -> Result<f64, String> {
    Ok(ncc(&mean_box(input, g).await?, g.alpha_gray))
}

/// Rata-rata (abu-abu) kotak watermark dari 2 frame per detik.
async fn mean_box(input: &Path, g: &Geometry) -> Result<Vec<f64>, String> {
    let filter = format!("fps=2,crop={s}:{s}:{x}:{y},format=gray", s = g.size, x = g.x, y = g.y);
    let mut child = crate::edit::ffmpeg_cmd()
        .args(["-hide_banner", "-loglevel", "error", "-threads", "1", "-i"])
        .arg(input)
        .args(["-vf", &filter, "-f", "rawvideo", "-"])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("ffmpeg: {e}"))?;
    let mut stdout = child.stdout.take().ok_or("ffmpeg tanpa stdout")?;
    let px = (g.size * g.size) as usize;
    let mut sum = vec![0f64; px];
    let mut frame = vec![0u8; px];
    let mut frames = 0u32;
    loop {
        match stdout.read_exact(&mut frame).await {
            Ok(_) => {
                for (s, &v) in sum.iter_mut().zip(&frame) {
                    *s += v as f64;
                }
                frames += 1;
            }
            Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(e) => return Err(e.to_string()),
        }
    }
    let status = child.wait().await.map_err(|e| e.to_string())?;
    if !status.success() || frames == 0 {
        return Err("frame tidak bisa dibaca".into());
    }
    Ok(sum.into_iter().map(|v| v / frames as f64).collect())
}

/// Argumen ffmpeg pembersihan. Rumus per kanal RGB: x = piksel bertanda, y = α·255.
pub fn clean_args(input: &str, g: &Geometry, fps: &str, output: &str) -> Vec<String> {
    let e = "if(lt(y\\,1)\\,x\\,clip(255*(x-y)/max(255-y\\,1)\\,0\\,255))";
    let graph = format!(
        "[0:v]split[m][c];[c]crop={s}:{s}:{x}:{y},format=gbrp[cr];[1:v]format=gbrp[al];[2:v]format=gbrp[bd];\
         [cr][al]lut2=c0='{e}':c1='{e}':c2='{e}':shortest=1,split[r1][r2];[r2]gblur=sigma={sg}[bl];\
         [r1][bl][bd]maskedmerge[fx];[m][fx]overlay={x}:{y}:shortest=1,format=yuv420p[v]",
        s = g.size,
        x = g.x,
        y = g.y,
        sg = g.sigma,
    );
    [
        "-hide_banner", "-loglevel", "error", "-y", "-threads", "1", "-i", input, "-loop", "1", "-framerate", fps, "-i", "alpha.png",
        "-loop", "1", "-framerate", fps, "-i", "band.png", "-filter_complex", &graph, "-map", "[v]", "-map", "0:a?", "-c:v", "libx264",
        "-preset", "veryfast", "-crf", "18", "-threads", "2", "-c:a", "copy", "-movflags", "+faststart", output,
    ]
    .iter()
    .map(|s| s.to_string())
    .collect()
}

/// Laju frame video (mis. "24/1") untuk peta α yang diulang, supaya jumlah frame hasil sama dengan aslinya.
async fn frame_rate(input: &Path) -> String {
    let out = tokio::process::Command::new(crate::edit::ffprobe_bin())
        .args(["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=r_frame_rate", "-of", "csv=p=0"])
        .arg(input)
        .kill_on_drop(true)
        .output()
        .await;
    let rate = out.ok().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default();
    let valid = !rate.is_empty() && rate.len() < 16 && rate.bytes().all(|c| c.is_ascii_digit() || c == b'/') && !rate.starts_with("0");
    if valid { rate } else { "24".into() }
}

#[derive(Debug, PartialEq)]
pub enum Outcome {
    /// Watermark dihapus.
    Cleaned { ncc: f64, secs: f64 },
    /// Tidak ada watermark di tempat yang diharapkan (atau ukuran belum dikenal): file asli dipakai.
    Untouched { reason: String },
}

/// Bersihkan `input` ke `dir/out.mp4` bila ada watermark. Ok(Untouched) = pakai file asli.
pub async fn clean_file(input: &Path, dir: &Path) -> Result<Outcome, String> {
    let info = crate::edit::probe(input).await?;
    let (Some(w), Some(h)) = (info.width, info.height) else { return Ok(Outcome::Untouched { reason: "tanpa video".into() }) };
    let Some(g) = geometry(w, h) else { return Ok(Outcome::Untouched { reason: format!("ukuran {w}x{h} belum dikenal") }) };
    let score = detect(input, &g).await?;
    if score < MIN_NCC {
        return Ok(Outcome::Untouched { reason: format!("watermark tidak terdeteksi (ncc {score:.2})") });
    }
    tokio::fs::write(dir.join("alpha.png"), g.alpha_png).await.map_err(|e| e.to_string())?;
    tokio::fs::write(dir.join("band.png"), g.band_png).await.map_err(|e| e.to_string())?;
    let fps = frame_rate(input).await;
    let input_s = input.to_string_lossy().to_string();
    let args = clean_args(&input_s, &g, &fps, "out.mp4");
    let t0 = std::time::Instant::now();
    let run = crate::edit::ffmpeg_cmd().args(&args).current_dir(dir).stdout(Stdio::null()).stderr(Stdio::piped()).kill_on_drop(true).output();
    let out = tokio::time::timeout(CLEAN_TIMEOUT, run).await.map_err(|_| "ffmpeg terlalu lama".to_string())?.map_err(|e| format!("ffmpeg: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(err.lines().rev().take(5).collect::<Vec<_>>().join(" | "));
    }
    Ok(Outcome::Cleaned { ncc: score, secs: t0.elapsed().as_secs_f64() })
}

fn notify() -> &'static Notify {
    static N: OnceLock<Notify> = OnceLock::new();
    N.get_or_init(Notify::new)
}

/// Bangunkan worker (dipanggil saat Nexabot melaporkan video selesai).
pub fn wake() {
    notify().notify_one();
}

fn work_dir() -> PathBuf {
    std::env::temp_dir().join("vj-wm")
}

/// Unduh, bersihkan, simpan ke job_files, lalu tandai selesai. Err = coba lagi nanti (unduhan gagal).
async fn process(state: &AppState, job_id: i64, engine: Engine, upstream: &str) -> Result<(), String> {
    let dir = work_dir().join(format!("{job_id}-{}", crate::util::random_hex(4)));
    tokio::fs::create_dir_all(&dir).await.map_err(|e| e.to_string())?;
    let result = async {
        let input = dir.join("in.mp4");
        let res = crate::video_route::open_file(state, job_id, engine, upstream, None).await.map_err(|e| e.message)?;
        crate::edit::stream_to_file(res, &input).await?;
        let file = match clean_file(&input, &dir).await {
            Ok(Outcome::Cleaned { ncc, secs }) => {
                tracing::info!(job = job_id, ncc = format!("{ncc:.2}"), secs = format!("{secs:.1}"), "watermark dihapus");
                dir.join("out.mp4")
            }
            Ok(Outcome::Untouched { reason }) => {
                tracing::info!(job = job_id, %reason, "video dipakai apa adanya");
                input
            }
            Err(error) => {
                tracing::error!(job = job_id, %error, "hapus watermark gagal, video asli diberikan");
                input
            }
        };
        // Motion Control lewat Omni: tempel suara asli video referensi (Kling/Josji sudah menyimpannya sendiri).
        let audio: Option<Vec<u8>> = sqlx::query_scalar("SELECT motion_audio FROM video_routes WHERE job_id = $1 AND provider <> 'josji'")
            .bind(job_id)
            .fetch_optional(&state.db)
            .await
            .map_err(|e| e.to_string())?
            .flatten();
        let file = match audio {
            Some(a) => match crate::motion::mux_audio(&file, &a, &dir).await {
                Ok(out) => {
                    tracing::info!(job = job_id, "suara asli video referensi ditempel");
                    out
                }
                Err(error) => {
                    tracing::warn!(job = job_id, %error, "tempel suara asli gagal, video tanpa suara asli diberikan");
                    file
                }
            },
            None => file,
        };
        let bytes = tokio::fs::read(&file).await.map_err(|e| e.to_string())?;
        crate::files::save(&state.db, job_id, "video/mp4", &bytes).await.map_err(|e| e.to_string())?;
        let _ = sqlx::query("UPDATE video_routes SET motion_audio = NULL WHERE job_id = $1 AND motion_audio IS NOT NULL").bind(job_id).execute(&state.db).await;
        mark_done(state, job_id).await.map_err(|e| e.to_string())?;
        crate::videos::save_thumb(state, job_id, &file).await;
        Ok(())
    }
    .await;
    let _ = tokio::fs::remove_dir_all(&dir).await;
    result
}

async fn mark_done(state: &AppState, job_id: i64) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE gen_jobs SET state = 'done' WHERE id = $1 AND state = 'processing'").bind(job_id).execute(&state.db).await?;
    Ok(())
}

/// Video yang perlu diproses: selesai di Nexabot tapi belum punya salinan bersih. Termasuk video 'done' yang
/// selesai sebelum fitur ini aktif (masih dalam 28 menit, file Nexabot masih ada).
async fn pending(state: &AppState) -> Result<Vec<(i64, String, String, bool)>, sqlx::Error> {
    sqlx::query_as(
        "SELECT j.id, j.engine, j.upstream_id, j.finished_at < now() - make_interval(mins => $1) FROM gen_jobs j \
         WHERE j.kind = 'video' AND j.purpose <> 'link' AND j.engine IN ('omni', 'veo') AND j.finished_at > now() - interval '28 minutes' \
         AND j.state IN ('processing', 'done') \
         AND NOT EXISTS (SELECT 1 FROM job_files f WHERE f.job_id = j.id) \
         ORDER BY j.finished_at LIMIT 20",
    )
    .bind(GIVE_UP_MINUTES)
    .fetch_all(&state.db)
    .await
}

/// Satu per satu (hemat CPU/RAM), dibangunkan saat ada video selesai, dan tiap 20 detik sebagai cadangan.
pub async fn worker(state: AppState) {
    if !state.cfg.generate_enabled() {
        return;
    }
    let _ = tokio::fs::remove_dir_all(work_dir()).await;
    loop {
        match pending(&state).await {
            Ok(rows) => {
                for (id, engine, upstream, stale) in rows {
                    let Some(engine) = Engine::parse(&engine) else { continue };
                    if let Err(error) = process(&state, id, engine, &upstream).await {
                        tracing::warn!(job = id, %error, "proses video selesai gagal, dicoba lagi");
                        if stale {
                            // File di Nexabot sudah hampir/sudah hilang: tampilkan saja (diputar langsung dari Nexabot).
                            if let Err(err) = mark_done(&state, id).await {
                                tracing::warn!(job = id, error = %err, "tandai selesai gagal");
                            }
                        }
                    }
                }
            }
            Err(err) => tracing::warn!(error = %err, "cek video selesai gagal"),
        }
        let _ = tokio::time::timeout(Duration::from_secs(20), notify().notified()).await;
    }
}

/// `ugc-server --selftest-edit`: pastikan filter pembersihan & deteksi didukung ffmpeg di image.
pub async fn selftest(dir: &Path) -> Result<String, String> {
    let ff = |args: Vec<String>| async move {
        let o = tokio::process::Command::new(crate::edit::ffmpeg_bin()).args(&args).current_dir(dir).kill_on_drop(true).output().await.map_err(|e| e.to_string())?;
        if o.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&o.stderr).lines().rev().take(8).collect::<Vec<_>>().join("\n")) }
    };
    // Video uji 720x1280 dengan watermark tiruan: logo putih memakai peta α yang sama.
    tokio::fs::write(dir.join("wm_alpha.png"), ALPHA_720_PNG).await.map_err(|e| e.to_string())?;
    let g = geometry(720, 1280).ok_or("geometri")?;
    ff([
        "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=0x3A5A7A:s=720x1280:r=24:d=3",
        "-loop", "1", "-framerate", "24", "-i", "wm_alpha.png", "-f", "lavfi", "-i", "sine=d=3",
        "-filter_complex", &format!(
            "[0:v]split[m][c];[c]crop={s}:{s}:{x}:{y},format=gbrp[cr];[1:v]format=gbrp[al];\
             [cr][al]lut2=c0='x+y*(255-x)/255':c1='x+y*(255-x)/255':c2='x+y*(255-x)/255':shortest=1[l];\
             [m][l]overlay={x}:{y}:shortest=1,format=yuv420p[v]",
            s = g.size, x = g.x, y = g.y
        ),
        "-map", "[v]", "-map", "2:a", "-c:v", "libx264", "-threads", "1", "-c:a", "aac", "-shortest", "wm_in.mp4",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect())
    .await?;
    let out = clean_file(&dir.join("wm_in.mp4"), dir).await?;
    let Outcome::Cleaned { ncc, secs } = out else { return Err(format!("watermark tiruan tidak terdeteksi: {out:?}")) };
    // Latar polos: sisa logo terlihat sebagai beda terang di kotak. Video tiruan memakai kompresi berbeda dari
    // watermark asli (peta α diukur dari video asli), jadi cukup dicek turun jauh, bukan nol.
    let spread = |v: &[f64]| v.iter().fold((f64::MAX, f64::MIN), |(lo, hi), &x| (lo.min(x), hi.max(x)));
    let (lo0, hi0) = spread(&mean_box(&dir.join("wm_in.mp4"), &g).await?);
    let (lo, hi) = spread(&mean_box(&dir.join("out.mp4"), &g).await?);
    if hi - lo > 0.3 * (hi0 - lo0) {
        return Err(format!("sisa watermark setelah dibersihkan: beda terang {:.1} (awal {:.1})", hi - lo, hi0 - lo0));
    }
    let info = crate::edit::probe(&dir.join("out.mp4")).await?;
    if info.width != Some(720) || info.height != Some(1280) || !info.has_audio {
        return Err(format!("hasil bersih tidak sesuai: {:?}x{:?}, audio {}", info.width, info.height, info.has_audio));
    }
    Ok(format!("hapus watermark OK: ncc {ncc:.2}, beda terang {:.1} → {:.1}, {secs:.2} dtk", hi0 - lo0, hi - lo))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn geometry_follows_short_side() {
        let v = geometry(720, 1280).unwrap();
        assert_eq!((v.size, v.x, v.y), (64, 568, 1128));
        let h = geometry(1920, 1080).unwrap();
        assert_eq!((h.size, h.x, h.y), (96, 1692, 852));
        let h720 = geometry(1280, 720).unwrap();
        assert_eq!((h720.x, h720.y), (1128, 568));
        let v1080 = geometry(1080, 1920).unwrap();
        assert_eq!((v1080.x, v1080.y), (852, 1692));
        assert!(geometry(640, 360).is_none());
        // posisi genap: overlay di yuv420p tidak bergeser setengah piksel
        for g in [v, h, h720, v1080] {
            assert!(g.x % 2 == 0 && g.y % 2 == 0);
        }
    }

    #[test]
    fn alpha_maps_match_their_box() {
        assert_eq!(ALPHA_720_GRAY.len(), 64 * 64);
        assert_eq!(ALPHA_1080_GRAY.len(), 96 * 96);
        // logo putih dengan α puncak ±0,3 (nilai ±75 dari 255)
        assert!((60..=90).contains(ALPHA_720_GRAY.iter().max().unwrap()));
        assert!((60..=90).contains(ALPHA_1080_GRAY.iter().max().unwrap()));
    }

    #[test]
    fn ncc_detects_same_shape() {
        let a: Vec<f64> = ALPHA_720_GRAY.iter().map(|&v| 40.0 + v as f64 * 0.7).collect();
        assert!(ncc(&a, ALPHA_720_GRAY) > 0.99);
        let flat = vec![100.0; ALPHA_720_GRAY.len()];
        assert_eq!(ncc(&flat, ALPHA_720_GRAY), 0.0);
    }

    #[test]
    fn clean_args_crop_and_overlay_same_spot() {
        let g = geometry(1920, 1080).unwrap();
        let args = clean_args("in.mp4", &g, "24/1", "out.mp4").join(" ");
        assert!(args.contains("crop=96:96:1692:852"));
        assert!(args.contains("overlay=1692:852"));
        assert!(args.contains("-framerate 24/1"));
        assert!(args.contains("-c:a copy"));
    }
}
