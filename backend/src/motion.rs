//! Harness Motion Control: menyiapkan bahan dan prompt supaya hasil gerakan semirip mungkin dengan video referensi,
//! apa pun penyedianya (Nexabot Omni `r2v`, SnapGen Omni edit video, atau Kling lewat Josji).
//!
//! Yang dikerjakan di server sebelum dikirim:
//! - Video referensi: diunduh aman bila berupa link, dipotong maks 15 dtk (batas Omni), diubah ke H.264 30 fps 720p
//!   dengan rasio persis 9:16 atau 16:9 (rasio terdekat; dipotong tipis bila beda sedikit, latar blur bila jauh),
//!   faststart. Ukurannya jadi kecil & seragam sehingga penyedia tidak salah membaca rotasi, fps, atau rasio.
//! - Suara asli diambil terpisah (AAC dalam MP4) lalu ditempel ke hasil akhir (`mux_audio`), karena Omni membuat suaranya sendiri.
//! - Foto: dikecilkan ke sisi terpanjang 1280 px dan disimpan ulang sebagai JPEG (payload kecil, EXIF/rotasi beres).
//! - Prompt: instruksi motion transfer yang tegas ditaruh di awal (Omni hanya membaca bagian awal prompt), lalu
//!   tambahan dari pengguna. Maksimal 1.000 karakter.
use crate::error::AppError;
use axum::http::StatusCode;
use base64::Engine as _;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::OnceLock;
use std::time::Duration;
use tokio::sync::Semaphore;

/// Omni membuat paling panjang 15 dtk; video referensi lebih panjang dipotong.
pub const MAX_SECONDS: f64 = 15.0;
/// Omni butuh paling sedikit 3 dtk.
pub const MIN_SECONDS: f64 = 2.5;
/// Video sumber (unggahan/link) paling besar 60 MB.
const SOURCE_MAX_BYTES: usize = 60 * 1024 * 1024;
const PREP_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Subject {
    Person,
    Product,
}

impl Subject {
    pub fn parse(s: Option<&str>) -> Self {
        if s == Some("product") { Subject::Product } else { Subject::Person }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Subject::Person => "person",
            Subject::Product => "product",
        }
    }
}

/// Latar & arah hadap mengikuti video referensi atau foto.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Scene {
    Video,
    Image,
}

impl Scene {
    pub fn parse(s: Option<&str>) -> Self {
        if s == Some("image") { Scene::Image } else { Scene::Video }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Scene::Video => "video",
            Scene::Image => "image",
        }
    }
}

/// Bahan yang sudah siap dikirim ke penyedia mana pun.
pub struct Prepared {
    /// data:video/mp4;base64,…
    pub video: String,
    /// data:image/jpeg;base64,…
    pub image: String,
    /// "9:16" | "16:9"
    pub aspect: &'static str,
    /// Durasi video referensi setelah dipotong (dtk, dibulatkan, 3–15).
    pub duration_s: i64,
    /// Video sumber lebih panjang dari 15 dtk dan dipotong.
    pub trimmed: bool,
    /// Suara asli (AAC dalam MP4), bila video referensi bersuara.
    pub audio: Option<Vec<u8>>,
}

fn slots() -> &'static Semaphore {
    static S: OnceLock<Semaphore> = OnceLock::new();
    S.get_or_init(|| Semaphore::new(2))
}

fn work_dir() -> PathBuf {
    std::env::temp_dir().join("vj-motion")
}

fn bad(msg: &str) -> AppError {
    AppError::bad_request(msg)
}

/// Isi data URI video/gambar. Jenisnya dicek lagi oleh ffprobe.
fn decode_data_uri(s: &str, prefix: &str) -> Option<Vec<u8>> {
    let rest = s.strip_prefix(prefix)?;
    let (_, b64) = rest.split_once(";base64,")?;
    base64::engine::general_purpose::STANDARD.decode(b64.trim()).ok()
}

async fn fetch_video(raw: &str) -> Result<Vec<u8>, AppError> {
    let mut res = crate::mcp::safe_get(raw).await.map_err(|e| bad(&format!("Video referensi: {e}")))?;
    if res.content_length().is_some_and(|n| n as usize > SOURCE_MAX_BYTES) {
        return Err(bad("Video referensi terlalu besar (maks 60 MB)."));
    }
    let mut buf = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|_| bad("Unduhan video referensi terputus. Coba lagi."))? {
        if buf.len() + chunk.len() > SOURCE_MAX_BYTES {
            return Err(bad("Video referensi terlalu besar (maks 60 MB)."));
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(buf)
}

async fn fetch_image(raw: &str) -> Result<Vec<u8>, AppError> {
    crate::mcp::fetch_image(raw).await.map(|(_, b)| b).map_err(|e| bad(&format!("Foto: {e}")))
}

/// Rasio target: potret → 9:16, lanskap → 16:9.
pub fn target_aspect(w: u32, h: u32) -> &'static str {
    if h >= w { "9:16" } else { "16:9" }
}

/// Filter video ke 720p dengan rasio target. Beda rasio ≤ 15% dipotong tipis (komposisi tetap), lebih dari itu diletakkan
/// utuh di atas latar blur supaya tidak ada anggota badan yang terpotong.
pub fn video_filter(w: u32, h: u32) -> String {
    let (tw, th) = if target_aspect(w, h) == "9:16" { (720u32, 1280u32) } else { (1280, 720) };
    let src = w as f64 / h.max(1) as f64;
    let dst = tw as f64 / th as f64;
    let diff = (src / dst - 1.0).abs();
    if diff <= 0.15 {
        format!("fps=30,scale={tw}:{th}:force_original_aspect_ratio=increase:flags=lanczos,crop={tw}:{th},setsar=1,format=yuv420p")
    } else {
        // Latar = video itu sendiri diperbesar & diblur (bukan bingkai hitam yang bisa ikut ditiru AI).
        format!(
            "fps=30,split[a][b];[a]scale={tw}:{th}:force_original_aspect_ratio=increase,crop={tw}:{th},boxblur=24:2[bg];\
             [b]scale={tw}:{th}:force_original_aspect_ratio=decrease:flags=lanczos[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1,format=yuv420p"
        )
    }
}

/// Ukuran tampilan (sudah memperhitungkan rotasi dari HP).
async fn display_size(path: &Path) -> Result<(u32, u32, f64, bool), AppError> {
    let out = tokio::process::Command::new(crate::edit::ffprobe_bin())
        .args([
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height:stream_side_data=rotation:stream_tags=rotate:format=duration",
            "-of",
            "json",
        ])
        .arg(path)
        .kill_on_drop(true)
        .output()
        .await
        .map_err(|_| AppError::internal())?;
    let v: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap_or_default();
    let s = &v["streams"][0];
    let (w, h) = (s["width"].as_u64().unwrap_or(0) as u32, s["height"].as_u64().unwrap_or(0) as u32);
    if !out.status.success() || w == 0 || h == 0 {
        return Err(bad("File video referensi tidak bisa dibaca. Pakai MP4, MOV, atau WEBM."));
    }
    let rot = s["side_data_list"]
        .as_array()
        .into_iter()
        .flatten()
        .find_map(|d| d["rotation"].as_f64())
        .or_else(|| s["tags"]["rotate"].as_str().and_then(|r| r.parse().ok()))
        .unwrap_or(0.0);
    let turned = (rot.abs() as i64) % 180 == 90;
    let dur = v["format"]["duration"].as_str().and_then(|d| d.parse::<f64>().ok()).unwrap_or(0.0);
    let has_audio = has_audio(path).await;
    Ok(if turned { (h, w, dur, has_audio) } else { (w, h, dur, has_audio) })
}

async fn has_audio(path: &Path) -> bool {
    let out = tokio::process::Command::new(crate::edit::ffprobe_bin())
        .args(["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0"])
        .arg(path)
        .kill_on_drop(true)
        .output()
        .await;
    out.is_ok_and(|o| o.status.success() && !o.stdout.trim_ascii().is_empty())
}

async fn run_ffmpeg(args: &[String], dir: &Path) -> Result<(), String> {
    let run = crate::edit::ffmpeg_cmd().args(args).current_dir(dir).stdout(Stdio::null()).stderr(Stdio::piped()).kill_on_drop(true).output();
    let out = tokio::time::timeout(PREP_TIMEOUT, run).await.map_err(|_| "ffmpeg terlalu lama".to_string())?.map_err(|e| format!("ffmpeg: {e}"))?;
    if out.status.success() {
        Ok(())
    } else {
        let err = String::from_utf8_lossy(&out.stderr);
        Err(err.lines().rev().take(4).collect::<Vec<_>>().join(" | "))
    }
}

fn args(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

/// Siapkan foto + video referensi. `image` / `video` boleh data URI atau link publik.
pub async fn prepare(image: &str, video: &str) -> Result<Prepared, AppError> {
    let (image_bytes, video_bytes) = tokio::try_join!(
        async {
            if image.starts_with("data:image/") {
                decode_data_uri(image, "data:image/").ok_or_else(|| bad("Data foto tidak valid."))
            } else {
                fetch_image(image).await
            }
        },
        async {
            if video.starts_with("data:video/") {
                decode_data_uri(video, "data:video/").ok_or_else(|| bad("Data video referensi tidak valid."))
            } else {
                fetch_video(video).await
            }
        }
    )?;
    if video_bytes.len() > SOURCE_MAX_BYTES {
        return Err(bad("Video referensi terlalu besar (maks 60 MB)."));
    }

    let _slot = slots().acquire().await.map_err(|_| AppError::internal())?;
    let dir = work_dir().join(crate::util::random_hex(6));
    tokio::fs::create_dir_all(&dir).await.map_err(|_| AppError::internal())?;
    let result = prepare_in(&dir, &image_bytes, &video_bytes).await;
    let _ = tokio::fs::remove_dir_all(&dir).await;
    result
}

async fn prepare_in(dir: &Path, image_bytes: &[u8], video_bytes: &[u8]) -> Result<Prepared, AppError> {
    let failed = |stage: &str, e: String| {
        tracing::warn!(stage, error = %e, "siapkan bahan motion control gagal");
        AppError::new(StatusCode::UNPROCESSABLE_ENTITY, "File video atau foto tidak bisa diproses. Coba file lain (MP4/JPG).")
    };
    tokio::fs::write(dir.join("src.vid"), video_bytes).await.map_err(|_| AppError::internal())?;
    tokio::fs::write(dir.join("src.img"), image_bytes).await.map_err(|_| AppError::internal())?;

    let (w, h, dur, with_audio) = display_size(&dir.join("src.vid")).await?;
    if dur > 0.0 && dur < MIN_SECONDS {
        return Err(bad("Video referensi terlalu pendek (minimal 3 detik)."));
    }
    let take = if dur > 0.0 { dur.min(MAX_SECONDS) } else { MAX_SECONDS };
    let take_s = format!("{take:.3}");

    // Video: potong, 30 fps, 720p dengan rasio pasti, tanpa suara (suara disimpan terpisah).
    let mut v = args(&["-hide_banner", "-loglevel", "error", "-y", "-i", "src.vid", "-t"]);
    v.push(take_s.clone());
    v.extend(args(&["-map", "0:v:0", "-vf"]));
    v.push(video_filter(w, h));
    v.extend(args(&[
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-profile:v", "high", "-threads", "2", "-an", "-movflags", "+faststart", "ref.mp4",
    ]));
    run_ffmpeg(&v, dir).await.map_err(|e| failed("video", e))?;

    // Suara asli (bila ada), untuk ditempel ke hasil.
    let audio = if with_audio {
        let mut a = args(&["-hide_banner", "-loglevel", "error", "-y", "-i", "src.vid", "-t"]);
        a.push(take_s);
        // Muxer "ipod" (.m4a) tidak ada di ffmpeg ramping server: simpan sebagai MP4 berisi AAC saja.
        a.extend(args(&["-map", "0:a:0", "-vn", "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-ar", "44100", "-f", "mp4", "audio.mp4"]));
        match run_ffmpeg(&a, dir).await {
            Ok(()) => tokio::fs::read(dir.join("audio.mp4")).await.ok().filter(|b| b.len() > 1024),
            Err(e) => {
                tracing::warn!(error = %e, "ambil suara asli gagal, dilewati");
                None
            }
        }
    } else {
        None
    };

    // Foto: sisi terpanjang maks 1280 px, JPEG.
    let i = args(&[
        "-hide_banner", "-loglevel", "error", "-y", "-i", "src.img", "-frames:v", "1", "-vf",
        "scale='if(gt(iw,ih),min(1280,iw),-2)':'if(gt(iw,ih),-2,min(1280,ih))':flags=lanczos,format=yuvj420p", "-q:v", "2", "img.jpg",
    ]);
    run_ffmpeg(&i, dir).await.map_err(|e| failed("image", e))?;

    let (video, image) = tokio::try_join!(tokio::fs::read(dir.join("ref.mp4")), tokio::fs::read(dir.join("img.jpg"))).map_err(|_| AppError::internal())?;
    let b64 = |b: &[u8]| base64::engine::general_purpose::STANDARD.encode(b);
    Ok(Prepared {
        video: format!("data:video/mp4;base64,{}", b64(&video)),
        image: format!("data:image/jpeg;base64,{}", b64(&image)),
        aspect: target_aspect(w, h),
        duration_s: (take.round() as i64).clamp(3, 15),
        trimmed: dur > MAX_SECONDS + 0.05,
        audio,
    })
}

/// Prompt motion transfer untuk Omni. Instruksi inti di depan (Omni hanya memakai bagian awal prompt).
pub fn build_prompt(subject: Subject, scene: Scene, extra: &str) -> String {
    let who = match subject {
        Subject::Person => {
            "Motion transfer. Recreate the reference video shot for shot with the person from the reference image as the performer. \
             Copy the exact body motion frame by frame: every pose, gesture, hand and finger position, head turn, facial expression, \
             lip movement, step, timing and rhythm. Keep the same camera angle, framing, zoom and camera movement. \
             The performer must keep the exact identity of the image: same face, hairstyle, skin tone, body shape, outfit, colors and accessories. "
        }
        Subject::Product => {
            "Motion transfer. Recreate the reference video shot for shot, replacing the main object with the product from the reference image. \
             Copy the exact movement, rotation, hand interactions, timing and rhythm frame by frame, and the same camera angle, framing and camera movement. \
             The product must keep its exact shape, colors, label, logo and text from the image, sharp and readable. "
        }
    };
    let place = match scene {
        Scene::Video => "Keep the background, location and lighting of the reference video. ",
        Scene::Image => "Use the background and lighting from the reference image, while keeping the reference video's motion and camera. ",
    };
    let quality = "Photorealistic, natural skin and fabric texture, realistic physics, stable anatomy, no morphing, no extra people or limbs, \
                   no text overlay, no watermark.";
    let mut p = format!("{who}{place}{quality}");
    let extra = extra.split_whitespace().collect::<Vec<_>>().join(" ");
    if !extra.is_empty() {
        let room = crate::nexabot::OMNI_PROMPT_MAX.saturating_sub(p.chars().count() + 8);
        let extra: String = extra.chars().take(room).collect();
        p.push_str(" Notes: ");
        p.push_str(&extra);
    }
    p.chars().take(crate::nexabot::OMNI_PROMPT_MAX).collect()
}

/// Tempel suara asli video referensi ke hasil (`input` → `dir/out-audio.mp4`). Video tidak di-encode ulang.
pub async fn mux_audio(input: &Path, audio: &[u8], dir: &Path) -> Result<PathBuf, String> {
    tokio::fs::write(dir.join("ref-audio.mp4"), audio).await.map_err(|e| e.to_string())?;
    let input_s = input.to_string_lossy().to_string();
    let mut a = args(&["-hide_banner", "-loglevel", "error", "-y", "-i"]);
    a.push(input_s);
    a.extend(args(&[
        "-i", "ref-audio.mp4", "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "128k", "-shortest", "-movflags", "+faststart",
        "out-audio.mp4",
    ]));
    run_ffmpeg(&a, dir).await?;
    Ok(dir.join("out-audio.mp4"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rasio_terdekat() {
        assert_eq!(target_aspect(1080, 1920), "9:16");
        assert_eq!(target_aspect(1080, 1080), "9:16");
        assert_eq!(target_aspect(1920, 1080), "16:9");
    }

    #[test]
    fn beda_tipis_dipotong_beda_jauh_dibingkai() {
        assert!(video_filter(1080, 1920).contains("crop=720:1280"));
        assert!(video_filter(1080, 1350).contains("boxblur") && video_filter(1080, 1350).contains("overlay"));
        assert!(video_filter(1920, 1080).contains("crop=1280:720"));
        assert!(video_filter(1080, 1920).starts_with("fps=30,"));
    }

    #[test]
    fn prompt_inti_di_depan_dan_dibatasi() {
        let p = build_prompt(Subject::Person, Scene::Video, "latar hangat");
        assert!(p.starts_with("Motion transfer."));
        assert!(p.ends_with("Notes: latar hangat"));
        let long = "x ".repeat(2000);
        let p = build_prompt(Subject::Product, Scene::Image, &long);
        assert!(p.chars().count() <= crate::nexabot::OMNI_PROMPT_MAX);
        assert!(p.contains("product"));
        assert!(p.contains("background and lighting from the reference image"));
    }

    /// `MOTION_SAMPLES=dir MOTION_IMAGE=foto.jpg cargo test --bin ugc-server motion::tests::siapkan_contoh -- --ignored --nocapture`
    #[tokio::test]
    #[ignore]
    async fn siapkan_contoh() {
        let dir = std::env::var("MOTION_SAMPLES").expect("MOTION_SAMPLES");
        let img = std::fs::read(std::env::var("MOTION_IMAGE").expect("MOTION_IMAGE")).unwrap();
        let img = format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(img));
        for entry in std::fs::read_dir(&dir).unwrap() {
            let path = entry.unwrap().path();
            let ext = path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_string();
            let mime = match ext.as_str() {
                "mp4" => "mp4",
                "mov" => "quicktime",
                "webm" => "webm",
                _ => continue,
            };
            let vid = format!("data:video/{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(std::fs::read(&path).unwrap()));
            let t0 = std::time::Instant::now();
            match prepare(&img, &vid).await {
                Ok(p) => {
                    let name = path.file_stem().unwrap().to_string_lossy().to_string();
                    let raw = |uri: &str| base64::engine::general_purpose::STANDARD.decode(uri.split_once(";base64,").unwrap().1).unwrap();
                    std::fs::write(format!("{dir}/out/{name}.mp4"), raw(&p.video)).unwrap();
                    std::fs::write(format!("{dir}/out/{name}.jpg"), raw(&p.image)).unwrap();
                    if let Some(a) = &p.audio {
                        std::fs::write(format!("{dir}/out/{name}-audio.mp4"), a).unwrap();
                    }
                    println!(
                        "{name}: {} ms, aspect {}, {} dtk, potong {}, video {} KB, foto {} KB, suara {:?} KB",
                        t0.elapsed().as_millis(),
                        p.aspect,
                        p.duration_s,
                        p.trimmed,
                        p.video.len() * 3 / 4 / 1024,
                        p.image.len() * 3 / 4 / 1024,
                        p.audio.as_ref().map(|a| a.len() / 1024)
                    );
                }
                Err(e) => println!("{}: DITOLAK {}", path.display(), e.message),
            }
        }
    }
}
