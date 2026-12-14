//! Editing video untuk AI agent (lewat MCP saja, tanpa tampilan di aplikasi). AI mengirim timeline JSON (klip,
//! transisi, teks, subtitle, musik, logo, ukuran), server merakitnya dengan ffmpeg di latar belakang, lalu hasilnya
//! disimpan seperti video lain (job_files 72 jam + tautan /v/…). Biaya 1 kredit per hasil, dikembalikan bila gagal.
//!
//! Render satu per satu (semaphore) dan ffmpeg dibatasi 2 thread supaya VPS tetap ringan.
use crate::auth::User;
use crate::credits;
use crate::error::AppError;
use crate::generate::{self, JobDetail};
use crate::nexabot::{self, Engine};
use crate::state::AppState;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::Semaphore;

pub const EDIT_CREDITS: i32 = 1;
pub const MAX_TOTAL_SECS: f64 = 120.0;
const MAX_CLIPS: usize = 30;
const MAX_TEXTS: usize = 80;
const MAX_AUDIO: usize = 8;
const MAX_OVERLAYS: usize = 10;
const MAX_LAYERS: usize = 6;
pub const LAYER_POSITIONS: [&str; 12] = [
    "top_left", "top_right", "bottom_left", "bottom_right", "center", "top", "bottom", "full", "left_half", "right_half", "top_half", "bottom_half",
];
const SOURCE_MAX_BYTES: u64 = 200 * 1024 * 1024;
const RENDER_TIMEOUT: Duration = Duration::from_secs(15 * 60);
const FPS: u32 = 30;
/// Thread decoder per bahan. Default ffmpeg = semua core per input, sehingga timeline dengan banyak klip memakai
/// ratusan MB RAM untuk buffer decoder. 1 thread per input cukup karena encoder/filter yang jadi leher botol.
const DEC_THREADS: &str = "1";
/// Penskala cepat: perbedaan kualitas dengan bicubic tidak terlihat untuk ukuran yang mirip (hasil AI 720p → 720p).
const SWS: &str = "bilinear";
pub const TRANSITIONS: [&str; 20] = [
    "fade", "dissolve", "fadeblack", "fadewhite", "wipeleft", "wiperight", "wipeup", "wipedown", "slideleft", "slideright",
    "slideup", "slidedown", "smoothleft", "smoothright", "circleopen", "circleclose", "zoomin", "pixelize", "radial", "hblur",
];

pub(crate) fn ffmpeg_bin() -> String {
    std::env::var("FFMPEG_BIN").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "ffmpeg".into())
}
pub(crate) fn ffprobe_bin() -> String {
    std::env::var("FFPROBE_BIN").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "ffprobe".into())
}
fn font_dir() -> PathBuf {
    PathBuf::from(std::env::var("FONT_DIR").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "assets/fonts".into()))
}

/// Pengaturan performa render yang bisa diubah lewat env tanpa build ulang (default = hasil pengukuran).
fn tune(key: &str, default: &str) -> String {
    std::env::var(key).ok().filter(|v| !v.is_empty() && v.len() < 100).unwrap_or_else(|| default.to_string())
}

/// ffmpeg dengan prioritas CPU rendah (`nice -n 10` di Linux) supaya permintaan web tetap cepat saat ada render.
pub(crate) fn ffmpeg_cmd() -> Command {
    #[cfg(unix)]
    {
        static NICE: OnceLock<bool> = OnceLock::new();
        let has_nice = *NICE.get_or_init(|| std::process::Command::new("nice").arg("true").status().is_ok_and(|s| s.success()));
        if has_nice {
            let mut c = Command::new("nice");
            c.args(["-n", "10"]).arg(ffmpeg_bin());
            return c;
        }
    }
    Command::new(ffmpeg_bin())
}

/// Render yang menunggu + berjalan. Lebih dari MAX_QUEUE = ditolak dulu (server tidak kebanjiran pekerjaan).
static QUEUED: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
const MAX_QUEUE: usize = 8;

fn slots() -> &'static Semaphore {
    static S: OnceLock<Semaphore> = OnceLock::new();
    S.get_or_init(|| Semaphore::new(1))
}

/// Persen kemajuan render per job (di memori; hilang saat restart, job yang terputus dikembalikan kreditnya).
fn progress() -> &'static Mutex<HashMap<i64, u8>> {
    static P: OnceLock<Mutex<HashMap<i64, u8>>> = OnceLock::new();
    P.get_or_init(Default::default)
}

/// ffmpeg tersedia? Dicek sekali.
pub async fn available() -> bool {
    static OK: tokio::sync::OnceCell<bool> = tokio::sync::OnceCell::const_new();
    *OK.get_or_init(|| async {
        let ok = Command::new(ffmpeg_bin()).arg("-version").stdout(Stdio::null()).stderr(Stdio::null()).status().await.is_ok_and(|s| s.success())
            && Command::new(ffprobe_bin()).arg("-version").stdout(Stdio::null()).stderr(Stdio::null()).status().await.is_ok_and(|s| s.success());
        if !ok {
            tracing::warn!("ffmpeg/ffprobe tidak ditemukan: fitur edit video MCP nonaktif");
        }
        ok
    })
    .await
}

// ---------------------------------------------------------------- Rujukan video

/// video_id dari MCP: "omni-…" / "veo-…" (hasil generate) atau "edit-…" (hasil edit).
#[derive(Debug, PartialEq)]
pub enum VideoRef<'a> {
    Gen(Engine, &'a str),
    Edit(&'a str),
}

pub fn parse_ref(raw: &str) -> Option<VideoRef<'_>> {
    let (engine, id) = raw.trim().split_once(['-', ':', '/'])?;
    if !nexabot::valid_job_id(id) {
        return None;
    }
    if engine == "edit" {
        return Some(VideoRef::Edit(id));
    }
    Engine::parse(engine).map(|e| VideoRef::Gen(e, id))
}

// ---------------------------------------------------------------- Timeline

fn d_aspect() -> String {
    "9:16".into()
}
fn d_res() -> u32 {
    720
}
fn d_black() -> String {
    "#000000".into()
}
fn d_white() -> String {
    "#FFFFFF".into()
}
fn d_one() -> f64 {
    1.0
}
fn d_half() -> f64 {
    0.5
}
fn d_cover() -> String {
    "cover".into()
}
fn d_none() -> String {
    "none".into()
}
fn d_center() -> String {
    "center".into()
}
fn d_bottom() -> String {
    "bottom".into()
}
fn d_true() -> bool {
    true
}
fn d_text_size() -> f64 {
    6.0
}
fn d_sub_size() -> f64 {
    6.5
}
fn d_box_op() -> f64 {
    0.6
}
fn d_fade() -> String {
    "fade".into()
}
fn d_tiktok() -> String {
    "tiktok".into()
}
fn d_top_right() -> String {
    "top_right".into()
}
fn d_logo_w() -> f64 {
    18.0
}
fn d_margin() -> f64 {
    4.0
}
fn d_fifty() -> f64 {
    50.0
}
fn d_pip() -> String {
    "bottom_right".into()
}
fn d_pip_w() -> f64 {
    35.0
}
fn d_green() -> String {
    "#00FF00".into()
}
fn d_similarity() -> f64 {
    0.15
}
fn d_blend() -> f64 {
    0.08
}
fn d_medium() -> String {
    "medium".into()
}

#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
pub struct EditSpec {
    #[serde(default = "d_aspect")]
    pub aspect_ratio: String,
    #[serde(default = "d_res")]
    pub resolution: u32,
    #[serde(default = "d_black")]
    pub background_color: String,
    pub clips: Vec<Clip>,
    #[serde(default)]
    pub texts: Vec<TextItem>,
    #[serde(default)]
    pub subtitles: Option<Subtitles>,
    #[serde(default)]
    pub overlays: Vec<Overlay>,
    #[serde(default)]
    pub layers: Vec<Layer>,
    #[serde(default)]
    pub audio: Vec<AudioTrack>,
    #[serde(default)]
    pub fade_in: f64,
    #[serde(default)]
    pub fade_out: f64,
    #[serde(default)]
    pub title: Option<String>,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
pub struct Clip {
    pub source: String,
    #[serde(default)]
    pub trim_start: f64,
    #[serde(default)]
    pub trim_end: Option<f64>,
    #[serde(default)]
    pub duration: Option<f64>,
    #[serde(default = "d_one")]
    pub speed: f64,
    #[serde(default = "d_one")]
    pub volume: f64,
    #[serde(default = "d_cover")]
    pub fit: String,
    #[serde(default = "d_none")]
    pub zoom: String,
    #[serde(default)]
    pub transition: Option<Transition>,
    #[serde(default)]
    pub filters: Option<Filters>,
    #[serde(default = "d_none")]
    pub flip: String,
    #[serde(default)]
    pub keyframes: Vec<Keyframe>,
}

/// Titik kunci kamera dalam klip: waktu (detik sejak klip mulai), zoom (1 = utuh), pusat x/y (% bingkai).
#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
pub struct Keyframe {
    pub time: f64,
    #[serde(default = "d_one")]
    pub zoom: f64,
    #[serde(default = "d_fifty")]
    pub x: f64,
    #[serde(default = "d_fifty")]
    pub y: f64,
}

/// Video/gambar di atas video utama: picture-in-picture, split screen, reaction, green screen.
#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
pub struct Layer {
    pub source: String,
    #[serde(default)]
    pub start: f64,
    #[serde(default)]
    pub end: Option<f64>,
    #[serde(default)]
    pub trim_start: f64,
    #[serde(default)]
    pub trim_end: Option<f64>,
    #[serde(default)]
    pub duration: Option<f64>,
    #[serde(default = "d_pip")]
    pub position: String,
    #[serde(default)]
    pub x: Option<f64>,
    #[serde(default)]
    pub y: Option<f64>,
    #[serde(default = "d_pip_w")]
    pub width: f64,
    #[serde(default = "d_margin")]
    pub margin: f64,
    #[serde(default = "d_one")]
    pub opacity: f64,
    #[serde(default = "d_one")]
    pub volume: f64,
    #[serde(default = "d_none")]
    pub flip: String,
    #[serde(default)]
    pub chroma_key: Option<ChromaKey>,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
pub struct ChromaKey {
    #[serde(default = "d_green")]
    pub color: String,
    #[serde(default = "d_similarity")]
    pub similarity: f64,
    #[serde(default = "d_blend")]
    pub blend: f64,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
pub struct Transition {
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default = "d_half")]
    pub duration: f64,
}

#[derive(Deserialize, Debug, Clone, Default)]
#[serde(deny_unknown_fields, default)]
pub struct Filters {
    pub brightness: f64,
    pub contrast: Option<f64>,
    pub saturation: Option<f64>,
    pub grayscale: bool,
    pub blur: f64,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
pub struct TextItem {
    pub text: String,
    pub start: f64,
    pub end: f64,
    #[serde(default = "d_center")]
    pub position: String,
    #[serde(default)]
    pub x: Option<f64>,
    #[serde(default)]
    pub y: Option<f64>,
    #[serde(default = "d_text_size")]
    pub size: f64,
    #[serde(default = "d_white")]
    pub color: String,
    #[serde(default)]
    pub background: Option<String>,
    #[serde(default = "d_box_op")]
    pub background_opacity: f64,
    #[serde(default = "d_true")]
    pub outline: bool,
    #[serde(default = "d_black")]
    pub outline_color: String,
    #[serde(default = "d_true")]
    pub bold: bool,
    #[serde(default = "d_fade")]
    pub animation: String,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
pub struct Subtitles {
    pub items: Vec<SubItem>,
    #[serde(default = "d_tiktok")]
    pub style: String,
    #[serde(default = "d_bottom")]
    pub position: String,
    #[serde(default = "d_sub_size")]
    pub size: f64,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub highlight_color: Option<String>,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
pub struct SubItem {
    pub text: String,
    pub start: f64,
    pub end: f64,
    /// Waktu per kata (opsional, untuk karaoke/word). Tanpa ini waktu dibagi rata sesuai panjang kata.
    #[serde(default)]
    pub words: Option<Vec<SubWord>>,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
pub struct SubWord {
    pub text: String,
    pub start: f64,
    pub end: f64,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
pub struct Overlay {
    pub source: String,
    #[serde(default)]
    pub start: f64,
    #[serde(default)]
    pub end: Option<f64>,
    #[serde(default = "d_top_right")]
    pub position: String,
    #[serde(default = "d_logo_w")]
    pub width: f64,
    #[serde(default = "d_one")]
    pub opacity: f64,
    #[serde(default = "d_margin")]
    pub margin: f64,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
pub struct AudioTrack {
    pub source: String,
    #[serde(default)]
    pub start: f64,
    #[serde(default)]
    pub trim_start: f64,
    #[serde(default)]
    pub trim_end: Option<f64>,
    #[serde(default = "d_one")]
    pub volume: f64,
    #[serde(default)]
    pub fade_in: f64,
    #[serde(default)]
    pub fade_out: f64,
    #[serde(default, rename = "loop")]
    pub repeat: bool,
    /// Kecilkan otomatis saat ada suara bicara (klip, voiceover, layer). Untuk musik latar.
    #[serde(default)]
    pub duck: bool,
    #[serde(default = "d_medium")]
    pub duck_amount: String,
}

/// "#RGB", "#RRGGBB" atau "#RRGGBBAA" → (warna ffmpeg "0xRRGGBB", alpha 0..1).
pub fn parse_color(raw: &str) -> Option<(String, f64)> {
    let h = raw.trim().strip_prefix('#')?;
    if !h.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let full = match h.len() {
        3 => h.chars().flat_map(|c| [c, c]).collect::<String>(),
        6 | 8 => h.to_string(),
        _ => return None,
    };
    let alpha = if full.len() == 8 { u8::from_str_radix(&full[6..8], 16).ok()? as f64 / 255.0 } else { 1.0 };
    Some((format!("0x{}", full[..6].to_uppercase()), alpha))
}

pub fn dims(aspect: &str, res: u32) -> Option<(u32, u32)> {
    let even = |v: u32| v - v % 2;
    Some(match aspect {
        "9:16" => (res, even(res * 16 / 9)),
        "16:9" => (even(res * 16 / 9), res),
        "1:1" => (res, res),
        "4:5" => (res, even(res * 5 / 4)),
        _ => return None,
    })
}

fn is_url(s: &str) -> bool {
    s.starts_with("https://") || s.starts_with("http://")
}

fn check_source(s: &str, what: &str, allow_color: bool) -> Result<(), String> {
    let s = s.trim();
    if parse_ref(s).is_some() || is_url(s) {
        return Ok(());
    }
    if allow_color && s.strip_prefix("color:").and_then(parse_color).is_some() {
        return Ok(());
    }
    Err(format!("{what}: source harus video_id (mis. omni-1a2b3c…), link https, atau {}.", if allow_color { "\"color:#RRGGBB\"" } else { "link gambar" }))
}

fn range(v: f64, lo: f64, hi: f64, what: &str) -> Result<(), String> {
    if v.is_finite() && v >= lo && v <= hi {
        Ok(())
    } else {
        Err(format!("{what} harus {lo}–{hi}."))
    }
}

/// Cek timeline sebelum kredit dipotong. Durasi bahan diperiksa lagi saat render (setelah diunduh).
pub fn validate(spec: &EditSpec) -> Result<(), String> {
    dims(&spec.aspect_ratio, spec.resolution).ok_or("aspect_ratio harus 9:16, 16:9, 1:1 atau 4:5 dan resolution 720 atau 1080.")?;
    if spec.resolution != 720 && spec.resolution != 1080 {
        return Err("resolution harus 720 atau 1080.".into());
    }
    parse_color(&spec.background_color).ok_or("background_color harus seperti #000000.")?;
    if spec.clips.is_empty() || spec.clips.len() > MAX_CLIPS {
        return Err(format!("clips harus berisi 1–{MAX_CLIPS} klip."));
    }
    for (i, c) in spec.clips.iter().enumerate() {
        let w = format!("clips[{i}]");
        check_source(&c.source, &w, true)?;
        range(c.trim_start, 0.0, 3600.0, &format!("{w}.trim_start"))?;
        if let Some(e) = c.trim_end {
            if !(e.is_finite() && e > c.trim_start + 0.2) {
                return Err(format!("{w}.trim_end harus lebih besar dari trim_start (minimal 0.2 detik)."));
            }
        }
        if let Some(d) = c.duration {
            range(d, 0.3, 60.0, &format!("{w}.duration"))?;
        }
        range(c.speed, 0.25, 4.0, &format!("{w}.speed"))?;
        range(c.volume, 0.0, 3.0, &format!("{w}.volume"))?;
        if !matches!(c.fit.as_str(), "cover" | "contain") {
            return Err(format!("{w}.fit harus cover atau contain."));
        }
        if !matches!(c.zoom.as_str(), "none" | "in" | "out") {
            return Err(format!("{w}.zoom harus none, in, atau out."));
        }
        if !matches!(c.flip.as_str(), "none" | "horizontal" | "vertical") {
            return Err(format!("{w}.flip harus none, horizontal, atau vertical."));
        }
        if let Some(t) = &c.transition {
            if i == 0 {
                return Err("clips[0] tidak boleh punya transition (transisi diletakkan di klip sesudahnya).".into());
            }
            if !TRANSITIONS.contains(&t.kind.as_str()) {
                return Err(format!("{w}.transition.type tidak dikenal. Pilihan: {}.", TRANSITIONS.join(", ")));
            }
            range(t.duration, 0.1, 2.0, &format!("{w}.transition.duration"))?;
        }
        if c.keyframes.len() > 12 {
            return Err(format!("{w}.keyframes maksimal 12."));
        }
        for (k, kf) in c.keyframes.iter().enumerate() {
            range(kf.time, 0.0, 120.0, &format!("{w}.keyframes[{k}].time"))?;
            range(kf.zoom, 1.0, 4.0, &format!("{w}.keyframes[{k}].zoom"))?;
            range(kf.x, 0.0, 100.0, &format!("{w}.keyframes[{k}].x"))?;
            range(kf.y, 0.0, 100.0, &format!("{w}.keyframes[{k}].y"))?;
        }
        if let Some(f) = &c.filters {
            range(f.brightness, -1.0, 1.0, &format!("{w}.filters.brightness"))?;
            range(f.contrast.unwrap_or(1.0), 0.0, 3.0, &format!("{w}.filters.contrast"))?;
            range(f.saturation.unwrap_or(1.0), 0.0, 3.0, &format!("{w}.filters.saturation"))?;
            range(f.blur, 0.0, 20.0, &format!("{w}.filters.blur"))?;
        }
    }
    let sub_count = spec.subtitles.as_ref().map(|s| s.items.len()).unwrap_or(0);
    if spec.texts.len() + sub_count > MAX_TEXTS {
        return Err(format!("Maksimal {MAX_TEXTS} teks + subtitle."));
    }
    for (i, t) in spec.texts.iter().enumerate() {
        let w = format!("texts[{i}]");
        check_text(&t.text, t.start, t.end, &w)?;
        if !matches!(t.position.as_str(), "top" | "center" | "bottom") {
            return Err(format!("{w}.position harus top, center, atau bottom (atau pakai x/y)."));
        }
        if let Some(x) = t.x {
            range(x, 0.0, 100.0, &format!("{w}.x"))?;
        }
        if let Some(y) = t.y {
            range(y, 0.0, 100.0, &format!("{w}.y"))?;
        }
        range(t.size, 2.0, 20.0, &format!("{w}.size"))?;
        parse_color(&t.color).ok_or(format!("{w}.color harus seperti #FFFFFF."))?;
        parse_color(&t.outline_color).ok_or(format!("{w}.outline_color harus seperti #000000."))?;
        if let Some(b) = &t.background {
            parse_color(b).ok_or(format!("{w}.background harus seperti #000000."))?;
        }
        range(t.background_opacity, 0.0, 1.0, &format!("{w}.background_opacity"))?;
        if !matches!(t.animation.as_str(), "none" | "fade" | "slide_up" | "pop") {
            return Err(format!("{w}.animation harus none, fade, slide_up, atau pop."));
        }
    }
    if let Some(s) = &spec.subtitles {
        if !matches!(s.style.as_str(), "tiktok" | "box" | "clean" | "karaoke" | "word") {
            return Err("subtitles.style harus tiktok, box, clean, karaoke, atau word.".into());
        }
        if let Some(c) = &s.highlight_color {
            parse_color(c).ok_or("subtitles.highlight_color harus seperti #FFD400.")?;
        }
        if !matches!(s.position.as_str(), "top" | "center" | "bottom") {
            return Err("subtitles.position harus top, center, atau bottom.".into());
        }
        range(s.size, 2.0, 20.0, "subtitles.size")?;
        if let Some(c) = &s.color {
            parse_color(c).ok_or("subtitles.color harus seperti #FFFFFF.")?;
        }
        for (i, it) in s.items.iter().enumerate() {
            check_text(&it.text, it.start, it.end, &format!("subtitles.items[{i}]"))?;
            for (k, wd) in it.words.iter().flatten().enumerate() {
                check_text(&wd.text, wd.start, wd.end, &format!("subtitles.items[{i}].words[{k}]"))?;
            }
            if it.words.as_ref().is_some_and(|w| w.len() > 40) {
                return Err(format!("subtitles.items[{i}].words maksimal 40."));
            }
        }
    }
    if spec.overlays.len() > MAX_OVERLAYS {
        return Err(format!("Maksimal {MAX_OVERLAYS} overlay."));
    }
    for (i, o) in spec.overlays.iter().enumerate() {
        let w = format!("overlays[{i}]");
        if !is_url(o.source.trim()) {
            return Err(format!("{w}.source harus link gambar (PNG/JPG/WEBP)."));
        }
        if !matches!(o.position.as_str(), "top_left" | "top_right" | "bottom_left" | "bottom_right" | "center" | "top" | "bottom") {
            return Err(format!("{w}.position harus top_left, top_right, bottom_left, bottom_right, top, bottom, atau center."));
        }
        range(o.width, 2.0, 100.0, &format!("{w}.width"))?;
        range(o.opacity, 0.0, 1.0, &format!("{w}.opacity"))?;
        range(o.margin, 0.0, 30.0, &format!("{w}.margin"))?;
        range(o.start, 0.0, MAX_TOTAL_SECS, &format!("{w}.start"))?;
    }
    if spec.layers.len() > MAX_LAYERS {
        return Err(format!("Maksimal {MAX_LAYERS} layer."));
    }
    for (i, l) in spec.layers.iter().enumerate() {
        let w = format!("layers[{i}]");
        check_source(&l.source, &w, false)?;
        range(l.start, 0.0, MAX_TOTAL_SECS, &format!("{w}.start"))?;
        if let Some(e) = l.end {
            if !(e.is_finite() && e > l.start + 0.1) {
                return Err(format!("{w}.end harus lebih besar dari start."));
            }
        }
        range(l.trim_start, 0.0, 3600.0, &format!("{w}.trim_start"))?;
        if let Some(e) = l.trim_end {
            if !(e.is_finite() && e > l.trim_start + 0.2) {
                return Err(format!("{w}.trim_end harus lebih besar dari trim_start."));
            }
        }
        if let Some(d) = l.duration {
            range(d, 0.3, MAX_TOTAL_SECS, &format!("{w}.duration"))?;
        }
        if !LAYER_POSITIONS.contains(&l.position.as_str()) {
            return Err(format!("{w}.position harus salah satu: {}.", LAYER_POSITIONS.join(", ")));
        }
        if let Some(x) = l.x {
            range(x, 0.0, 100.0, &format!("{w}.x"))?;
        }
        if let Some(y) = l.y {
            range(y, 0.0, 100.0, &format!("{w}.y"))?;
        }
        range(l.width, 5.0, 100.0, &format!("{w}.width"))?;
        range(l.margin, 0.0, 30.0, &format!("{w}.margin"))?;
        range(l.opacity, 0.0, 1.0, &format!("{w}.opacity"))?;
        range(l.volume, 0.0, 3.0, &format!("{w}.volume"))?;
        if !matches!(l.flip.as_str(), "none" | "horizontal" | "vertical") {
            return Err(format!("{w}.flip harus none, horizontal, atau vertical."));
        }
        if let Some(k) = &l.chroma_key {
            parse_color(&k.color).ok_or(format!("{w}.chroma_key.color harus seperti #00FF00."))?;
            range(k.similarity, 0.01, 0.6, &format!("{w}.chroma_key.similarity"))?;
            range(k.blend, 0.0, 0.5, &format!("{w}.chroma_key.blend"))?;
        }
    }
    if spec.audio.len() > MAX_AUDIO {
        return Err(format!("Maksimal {MAX_AUDIO} audio."));
    }
    for (i, a) in spec.audio.iter().enumerate() {
        let w = format!("audio[{i}]");
        check_source(&a.source, &w, false)?;
        range(a.start, 0.0, MAX_TOTAL_SECS, &format!("{w}.start"))?;
        range(a.trim_start, 0.0, 3600.0, &format!("{w}.trim_start"))?;
        if let Some(e) = a.trim_end {
            if !(e.is_finite() && e > a.trim_start + 0.2) {
                return Err(format!("{w}.trim_end harus lebih besar dari trim_start."));
            }
        }
        range(a.volume, 0.0, 3.0, &format!("{w}.volume"))?;
        range(a.fade_in, 0.0, 10.0, &format!("{w}.fade_in"))?;
        range(a.fade_out, 0.0, 10.0, &format!("{w}.fade_out"))?;
        if !matches!(a.duck_amount.as_str(), "light" | "medium" | "strong") {
            return Err(format!("{w}.duck_amount harus light, medium, atau strong."));
        }
    }
    range(spec.fade_in, 0.0, 5.0, "fade_in")?;
    range(spec.fade_out, 0.0, 5.0, "fade_out")?;
    Ok(())
}

fn check_text(text: &str, start: f64, end: f64, w: &str) -> Result<(), String> {
    if text.trim().is_empty() || text.chars().count() > 300 {
        return Err(format!("{w}.text harus diisi (maks 300 karakter)."));
    }
    if !(start.is_finite() && end.is_finite() && start >= 0.0 && end > start + 0.05 && end <= MAX_TOTAL_SECS) {
        return Err(format!("{w}: start/end tidak valid (detik, start < end ≤ {MAX_TOTAL_SECS})."));
    }
    Ok(())
}

// ---------------------------------------------------------------- Bahan (unduh & probe)

#[derive(Debug, Clone, Default)]
pub struct MediaInfo {
    pub duration: Option<f64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub has_video: bool,
    pub has_audio: bool,
    pub is_image: bool,
}

pub async fn probe(path: &Path) -> Result<MediaInfo, String> {
    let out = Command::new(ffprobe_bin())
        .args(["-v", "error", "-show_entries", "format=duration,format_name:stream=codec_type,width,height", "-of", "json"])
        .arg(path)
        .kill_on_drop(true)
        .output()
        .await
        .map_err(|_| "ffprobe tidak bisa dijalankan.".to_string())?;
    if !out.status.success() {
        return Err("file bukan video/gambar/audio yang bisa dibaca.".into());
    }
    let v: Value = serde_json::from_slice(&out.stdout).map_err(|_| "file tidak bisa dibaca.".to_string())?;
    let mut info = MediaInfo::default();
    for s in v["streams"].as_array().into_iter().flatten() {
        match s["codec_type"].as_str() {
            Some("video") => {
                info.has_video = true;
                info.width = info.width.or(s["width"].as_u64().map(|x| x as u32));
                info.height = info.height.or(s["height"].as_u64().map(|x| x as u32));
            }
            Some("audio") => info.has_audio = true,
            _ => {}
        }
    }
    let format = v["format"]["format_name"].as_str().unwrap_or_default();
    info.duration = v["format"]["duration"].as_str().and_then(|d| d.parse::<f64>().ok()).filter(|d| d.is_finite() && *d > 0.0);
    info.is_image = info.has_video && !info.has_audio && (format.contains("image2") || format.ends_with("_pipe") || format == "webp");
    if info.is_image {
        info.duration = None;
    }
    Ok(info)
}

/// Folder cache bahan. Bahan yang sama sering dipakai berurutan (info_video → edit_video → lihat_frame), jadi disimpan
/// sementara di disk supaya tidak ditarik ulang dari database/Nexabot/internet. Dibersihkan oleh `cache_janitor`.
fn cache_dir() -> PathBuf {
    std::env::temp_dir().join("vj-edit-cache")
}
const CACHE_TTL: Duration = Duration::from_secs(30 * 60);
const URL_CACHE_TTL: Duration = Duration::from_secs(10 * 60);
const CACHE_MAX_BYTES: u64 = 1024 * 1024 * 1024;

fn fresh(path: &Path, ttl: Duration) -> bool {
    std::fs::metadata(path).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|age| age < ttl)
}

/// Tandai baru dipakai (cache dibersihkan berdasarkan waktu terakhir dipakai).
fn touch(path: &Path) {
    if let Ok(f) = std::fs::File::options().append(true).open(path) {
        let _ = f.set_modified(std::time::SystemTime::now());
    }
}

/// Path file lokal untuk sumber: video milik pengguna (video_id, kepemilikan selalu dicek) atau link publik (aman dari SSRF).
async fn source_file(state: &AppState, user_id: i64, source: &str) -> Result<PathBuf, String> {
    let source = source.trim();
    let dir = cache_dir();
    tokio::fs::create_dir_all(&dir).await.map_err(|_| "gagal menyiapkan cache.".to_string())?;
    if let Some(r) = parse_ref(source) {
        let (engine, upstream) = match r {
            VideoRef::Gen(e, id) => (e.as_str(), id),
            VideoRef::Edit(id) => ("edit", id),
        };
        let row: Option<(i64, String)> =
            sqlx::query_as("SELECT id, state FROM gen_jobs WHERE user_id = $1 AND engine = $2 AND upstream_id = $3 AND kind = 'video'")
                .bind(user_id)
                .bind(engine)
                .bind(upstream)
                .fetch_optional(&state.db)
                .await
                .map_err(|_| "database sibuk.".to_string())?;
        let Some((job_id, st)) = row else { return Err(format!("video {source} tidak ditemukan di akun ini.")) };
        if st != "done" {
            return Err(format!("video {source} belum selesai."));
        }
        let path = dir.join(format!("{engine}-{upstream}.mp4"));
        if fresh(&path, CACHE_TTL) {
            touch(&path);
            return Ok(path);
        }
        let tmp = dir.join(format!("{engine}-{upstream}.{}.part", crate::util::random_hex(4)));
        let copied = crate::files::copy_to_file(&state.db, job_id, &tmp).await.map_err(|_| "gagal membaca video dari database.".to_string())?;
        if !copied {
            let Some(engine) = Engine::parse(engine) else {
                let _ = tokio::fs::remove_file(&tmp).await;
                return Err(format!("video {source} sudah tidak tersedia (lewat 72 jam)."));
            };
            let res = crate::video_route::open_file(state, job_id, engine, upstream, None).await.map_err(|_| format!("video {source} sudah tidak tersedia."))?;
            stream_to_file(res, &tmp).await?;
        }
        tokio::fs::rename(&tmp, &path).await.map_err(|_| "gagal menyimpan bahan.".to_string())?;
        return Ok(path);
    }
    let key = hex::encode(&crate::util::sha256(source.as_bytes())[..16]);
    let path = dir.join(format!("u-{key}"));
    if fresh(&path, URL_CACHE_TTL) {
        touch(&path);
        return Ok(path);
    }
    let res = crate::mcp::safe_get(source).await?;
    if res.content_length().is_some_and(|n| n > SOURCE_MAX_BYTES) {
        return Err("file terlalu besar (maks 200 MB).".into());
    }
    let tmp = dir.join(format!("u-{key}.{}.part", crate::util::random_hex(4)));
    if let Err(e) = stream_to_file(res, &tmp).await {
        let _ = tokio::fs::remove_file(&tmp).await;
        return Err(e);
    }
    tokio::fs::rename(&tmp, &path).await.map_err(|_| "gagal menyimpan bahan.".to_string())?;
    Ok(path)
}

/// Tiap 10 menit: buang bahan yang tidak dipakai 30 menit, dan yang paling lama bila cache melebihi 1 GB.
pub async fn cache_janitor() {
    let mut tick = tokio::time::interval(Duration::from_secs(600));
    loop {
        tick.tick().await;
        let Ok(rd) = std::fs::read_dir(cache_dir()) else { continue };
        let mut files: Vec<(std::time::SystemTime, u64, PathBuf)> = Vec::new();
        for e in rd.flatten() {
            let Ok(m) = e.metadata() else { continue };
            let modified = m.modified().unwrap_or(std::time::UNIX_EPOCH);
            let stale = modified.elapsed().map(|a| a > CACHE_TTL).unwrap_or(true);
            if stale {
                let _ = std::fs::remove_file(e.path());
            } else {
                files.push((modified, m.len(), e.path()));
            }
        }
        let mut total: u64 = files.iter().map(|f| f.1).sum();
        files.sort_by_key(|f| f.0);
        for (_, len, path) in files {
            if total <= CACHE_MAX_BYTES {
                break;
            }
            if std::fs::remove_file(&path).is_ok() {
                total -= len;
            }
        }
    }
}

pub(crate) async fn stream_to_file(mut res: reqwest::Response, dest: &Path) -> Result<(), String> {
    let mut file = tokio::fs::File::create(dest).await.map_err(|_| "gagal menyimpan bahan.".to_string())?;
    let mut total: u64 = 0;
    while let Some(chunk) = res.chunk().await.map_err(|_| "unduhan terputus.".to_string())? {
        total += chunk.len() as u64;
        if total > SOURCE_MAX_BYTES {
            return Err("file terlalu besar (maks 200 MB).".into());
        }
        file.write_all(&chunk).await.map_err(|_| "gagal menyimpan bahan.".to_string())?;
    }
    file.flush().await.map_err(|_| "gagal menyimpan bahan.".to_string())?;
    Ok(())
}

// ---------------------------------------------------------------- Rakit perintah ffmpeg

fn n(v: f64) -> String {
    let s = format!("{v:.3}");
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s.is_empty() || s == "-0" { "0".into() } else { s.to_string() }
}

fn atempo_chain(speed: f64) -> String {
    let mut parts = Vec::new();
    let mut s = speed;
    while s > 2.0 {
        parts.push("atempo=2".to_string());
        s /= 2.0;
    }
    while s < 0.5 {
        parts.push("atempo=0.5".to_string());
        s /= 0.5;
    }
    if (s - 1.0).abs() > 1e-6 {
        parts.push(format!("atempo={}", n(s)));
    }
    parts.join(",")
}

/// Bungkus teks jadi beberapa baris sesuai lebar video (drawtext tidak membungkus sendiri).
pub fn wrap_text(text: &str, max_chars: usize) -> Vec<String> {
    let max_chars = max_chars.max(6);
    let mut lines = Vec::new();
    for para in text.split('\n') {
        let mut line = String::new();
        for word in para.split_whitespace() {
            let len = line.chars().count();
            if len > 0 && len + 1 + word.chars().count() > max_chars {
                lines.push(std::mem::take(&mut line));
            }
            if !line.is_empty() {
                line.push(' ');
            }
            line.push_str(word);
        }
        if !line.is_empty() {
            lines.push(line);
        }
    }
    lines.truncate(8);
    lines
}

/// Ekspresi ffmpeg yang menginterpolasi nilai secara linear di antara titik (waktu, nilai); di luar rentang = nilai ujung.
pub fn piecewise(points: &[(f64, f64)], var: &str) -> String {
    match points {
        [] => "1".into(),
        [(_, v)] => n(*v),
        _ => {
            let last = points[points.len() - 1].1;
            let mut expr = n(last);
            for i in (0..points.len() - 1).rev() {
                let ((t0, v0), (t1, v1)) = (points[i], points[i + 1]);
                let dt = (t1 - t0).max(1e-3);
                let seg = format!("{}+({})*({var}-{})/{}", n(v0), n(v1 - v0), n(t0), n(dt));
                expr = format!("if(lt({var},{}),{seg},{expr})", n(t1));
            }
            format!("if(lt({var},{}),{},{expr})", n(points[0].0), n(points[0].1))
        }
    }
}

/// Warna ffmpeg "0xRRGGBB" → warna ASS "&H00BBGGRR".
fn ass_color(c: &str) -> String {
    let h = c.trim_start_matches("0x");
    if h.len() != 6 {
        return "&H00FFFFFF".into();
    }
    format!("&H00{}{}{}", &h[4..6], &h[2..4], &h[0..2])
}

fn ass_time(t: f64) -> String {
    let cs = (t.max(0.0) * 100.0).round() as i64;
    format!("{}:{:02}:{:02}.{:02}", cs / 360_000, cs / 6000 % 60, cs / 100 % 60, cs % 100)
}

fn ass_text(t: &str) -> String {
    t.replace('\\', "/").replace('{', "(").replace('}', ")").replace('\n', " ")
}

/// Waktu tiap kata: pakai `words` bila ada, kalau tidak dibagi sesuai panjang kata dalam rentang item.
fn word_times(it: &SubItem) -> Vec<(String, f64, f64)> {
    if let Some(ws) = &it.words {
        return ws.iter().map(|w| (w.text.trim().to_string(), w.start, w.end)).filter(|w| !w.0.is_empty()).collect();
    }
    let words: Vec<&str> = it.text.split_whitespace().collect();
    let weight: f64 = words.iter().map(|w| w.chars().count() as f64 + 1.0).sum();
    let span = it.end - it.start;
    let mut t = it.start;
    words
        .iter()
        .map(|w| {
            let d = span * (w.chars().count() as f64 + 1.0) / weight.max(1.0);
            let out = (w.to_string(), t, t + d);
            t += d;
            out
        })
        .collect()
}

/// Dokumen ASS untuk subtitle karaoke (kata menyala saat diucapkan) atau word (satu kata per tampilan, efek pop).
pub fn ass_subtitles(s: &Subtitles, w: u32, h: u32, total: f64) -> String {
    let fs = (w as f64 * s.size / 100.0).round().max(10.0);
    let base = parse_color(s.color.as_deref().unwrap_or("#FFFFFF")).map(|c| c.0).unwrap_or_else(|| "0xFFFFFF".into());
    let hl = parse_color(s.highlight_color.as_deref().unwrap_or("#FFD400")).map(|c| c.0).unwrap_or_else(|| "0xFFD400".into());
    let (align, mv) = match s.position.as_str() {
        "top" => (8, (h as f64 * 0.12).round()),
        "center" => (5, 0.0),
        _ => (2, (h as f64 * 0.18).round()),
    };
    let ml = (w as f64 * 0.07).round();
    let outline = (fs * 0.08).round().max(2.0);
    // \k: kata yang belum diucapkan = SecondaryColour, yang sudah = PrimaryColour.
    let (primary, secondary) = if s.style == "karaoke" { (ass_color(&hl), ass_color(&base)) } else { (ass_color(&base), ass_color(&base)) };
    let mut doc = format!(
        "[Script Info]\nScriptType: v4.00+\nPlayResX: {w}\nPlayResY: {h}\nWrapStyle: 0\nScaledBorderAndShadow: yes\n\n\
[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n\
Style: S,Montserrat Thin,{},{primary},{secondary},&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,{},0,{align},{},{},{},1\n\n\
[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n",
        n(fs),
        n(outline),
        n(ml),
        n(ml),
        n(mv)
    );
    for it in &s.items {
        if it.start >= total {
            continue;
        }
        let words = word_times(it);
        if words.is_empty() {
            continue;
        }
        let end = it.end.min(total);
        if s.style == "karaoke" {
            let mut line = String::from("{\\fad(80,0)}");
            let mut cursor = it.start;
            for (i, (wd, ws, we)) in words.iter().enumerate() {
                if *ws > cursor + 0.01 {
                    line.push_str(&format!("{{\\k{}}}", ((ws - cursor) * 100.0).round() as i64));
                }
                let dur = ((we - ws.max(cursor)) * 100.0).round().max(1.0) as i64;
                line.push_str(&format!("{{\\k{dur}}}{}{}", ass_text(wd), if i + 1 < words.len() { " " } else { "" }));
                cursor = *we;
            }
            doc.push_str(&format!("Dialogue: 0,{},{},S,,0,0,0,,{line}\n", ass_time(it.start), ass_time(end)));
        } else {
            for (i, (wd, ws, we)) in words.iter().enumerate() {
                let we = words.get(i + 1).map(|n| n.1).unwrap_or(*we).max(*ws + 0.05).min(end);
                if *ws >= end {
                    break;
                }
                doc.push_str(&format!(
                    "Dialogue: 0,{},{},S,,0,0,0,,{{\\fscx70\\fscy70\\t(0,90,\\fscx100\\fscy100)}}{}\n",
                    ass_time(*ws),
                    ass_time(we),
                    ass_text(wd)
                ));
            }
        }
    }
    doc
}

struct Resolved {
    file: Option<PathBuf>,
    info: MediaInfo,
}

pub struct Plan {
    pub args: Vec<String>,
    pub total: f64,
    pub text_files: Vec<(String, String)>,
}

/// Susun argumen ffmpeg (tanpa nama program) dari timeline + info bahan. Semua path relatif ke folder kerja.
fn build_plan(spec: &EditSpec, res: &HashMap<String, Resolved>) -> Result<Plan, String> {
    let (w, h) = dims(&spec.aspect_ratio, spec.resolution).ok_or("ukuran tidak valid")?;
    let (bg, _) = parse_color(&spec.background_color).unwrap_or(("0x000000".into(), 1.0));
    let mut inputs: Vec<String> = Vec::new();
    let mut fg: Vec<String> = Vec::new();
    let mut input_idx = 0usize;
    let mut add_input = |args: Vec<String>, inputs: &mut Vec<String>| {
        inputs.extend(args);
        input_idx += 1;
        input_idx - 1
    };

    // 1. Klip → [v{i}] [a{i}] dengan durasi pasti.
    let mut durs = Vec::new();
    for (i, c) in spec.clips.iter().enumerate() {
        let src = c.source.trim();
        let color = src.strip_prefix("color:").and_then(parse_color);
        let mut chain: Vec<String> = Vec::new();
        let d: f64;
        let mut audio_from: Option<usize> = None;
        let mut image = false;
        let v_label: String;
        if let Some((col, _)) = color {
            d = c.duration.unwrap_or(3.0);
            v_label = format!("cl{i}");
            fg.push(format!("color=c={col}:s={w}x{h}:r={FPS}:d={}[{v_label}]", n(d)));
        } else {
            let r = res.get(src).ok_or_else(|| format!("clips[{i}]: bahan tidak ditemukan."))?;
            let file = r.file.as_ref().ok_or_else(|| format!("clips[{i}]: bahan tidak ditemukan."))?.to_string_lossy().to_string();
            if !r.info.has_video {
                return Err(format!("clips[{i}]: sumber tidak berisi gambar/video."));
            }
            if r.info.is_image {
                d = c.duration.unwrap_or(3.0);
                // Satu frame saja: diskala/difilter sekali, lalu diulang dengan filter loop (bukan didekode 30x per detik).
                let k = add_input(vec!["-threads".into(), DEC_THREADS.into(), "-i".into(), file], &mut inputs);
                v_label = format!("{k}:v");
                image = true;
            } else {
                let dur = r.info.duration.ok_or_else(|| format!("clips[{i}]: durasi video tidak terbaca."))?;
                let te = c.trim_end.unwrap_or(dur).min(dur);
                if c.trim_start >= te - 0.2 {
                    return Err(format!("clips[{i}]: trim_start ({}) melewati durasi video ({} detik).", n(c.trim_start), n(dur)));
                }
                let span = te - c.trim_start;
                d = span / c.speed;
                let k = add_input(
                    vec!["-threads".into(), DEC_THREADS.into(), "-ss".into(), n(c.trim_start), "-t".into(), n(span), "-i".into(), file],
                    &mut inputs,
                );
                v_label = format!("{k}:v");
                if r.info.has_audio && c.volume > 0.0 {
                    audio_from = Some(k);
                }
                chain.push("setpts=PTS-STARTPTS".into());
                if (c.speed - 1.0).abs() > 1e-6 {
                    chain.push(format!("setpts=PTS/{}", n(c.speed)));
                }
            }
        }
        if d < 0.3 {
            return Err(format!("clips[{i}]: terlalu pendek setelah dipotong (minimal 0.3 detik)."));
        }
        match c.flip.as_str() {
            "horizontal" => chain.push("hflip".into()),
            "vertical" => chain.push("vflip".into()),
            _ => {}
        }
        if c.fit == "contain" {
            chain.push(format!("scale={w}:{h}:force_original_aspect_ratio=decrease:flags={SWS},pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color={bg}"));
        } else {
            chain.push(format!("scale={w}:{h}:force_original_aspect_ratio=increase:flags={SWS},crop={w}:{h}"));
        }
        if let Some(f) = &c.filters {
            let (cn, sa) = (f.contrast.unwrap_or(1.0), f.saturation.unwrap_or(1.0));
            if f.brightness.abs() > 1e-6 || (cn - 1.0).abs() > 1e-6 || (sa - 1.0).abs() > 1e-6 {
                chain.push(format!("eq=brightness={}:contrast={}:saturation={}", n(f.brightness), n(cn), n(sa)));
            }
            if f.grayscale {
                chain.push("hue=s=0".into());
            }
            if f.blur > 0.0 {
                chain.push(format!("boxblur={}", n(f.blur.round().max(1.0))));
            }
        }
        let frames = (d * FPS as f64).ceil().max(1.0);
        if !c.keyframes.is_empty() {
            // Gerak kamera bebas: zoom & pusat bingkai diinterpolasi di antara titik kunci (waktu = frame keluaran / FPS).
            let mut kf = c.keyframes.clone();
            kf.sort_by(|a, b| a.time.total_cmp(&b.time));
            let t = format!("(on/{FPS})");
            let z = piecewise(&kf.iter().map(|k| (k.time.min(d), k.zoom)).collect::<Vec<_>>(), &t);
            let cx = piecewise(&kf.iter().map(|k| (k.time.min(d), k.x)).collect::<Vec<_>>(), &t);
            let cy = piecewise(&kf.iter().map(|k| (k.time.min(d), k.y)).collect::<Vec<_>>(), &t);
            let per = if image { n(frames + 1.0) } else { "1".into() };
            chain.push(format!(
                "zoompan=z='max(1,{z})':x='max(0,min(iw-iw/zoom,({cx})*iw/100-iw/zoom/2))':y='max(0,min(ih-ih/zoom,({cy})*ih/100-ih/zoom/2))':d={per}:s={w}x{h}:fps={FPS}"
            ));
        } else if c.zoom != "none" {
            // Gambar: zoompan membuat semua frame dari 1 frame masukan (d = jumlah frame). Video: 1 frame keluar per frame masuk.
            let z = if c.zoom == "in" { format!("1+0.15*on/{}", n(frames)) } else { format!("1.15-0.15*on/{}", n(frames)) };
            let per = if image { n(frames + 1.0) } else { "1".into() };
            chain.push(format!("zoompan=z='{z}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={per}:s={w}x{h}:fps={FPS}"));
        } else if image {
            chain.push(format!("loop=loop={}:size=1:start=0,setpts=N/{FPS}/TB", n(frames + 1.0)));
        }
        chain.push(format!("fps={FPS},format=yuv420p,setsar=1"));
        // Tanpa setpts di ujung (klip sudah mulai dari 0): di ffmpeg 7.x setpts selalu membuat frame rate "tidak
        // diketahui", sedangkan xfade butuh frame rate tetap. tpad/trim/settb meneruskan frame rate dari fps di atas.
        chain.push(format!("tpad=stop_mode=clone:stop_duration=1,trim=duration={},settb=AVTB", n(d)));
        fg.push(format!("[{v_label}]{}[v{i}]", chain.join(",")));
        match audio_from {
            Some(k) => {
                let mut a = vec!["asetpts=PTS-STARTPTS".to_string()];
                let t = atempo_chain(c.speed);
                if !t.is_empty() {
                    a.push(t);
                }
                if (c.volume - 1.0).abs() > 1e-6 {
                    a.push(format!("volume={}", n(c.volume)));
                }
                a.push("aformat=sample_rates=44100:channel_layouts=stereo".into());
                a.push(format!("apad,atrim=duration={},asetpts=PTS-STARTPTS", n(d)));
                fg.push(format!("[{k}:a]{}[a{i}]", a.join(",")));
            }
            None => fg.push(format!("anullsrc=r=44100:cl=stereo,atrim=duration={}[a{i}]", n(d))),
        }
        durs.push(d);
    }

    // 2. Sambung klip (transisi xfade/acrossfade, atau potong langsung dengan concat).
    let (mut cv, mut ca) = ("v0".to_string(), "a0".to_string());
    let mut total = durs[0];
    for i in 1..spec.clips.len() {
        let d = durs[i];
        match &spec.clips[i].transition {
            Some(t) => {
                let td = t.duration.min(total - 0.1).min(d - 0.1).max(0.05);
                fg.push(format!("[{cv}][v{i}]xfade=transition={}:duration={}:offset={}[vx{i}]", t.kind, n(td), n(total - td)));
                fg.push(format!("[{ca}][a{i}]acrossfade=d={}[ax{i}]", n(td)));
                total += d - td;
            }
            None => {
                fg.push(format!("[{cv}][{ca}][v{i}][a{i}]concat=n=2:v=1:a=1[vx{i}][ax{i}]"));
                total += d;
            }
        }
        cv = format!("vx{i}");
        ca = format!("ax{i}");
    }
    if total > MAX_TOTAL_SECS + 0.01 {
        return Err(format!("Durasi hasil {} detik, maksimal {} detik.", n(total), n(MAX_TOTAL_SECS)));
    }

    // 2b. Layer: video/gambar di atas video (PiP, split screen, green screen). Suaranya ikut dicampur.
    let mut layer_audio: Vec<String> = Vec::new();
    for (k, l) in spec.layers.iter().enumerate() {
        if l.start >= total - 0.05 {
            continue;
        }
        let r = res.get(l.source.trim()).ok_or_else(|| format!("layers[{k}]: bahan tidak ditemukan."))?;
        if !r.info.has_video {
            return Err(format!("layers[{k}]: sumber harus video atau gambar."));
        }
        let file = r.file.as_ref().ok_or("bahan tidak ditemukan")?.to_string_lossy().to_string();
        let room = total - l.start;
        let mut chain: Vec<String> = Vec::new();
        let (m, len, audio) = if r.info.is_image {
            let len = l.duration.or(l.end.map(|e| e - l.start)).unwrap_or(room).min(room);
            let m = add_input(vec!["-threads".into(), DEC_THREADS.into(), "-i".into(), file], &mut inputs);
            (m, len, false)
        } else {
            let dur = r.info.duration.ok_or_else(|| format!("layers[{k}]: durasi video tidak terbaca."))?;
            let te = l.trim_end.unwrap_or(dur).min(dur);
            if l.trim_start >= te - 0.2 {
                return Err(format!("layers[{k}]: trim_start melewati durasi video ({} detik).", n(dur)));
            }
            let len = (te - l.trim_start).min(room).min(l.end.map(|e| e - l.start).unwrap_or(f64::MAX));
            let m = add_input(
                vec!["-threads".into(), DEC_THREADS.into(), "-ss".into(), n(l.trim_start), "-t".into(), n(len), "-i".into(), file],
                &mut inputs,
            );
            chain.push("setpts=PTS-STARTPTS".into());
            (m, len, r.info.has_audio && l.volume > 0.0)
        };
        match l.flip.as_str() {
            "horizontal" => chain.push("hflip".into()),
            "vertical" => chain.push("vflip".into()),
            _ => {}
        }
        let even = |v: f64| ((v / 2.0).round() * 2.0).max(2.0) as u32;
        let mg = (w as f64 * l.margin / 100.0).round();
        let (x, y) = match l.position.as_str() {
            "full" | "left_half" | "right_half" | "top_half" | "bottom_half" => {
                let (rw, rh, x, y) = match l.position.as_str() {
                    "full" => (w, h, "0".to_string(), "0".to_string()),
                    "left_half" => (even(w as f64 / 2.0), h, "0".into(), "0".into()),
                    "right_half" => (even(w as f64 / 2.0), h, format!("{}", w - even(w as f64 / 2.0)), "0".into()),
                    "top_half" => (w, even(h as f64 / 2.0), "0".into(), "0".into()),
                    _ => (w, even(h as f64 / 2.0), "0".into(), format!("{}", h - even(h as f64 / 2.0))),
                };
                chain.push(format!("scale={rw}:{rh}:force_original_aspect_ratio=increase:flags={SWS},crop={rw}:{rh}"));
                (x, y)
            }
            pos => {
                chain.push(format!("scale={}:-2:flags={SWS}", even(w as f64 * l.width / 100.0)));
                match (l.x, l.y) {
                    (Some(cx), Some(cy)) => (format!("W*{}-w/2", n(cx / 100.0)), format!("H*{}-h/2", n(cy / 100.0))),
                    _ => match pos {
                        "top_left" => (n(mg), n(mg)),
                        "top_right" => (format!("W-w-{}", n(mg)), n(mg)),
                        "bottom_left" => (n(mg), format!("H-h-{}", n(mg))),
                        "top" => ("(W-w)/2".into(), n(mg)),
                        "bottom" => ("(W-w)/2".into(), format!("H-h-{}", n(mg))),
                        "center" => ("(W-w)/2".into(), "(H-h)/2".into()),
                        _ => (format!("W-w-{}", n(mg)), format!("H-h-{}", n(mg))),
                    },
                }
            }
        };
        if let Some(ck) = &l.chroma_key {
            let (col, _) = parse_color(&ck.color).unwrap_or(("0x00FF00".into(), 1.0));
            chain.push(format!("chromakey=color={col}:similarity={}:blend={}", n(ck.similarity), n(ck.blend)));
        }
        if l.opacity < 0.999 {
            chain.push(format!("format=rgba,colorchannelmixer=aa={}", n(l.opacity)));
        }
        if r.info.is_image {
            chain.push(format!("loop=loop={}:size=1:start=0,setpts=N/{FPS}/TB", n((len * FPS as f64).ceil() + 1.0)));
        }
        chain.push(format!("trim=duration={},setpts=PTS-STARTPTS+{}/TB", n(len), n(l.start)));
        fg.push(format!("[{m}:v]{}[ly{k}]", chain.join(",")));
        fg.push(format!(
            "[{cv}][ly{k}]overlay=x={x}:y={y}:eof_action=pass:enable='between(t,{},{})'[vl{k}]",
            n(l.start),
            n(l.start + len)
        ));
        cv = format!("vl{k}");
        if audio {
            let ms = (l.start * 1000.0).round() as i64;
            let mut a = vec!["asetpts=PTS-STARTPTS".to_string(), format!("atrim=duration={}", n(len))];
            if (l.volume - 1.0).abs() > 1e-6 {
                a.push(format!("volume={}", n(l.volume)));
            }
            a.push("aformat=sample_rates=44100:channel_layouts=stereo".into());
            if ms > 0 {
                a.push(format!("adelay={ms}|{ms}"));
            }
            fg.push(format!("[{m}:a]{}[la{k}]", a.join(",")));
            layer_audio.push(format!("[la{k}]"));
        }
    }

    // 3. Overlay gambar (logo/watermark/stiker).
    for (k, o) in spec.overlays.iter().enumerate() {
        let r = res.get(o.source.trim()).ok_or_else(|| format!("overlays[{k}]: bahan tidak ditemukan."))?;
        if !r.info.is_image {
            return Err(format!("overlays[{k}]: source harus gambar (PNG/JPG/WEBP)."));
        }
        let file = r.file.as_ref().ok_or("bahan tidak ditemukan")?.to_string_lossy().to_string();
        let m = add_input(vec!["-threads".into(), DEC_THREADS.into(), "-i".into(), file], &mut inputs);
        let ow = ((w as f64 * o.width / 100.0).round() as u32).max(2);
        let mg = (w as f64 * o.margin / 100.0).round();
        let (x, y) = match o.position.as_str() {
            "top_left" => (n(mg), n(mg)),
            "top_right" => (format!("W-w-{}", n(mg)), n(mg)),
            "bottom_left" => (n(mg), format!("H-h-{}", n(mg))),
            "bottom_right" => (format!("W-w-{}", n(mg)), format!("H-h-{}", n(mg))),
            "top" => ("(W-w)/2".into(), n(mg)),
            "bottom" => ("(W-w)/2".into(), format!("H-h-{}", n(mg))),
            _ => ("(W-w)/2".into(), "(H-h)/2".into()),
        };
        let end = o.end.unwrap_or(total).min(total);
        let ov_frames = ((end - o.start).max(0.1) * FPS as f64).ceil() + 2.0;
        fg.push(format!(
            "[{m}:v]scale={ow}:-2:flags={SWS},format=rgba,colorchannelmixer=aa={},loop=loop={}:size=1:start=0,setpts=N/{FPS}/TB+{}/TB[ov{k}]",
            n(o.opacity),
            n(ov_frames),
            n(o.start)
        ));
        fg.push(format!("[{cv}][ov{k}]overlay=x={x}:y={y}:eof_action=pass:enable='between(t,{},{})'[vo{k}]", n(o.start), n(end)));
        cv = format!("vo{k}");
    }

    // 4. Teks & subtitle (satu drawtext per baris supaya rata tengah).
    let mut text_files: Vec<(String, String)> = Vec::new();
    let mut items: Vec<TextItem> = spec.texts.clone();
    let ass_subs = spec.subtitles.as_ref().filter(|s| matches!(s.style.as_str(), "karaoke" | "word"));
    if let Some(s) = spec.subtitles.as_ref().filter(|s| !matches!(s.style.as_str(), "karaoke" | "word")) {
        let (bg_col, outline) = match s.style.as_str() {
            "box" => (Some("#000000".to_string()), false),
            "clean" => (None, false),
            _ => (None, true),
        };
        for it in &s.items {
            items.push(TextItem {
                text: it.text.clone(),
                start: it.start,
                end: it.end,
                position: s.position.clone(),
                x: None,
                y: None,
                size: s.size,
                color: s.color.clone().unwrap_or_else(d_white),
                background: bg_col.clone(),
                background_opacity: 0.65,
                outline,
                outline_color: "#000000".into(),
                bold: true,
                animation: if s.style == "tiktok" { "pop".into() } else { "none".into() },
            });
        }
    }
    let mut dt = 0usize;
    for t in &items {
        if t.start >= total {
            continue;
        }
        let end = t.end.min(total);
        let fs = (w as f64 * t.size / 100.0).round().max(10.0);
        let max_chars = ((w as f64 * 0.86) / (fs * 0.56)).floor() as usize;
        let lines = wrap_text(&t.text, max_chars);
        let line_h = (fs * 1.28).round();
        let block = line_h * lines.len() as f64;
        let base_y = match (t.y, t.position.as_str()) {
            (Some(y), _) => h as f64 * y / 100.0 - block / 2.0,
            (None, "top") => h as f64 * 0.12,
            (None, "bottom") => h as f64 * 0.80 - block,
            _ => (h as f64 - block) / 2.0,
        };
        let (col, col_a) = parse_color(&t.color).unwrap_or(("0xFFFFFF".into(), 1.0));
        let (oc, _) = parse_color(&t.outline_color).unwrap_or(("0x000000".into(), 1.0));
        let font = if t.bold { "fb.ttf" } else { "fr.ttf" };
        let (s0, e0) = (n(t.start), n(end));
        let fade = 0.25f64.min((end - t.start) / 3.0);
        let alpha = match t.animation.as_str() {
            "none" => String::new(),
            _ => format!(
                ":alpha='if(lt(t,{s0}+{f}),(t-{s0})/{f},if(gt(t,{e0}-{f}),({e0}-t)/{f},1))*{a}'",
                f = n(fade),
                a = n(col_a)
            ),
        };
        for (li, line) in lines.iter().enumerate() {
            let file = format!("t{dt}.txt");
            text_files.push((file.clone(), line.clone()));
            dt += 1;
            let y0 = base_y + li as f64 * line_h;
            let y = match t.animation.as_str() {
                "slide_up" => format!("'{}+{}*max(0,1-(t-{s0})/0.3)'", n(y0), n(fs * 1.2)),
                _ => n(y0),
            };
            let x = match t.x {
                Some(x) => format!("'w*{}-text_w/2'", n(x / 100.0)),
                None => "'(w-text_w)/2'".into(),
            };
            let size = match t.animation.as_str() {
                "pop" => n(fs),
                _ => n(fs),
            };
            let mut f = format!(
                "drawtext=fontfile={font}:textfile={file}:expansion=none:fontsize={size}:fontcolor={col}:x={x}:y={y}:enable='between(t,{s0},{e0})'{alpha}"
            );
            if let Some(b) = &t.background {
                let (bc, _) = parse_color(b).unwrap_or(("0x000000".into(), 1.0));
                f.push_str(&format!(":box=1:boxcolor={bc}@{}:boxborderw={}", n(t.background_opacity), n((fs * 0.28).round())));
            }
            if t.outline {
                f.push_str(&format!(":borderw={}:bordercolor={oc}", n((fs * 0.09).round().max(2.0))));
            } else if t.background.is_none() {
                f.push_str(":shadowx=2:shadowy=2:shadowcolor=0x000000@0.6");
            }
            let label = format!("vt{dt}");
            fg.push(format!("[{cv}]{f}[{label}]"));
            cv = label;
        }
    }

    if let Some(s) = ass_subs {
        text_files.push(("subs.ass".into(), ass_subtitles(s, w, h, total)));
        fg.push(format!("[{cv}]ass=subs.ass:fontsdir=fonts[vs]"));
        cv = "vs".into();
    }

    // 5. Fade awal/akhir seluruh video.
    let mut vtail = Vec::new();
    let mut atail = Vec::new();
    if spec.fade_in > 0.0 {
        vtail.push(format!("fade=t=in:st=0:d={}", n(spec.fade_in)));
        atail.push(format!("afade=t=in:st=0:d={}", n(spec.fade_in)));
    }
    if spec.fade_out > 0.0 {
        let st = (total - spec.fade_out).max(0.0);
        vtail.push(format!("fade=t=out:st={}:d={}", n(st), n(spec.fade_out)));
        atail.push(format!("afade=t=out:st={}:d={}", n(st), n(spec.fade_out)));
    }
    vtail.push("format=yuv420p".into());
    fg.push(format!("[{cv}]{}[vout]", vtail.join(",")));

    // 6. Musik / voiceover / audio tambahan, dicampur dengan suara klip.
    // Suara "bicara" (klip, layer, audio tanpa duck) dan musik yang dikecilkan saat ada bicara (duck).
    let mut voice: Vec<String> = vec![format!("[{ca}]")];
    voice.extend(layer_audio);
    let mut ducked: Vec<(String, &str)> = Vec::new();
    for (j, a) in spec.audio.iter().enumerate() {
        if a.start >= total {
            continue;
        }
        let r = res.get(a.source.trim()).ok_or_else(|| format!("audio[{j}]: bahan tidak ditemukan."))?;
        if !r.info.has_audio {
            return Err(format!("audio[{j}]: sumber tidak berisi suara."));
        }
        let file = r.file.as_ref().ok_or("bahan tidak ditemukan")?.to_string_lossy().to_string();
        let mut args = Vec::new();
        if a.repeat {
            args.extend(["-stream_loop".to_string(), "-1".to_string()]);
        }
        args.extend(["-threads".to_string(), DEC_THREADS.to_string(), "-i".to_string(), file]);
        let m = add_input(args, &mut inputs);
        let room = total - a.start;
        let mut ch = Vec::new();
        let len = if a.repeat {
            ch.push(format!("atrim=start={}", n(a.trim_start)));
            room
        } else {
            let src_len = r.info.duration.unwrap_or(room);
            let te = a.trim_end.unwrap_or(src_len).min(src_len);
            if a.trim_start >= te - 0.1 {
                return Err(format!("audio[{j}]: trim_start melewati durasi audio ({} detik).", n(src_len)));
            }
            ch.push(format!("atrim=start={}:end={}", n(a.trim_start), n(te)));
            (te - a.trim_start).min(room)
        };
        ch.push(format!("asetpts=PTS-STARTPTS,atrim=duration={}", n(len)));
        if (a.volume - 1.0).abs() > 1e-6 {
            ch.push(format!("volume={}", n(a.volume)));
        }
        if a.fade_in > 0.0 {
            ch.push(format!("afade=t=in:st=0:d={}", n(a.fade_in.min(len))));
        }
        if a.fade_out > 0.0 {
            let fo = a.fade_out.min(len);
            ch.push(format!("afade=t=out:st={}:d={}", n(len - fo), n(fo)));
        }
        ch.push("aformat=sample_rates=44100:channel_layouts=stereo".into());
        let ms = (a.start * 1000.0).round() as i64;
        if ms > 0 {
            ch.push(format!("adelay={ms}|{ms}"));
        }
        fg.push(format!("[{m}:a]{}[am{j}]", ch.join(",")));
        if a.duck {
            ducked.push((format!("[am{j}]"), a.duck_amount.as_str()));
        } else {
            voice.push(format!("[am{j}]"));
        }
    }
    // amix membagi volume dengan jumlah input; dikali lagi supaya tiap trek tetap sesuai `volume` masing-masing.
    let amix = |labels: &[String]| format!("{}amix=inputs={}:duration=first:dropout_transition=0,volume={}", labels.join(""), labels.len(), labels.len());
    let mut a_out = if ducked.is_empty() {
        if voice.len() > 1 { amix(&voice) } else { format!("{}anull", voice[0]) }
    } else {
        // Sidechain: tiap musik dikompres oleh sinyal bicara, jadi otomatis mengecil saat ada yang bicara.
        let vmix = if voice.len() > 1 { amix(&voice) } else { format!("{}anull", voice[0]) };
        let outs: Vec<String> = (0..=ducked.len()).map(|i| format!("[vs{i}]")).collect();
        fg.push(format!("{vmix},asplit={}{}", ducked.len() + 1, outs.join("")));
        let mut final_mix = vec!["[vs0]".to_string()];
        for (i, (label, amount)) in ducked.iter().enumerate() {
            let (thr, ratio) = match *amount {
                "light" => ("0.08", "3"),
                "strong" => ("0.015", "15"),
                _ => ("0.04", "7"),
            };
            fg.push(format!("{label}[vs{}]sidechaincompress=threshold={thr}:ratio={ratio}:attack=20:release=400:makeup=1[dk{i}]", i + 1));
            final_mix.push(format!("[dk{i}]"));
        }
        amix(&final_mix)
    };
    a_out.push_str(&format!(",atrim=duration={}", n(total)));
    for t in &atail {
        a_out.push(',');
        a_out.push_str(t);
    }
    a_out.push_str(",alimiter=limit=0.95[aout]");
    fg.push(a_out);

    let (maxrate, bufsize) = if spec.resolution >= 1080 { ("5M", "10M") } else { ("2500k", "5000k") };
    let mut args: Vec<String> = vec![
        "-hide_banner".into(),
        "-nostdin".into(),
        "-benchmark".into(),
        "-y".into(),
        "-filter_complex_threads".into(),
        tune("EDIT_FILTER_THREADS", "2"),
        "-sws_flags".into(),
        SWS.into(),
    ];
    args.extend(inputs);
    args.extend([
        "-filter_complex".into(),
        fg.join(";"),
        "-map".into(),
        "[vout]".into(),
        "-map".into(),
        "[aout]".into(),
        "-c:v".into(),
        "libx264".into(),
        "-preset".into(),
        "veryfast".into(),
        "-crf".into(),
        "22".into(),
        "-maxrate".into(),
        maxrate.into(),
        "-bufsize".into(),
        bufsize.into(),
        "-pix_fmt".into(),
        "yuv420p".into(),
        "-r".into(),
        FPS.to_string(),
        "-c:a".into(),
        "aac".into(),
        "-b:a".into(),
        "128k".into(),
        "-ar".into(),
        "44100".into(),
        "-movflags".into(),
        "+faststart".into(),
        "-threads".into(),
        tune("EDIT_X264_THREADS", "2"),
        "-x264-params".into(),
        tune("EDIT_X264_PARAMS", "rc-lookahead=10:sliced-threads=1"),
        "-t".into(),
        n(total),
        "-progress".into(),
        "pipe:1".into(),
        "-nostats".into(),
        "out.mp4".into(),
    ]);
    Ok(Plan { args, total, text_files })
}

/// Font untuk subtitle ASS di subfolder sendiri: libass mencoba memuat SEMUA file di `fontsdir` sebagai font.
pub(crate) async fn copy_ass_fonts(dir: &Path) -> Result<(), String> {
    let fonts = dir.join("fonts");
    tokio::fs::create_dir_all(&fonts).await.map_err(|_| "gagal menyiapkan font.".to_string())?;
    tokio::fs::copy(font_dir().join("Montserrat-800.ttf"), fonts.join("Montserrat-800.ttf")).await.map_err(|_| "font tidak ditemukan di server.".to_string())?;
    Ok(())
}

// ---------------------------------------------------------------- Mulai & jalankan render

/// Sumber unik di timeline: (source, perlu file?).
fn sources(spec: &EditSpec) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut push = |s: &str| {
        let s = s.trim().to_string();
        if !s.starts_with("color:") && !out.contains(&s) {
            out.push(s);
        }
    };
    for c in &spec.clips {
        push(&c.source);
    }
    for o in &spec.overlays {
        push(&o.source);
    }
    for l in &spec.layers {
        push(&l.source);
    }
    for a in &spec.audio {
        push(&a.source);
    }
    out
}

pub struct Started {
    pub video_id: String,
    pub credits_left: i64,
}

/// Validasi, potong 1 kredit, catat job, lalu render di latar belakang.
pub async fn start(state: &AppState, user: &User, spec: EditSpec) -> Result<Started, AppError> {
    if !available().await {
        return Err(AppError::unavailable("Fitur edit video belum tersedia di server ini."));
    }
    if !credits::has_access(&state.db, user).await? {
        return Err(AppError::no_access());
    }
    validate(&spec).map_err(AppError::bad_request)?;
    if !state.limiter.check(&format!("edit:{}", user.id), 10, Duration::from_secs(60)) {
        return Err(AppError::too_many("Terlalu banyak permintaan edit. Tunggu sebentar."));
    }
    if generate::active_jobs(state, user.id).await? >= state.cfg.max_active_jobs {
        return Err(AppError::too_many("Masih ada video yang diproses. Tunggu salah satu selesai dulu."));
    }
    if QUEUED.load(std::sync::atomic::Ordering::Relaxed) >= MAX_QUEUE {
        return Err(AppError::too_many("Antrean render sedang penuh. Coba lagi beberapa menit lagi."));
    }
    let title = spec.title.clone().unwrap_or_else(|| "Edit video".into());
    let title: String = title.chars().take(200).collect();
    let params = json!({
        "mode": "edit", "aspect": spec.aspect_ratio, "resolution": spec.resolution,
        "clips": spec.clips.len(), "texts": spec.texts.len() + spec.subtitles.as_ref().map(|s| s.items.len()).unwrap_or(0),
        "audio": spec.audio.len(), "overlays": spec.overlays.len(),
    });
    let job_id = generate::reserve(state, user.id, "video", "edit", "edit", EDIT_CREDITS, JobDetail { prompt: &title, params }).await?;
    let upstream = crate::util::random_hex(8);
    sqlx::query("UPDATE gen_jobs SET upstream_id = $2, state = 'processing' WHERE id = $1").bind(job_id).bind(&upstream).execute(&state.db).await?;
    let balance = credits::balance(&state.db, user.id).await?;
    let st = state.clone();
    let user_id = user.id;
    QUEUED.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    tokio::spawn(async move {
        let result = run(&st, job_id, user_id, &spec).await;
        QUEUED.fetch_sub(1, std::sync::atomic::Ordering::Relaxed);
        progress().lock().unwrap_or_else(|e| e.into_inner()).remove(&job_id);
        match result {
            Ok(secs) => tracing::info!(job = job_id, secs, "edit video selesai"),
            Err(msg) => {
                tracing::warn!(job = job_id, error = %msg, "edit video gagal");
                if let Err(err) = generate::fail_and_refund(&st, job_id, user_id, &msg).await {
                    tracing::error!(job = job_id, error = %err, "kembalikan kredit edit gagal");
                }
            }
        }
    });
    Ok(Started { video_id: format!("edit-{upstream}"), credits_left: balance.video })
}

async fn run(state: &AppState, job_id: i64, user_id: i64, spec: &EditSpec) -> Result<f64, String> {
    let _slot = slots().acquire().await.map_err(|_| "antrean render ditutup.".to_string())?;
    progress().lock().unwrap_or_else(|e| e.into_inner()).insert(job_id, 1);
    let dir = std::env::temp_dir().join(format!("vj-edit-{job_id}-{}", crate::util::random_hex(4)));
    tokio::fs::create_dir_all(&dir).await.map_err(|_| "gagal menyiapkan folder kerja.".to_string())?;
    let result = render_in(state, job_id, user_id, spec, &dir).await;
    let _ = tokio::fs::remove_dir_all(&dir).await;
    result
}

async fn render_in(state: &AppState, job_id: i64, user_id: i64, spec: &EditSpec, dir: &Path) -> Result<f64, String> {
    // Bahan diunduh & diperiksa.
    let mut res: HashMap<String, Resolved> = HashMap::new();
    for src in sources(spec) {
        let path = source_file(state, user_id, &src).await.map_err(|e| format!("Bahan {src}: {e}"))?;
        let info = probe(&path).await.map_err(|e| format!("Bahan {src}: {e}"))?;
        res.insert(src, Resolved { file: Some(path), info });
    }
    progress().lock().unwrap_or_else(|e| e.into_inner()).insert(job_id, 5);
    let plan = build_plan(spec, &res)?;
    for (file, text) in &plan.text_files {
        tokio::fs::write(dir.join(file), text).await.map_err(|_| "gagal menyiapkan teks.".to_string())?;
    }
    let fonts = font_dir();
    for (src, dst) in [("Montserrat-800.ttf", "fb.ttf"), ("Montserrat-500.ttf", "fr.ttf")] {
        tokio::fs::copy(fonts.join(src), dir.join(dst)).await.map_err(|_| "font tidak ditemukan di server.".to_string())?;
    }
    copy_ass_fonts(dir).await?;
    let mut cmd = ffmpeg_cmd();
    cmd.args(&plan.args).current_dir(dir).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    let mut child = cmd.spawn().map_err(|_| "ffmpeg tidak bisa dijalankan.".to_string())?;
    let stdout = child.stdout.take().ok_or("ffmpeg tidak bisa dijalankan.")?;
    let mut stderr = child.stderr.take().ok_or("ffmpeg tidak bisa dijalankan.")?;
    let total = plan.total;
    let progress_task = tokio::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            if let Some(us) = line.strip_prefix("out_time_us=").and_then(|v| v.trim().parse::<f64>().ok()) {
                let pct = (5.0 + 93.0 * (us / 1e6 / total)).clamp(5.0, 98.0) as u8;
                progress().lock().unwrap_or_else(|e| e.into_inner()).insert(job_id, pct);
            }
        }
    });
    let err_task = tokio::spawn(async move {
        let mut buf = Vec::new();
        let _ = stderr.read_to_end(&mut buf).await;
        String::from_utf8_lossy(&buf).into_owned()
    });
    let status = match tokio::time::timeout(RENDER_TIMEOUT, child.wait()).await {
        Ok(s) => s.map_err(|_| "ffmpeg berhenti tiba-tiba.".to_string())?,
        Err(_) => {
            let _ = child.kill().await;
            return Err("Render terlalu lama (lebih dari 15 menit). Kredit dikembalikan.".into());
        }
    };
    let _ = progress_task.await;
    let err_text = err_task.await.unwrap_or_default();
    if !status.success() {
        let tail: String = err_text.lines().rev().take(12).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join(" | ");
        tracing::warn!(job = job_id, stderr = %tail, "ffmpeg gagal");
        return Err("Render gagal. Periksa timeline (durasi, waktu teks, sumber) lalu coba lagi. Kredit dikembalikan.".into());
    }
    tracing::info!(job = job_id, total_secs = total, bench = %bench_summary(&err_text), "render edit selesai");
    let bytes = tokio::fs::read(dir.join("out.mp4")).await.map_err(|_| "hasil render tidak ditemukan.".to_string())?;
    if bytes.is_empty() || bytes.len() > crate::files::MAX_BYTES {
        return Err("Hasil render terlalu besar. Kurangi durasi atau pakai resolusi 720.".into());
    }
    let info = probe(&dir.join("out.mp4")).await.unwrap_or_default();
    crate::files::save(&state.db, job_id, "video/mp4", &bytes).await.map_err(|_| "gagal menyimpan hasil.".to_string())?;
    sqlx::query(
        "UPDATE gen_jobs SET state = 'done', finished_at = now(), \
         params = COALESCE(params, '{}'::jsonb) || jsonb_build_object('durationS', $2::float8, 'width', $3::int, 'height', $4::int, 'sizeBytes', $5::int) \
         WHERE id = $1",
    )
    .bind(job_id)
    .bind(info.duration.unwrap_or(total))
    .bind(info.width.unwrap_or(0) as i32)
    .bind(info.height.unwrap_or(0) as i32)
    .bind(bytes.len() as i32)
    .execute(&state.db)
    .await
    .map_err(|_| "gagal menyimpan hasil.".to_string())?;
    crate::videos::save_thumb(state, job_id, &dir.join("out.mp4")).await;
    Ok(total)
}

/// Status hasil edit (bentuk sama dengan status video generate).
pub async fn status(state: &AppState, user_id: i64, upstream: &str) -> Result<Value, AppError> {
    let row: Option<(i64, String, Option<String>, Option<Value>)> =
        sqlx::query_as("SELECT id, state, error, params FROM gen_jobs WHERE user_id = $1 AND engine = 'edit' AND upstream_id = $2")
            .bind(user_id)
            .bind(upstream)
            .fetch_optional(&state.db)
            .await?;
    let Some((job_id, st, error, params)) = row else { return Err(AppError::not_found("Video tidak ditemukan.")) };
    let p = params.unwrap_or(Value::Null);
    Ok(match st.as_str() {
        "done" => json!({ "state": "done", "width": p["width"], "height": p["height"], "durationS": p["durationS"] }),
        "failed" => json!({ "state": "failed", "error": error.unwrap_or_else(|| "Edit gagal.".into()), "retryable": true }),
        _ => {
            let pct = progress().lock().unwrap_or_else(|e| e.into_inner()).get(&job_id).copied();
            let text = match pct {
                None => "Menunggu giliran render…".to_string(),
                Some(p) if p < 5 => "Menyiapkan bahan video…".to_string(),
                Some(p) => format!("Sedang dirender {p}%…"),
            };
            json!({ "state": "processing", "progress": text })
        }
    })
}

/// Saat server menyala: render yang terputus (restart/deploy) ditandai gagal & kreditnya dikembalikan.
pub async fn recover(state: &AppState) {
    let rows: Vec<(i64, i64)> = match sqlx::query_as("SELECT id, user_id FROM gen_jobs WHERE engine = 'edit' AND state IN ('queued', 'processing')")
        .fetch_all(&state.db)
        .await
    {
        Ok(r) => r,
        Err(err) => {
            tracing::warn!(error = %err, "cek edit terputus gagal");
            return;
        }
    };
    for (id, user_id) in rows {
        if let Err(err) = generate::fail_and_refund(state, id, user_id, "Server dimulai ulang saat render. Kredit dikembalikan, silakan ulangi.").await {
            tracing::warn!(job = id, error = %err, "kembalikan kredit edit terputus gagal");
        }
    }
}

// ---------------------------------------------------------------- Info & cuplikan frame

pub async fn info(state: &AppState, user_id: i64, source: &str) -> Result<MediaInfo, String> {
    if !available().await {
        return Err("Fitur edit video belum tersedia di server ini.".into());
    }
    let path = source_file(state, user_id, source).await?;
    probe(&path).await
}

/// Ambil beberapa frame (JPEG, lebar `width`) pada detik tertentu.
pub async fn frames(state: &AppState, user_id: i64, source: &str, times: &[f64], width: u32) -> Result<Vec<(f64, Vec<u8>)>, String> {
    if !available().await {
        return Err("Fitur edit video belum tersedia di server ini.".into());
    }
    let p = source_file(state, user_id, source).await?;
    {
        let info = probe(&p).await?;
        let dur = info.duration.unwrap_or(0.0);
        let mut out = Vec::new();
        for &t in times {
            let t = if dur > 0.0 { t.clamp(0.0, (dur - 0.05).max(0.0)) } else { 0.0 };
            let o = ffmpeg_cmd()
                .args(["-hide_banner", "-loglevel", "error", "-threads", "1", "-ss", &n(t), "-i"])
                .arg(&p)
                .args(["-an", "-frames:v", "1", "-vf", &format!("scale={width}:-2:flags={SWS}"), "-q:v", "4", "-f", "image2", "-c:v", "mjpeg", "pipe:1"])
                .kill_on_drop(true)
                .output()
                .await
                .map_err(|_| "ffmpeg tidak bisa dijalankan.".to_string())?;
            if !o.status.success() || o.stdout.is_empty() {
                return Err(format!("frame pada detik {} tidak bisa diambil.", n(t)));
            }
            out.push((t, o.stdout));
        }
        Ok(out)
    }
}

/// Ringkas baris "bench:" dari ffmpeg -benchmark: waktu CPU (user+sys) dan RAM puncak.
pub fn bench_summary(stderr: &str) -> String {
    let mut cpu = 0.0f64;
    let mut rss = String::new();
    for line in stderr.lines().filter_map(|l| l.trim().strip_prefix("bench: ")) {
        for part in line.split_whitespace() {
            if let Some(v) = part.strip_prefix("utime=").or_else(|| part.strip_prefix("stime=")) {
                cpu += v.trim_end_matches('s').parse::<f64>().unwrap_or(0.0);
            } else if let Some(v) = part.strip_prefix("maxrss=") {
                let kib: f64 = v.trim_end_matches("KiB").parse().unwrap_or(0.0);
                rss = format!("{:.0} MB", kib / 1024.0);
            }
        }
    }
    format!("CPU {cpu:.2} dtk, RAM puncak {}", if rss.is_empty() { "-".into() } else { rss })
}

// ---------------------------------------------------------------- Uji mandiri (dipakai CI di image Docker)

async fn ff(args: &[&str], dir: &Path) -> Result<String, String> {
    let o = Command::new(ffmpeg_bin()).args(args).current_dir(dir).kill_on_drop(true).output().await.map_err(|e| format!("ffmpeg: {e}"))?;
    if o.status.success() {
        Ok(bench_summary(&String::from_utf8_lossy(&o.stderr)))
    } else {
        Err(String::from_utf8_lossy(&o.stderr).lines().rev().take(15).collect::<Vec<_>>().join("\n"))
    }
}

/// `ugc-server --selftest-edit`: render timeline berisi semua fitur dengan ffmpeg yang terpasang. Memastikan filter yang
/// dipakai didukung versi ffmpeg di server (Debian bisa lebih tua dari versi di komputer pengembang).
pub async fn selftest() -> Result<String, String> {
    let dir = std::env::temp_dir().join(format!("vj-selftest-{}", crate::util::random_hex(4)));
    tokio::fs::create_dir_all(&dir).await.map_err(|e| e.to_string())?;
    let out = async {
        ff(&["-hide_banner", "-loglevel", "error", "-y", "-threads", "1", "-f", "lavfi", "-i", "testsrc2=s=720x1280:r=30:d=6", "-f", "lavfi", "-i", "sine=d=6", "-c:v", "libx264", "-threads", "1", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", "src0.mp4"], &dir).await?;
        ff(&["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=1080x1080", "-frames:v", "1", "src1.png"], &dir).await?;
        ff(&["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=300:d=2", "src2.wav"], &dir).await?;
        ff(&["-hide_banner", "-loglevel", "error", "-y", "-threads", "1", "-f", "lavfi", "-i", "color=c=0x00FF00:s=480x640:r=30:d=3,drawbox=x=140:y=220:w=200:h=200:color=0xE60000:t=fill", "-c:v", "libx264", "-threads", "1", "-pix_fmt", "yuv420p", "src3.mp4"], &dir).await?;
        let spec: EditSpec = serde_json::from_value(json!({
            "aspect_ratio": "9:16", "resolution": 720,
            "clips": [
                { "source": "https://t/v", "trim_start": 0.5, "trim_end": 2.5, "filters": { "brightness": 0.05, "contrast": 1.1, "saturation": 1.2, "blur": 1 },
                  "keyframes": [{ "time": 0, "zoom": 1 }, { "time": 1, "zoom": 1.6, "x": 40, "y": 35 }, { "time": 2, "zoom": 1.2 }] },
                { "source": "https://t/v", "fit": "contain", "speed": 2, "flip": "horizontal", "transition": { "type": "slideleft", "duration": 0.4 } },
                { "source": "https://t/i", "duration": 1.5, "zoom": "out", "filters": { "grayscale": true }, "transition": { "type": "circleopen", "duration": 0.4 } },
                { "source": "color:#E60000", "duration": 1.5 }
            ],
            "texts": [
                { "text": "Uji teks panjang yang harus dibungkus jadi dua baris", "start": 0, "end": 2, "position": "top", "background": "#000000", "animation": "pop" },
                { "text": "Rp15.000 100%", "start": 2, "end": 4, "x": 50, "y": 50, "size": 10, "animation": "slide_up", "bold": false },
                { "text": "Tanpa animasi", "start": 4, "end": 5.5, "position": "bottom", "outline": false, "animation": "none" }
            ],
            "subtitles": { "style": "karaoke", "items": [
                { "text": "Sekali buka langsung habis", "start": 0.2, "end": 2.2 },
                { "text": "Pedesnya nagih", "start": 2.4, "end": 3.6, "words": [{ "text": "Pedesnya", "start": 2.4, "end": 3.0 }, { "text": "nagih", "start": 3.0, "end": 3.6 }] }
            ] },
            "layers": [
                { "source": "https://t/g", "position": "bottom_right", "width": 40, "start": 0.5, "chroma_key": {} },
                { "source": "https://t/v", "position": "top_half", "start": 2, "end": 3.5, "volume": 0.5, "opacity": 0.9 },
                { "source": "https://t/i", "position": "left_half", "start": 4, "duration": 1 }
            ],
            "overlays": [{ "source": "https://t/i", "position": "bottom_left", "width": 20, "opacity": 0.8 }],
            "audio": [{ "source": "https://t/a", "volume": 0.3, "loop": true, "fade_in": 0.5, "fade_out": 0.5, "duck": true }, { "source": "https://t/a", "start": 1, "trim_end": 1.5 }],
            "fade_in": 0.3, "fade_out": 0.3
        }))
        .map_err(|e| e.to_string())?;
        // Untuk pengukuran: timeline lain dari file JSON (sumber tetap https://t/v, https://t/i, https://t/a).
        let spec: EditSpec = match std::env::var("EDIT_SELFTEST_SPEC").ok().filter(|p| !p.is_empty()) {
            Some(path) => serde_json::from_slice(&std::fs::read(path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?,
            None => spec,
        };
        validate(&spec)?;
        let mut res = HashMap::new();
        for (src, file) in [("https://t/v", "src0.mp4"), ("https://t/i", "src1.png"), ("https://t/a", "src2.wav"), ("https://t/g", "src3.mp4")] {
            let info = probe(&dir.join(file)).await?;
            res.insert(src.to_string(), Resolved { file: Some(PathBuf::from(file)), info });
        }
        let plan = build_plan(&spec, &res)?;
        for (file, text) in &plan.text_files {
            tokio::fs::write(dir.join(file), text).await.map_err(|e| e.to_string())?;
        }
        for (src, dst) in [("Montserrat-800.ttf", "fb.ttf"), ("Montserrat-500.ttf", "fr.ttf")] {
            tokio::fs::copy(font_dir().join(src), dir.join(dst)).await.map_err(|e| format!("font {src}: {e}"))?;
        }
        copy_ass_fonts(&dir).await?;
        let args: Vec<&str> = plan.args.iter().map(String::as_str).filter(|a| *a != "-progress" && *a != "pipe:1").collect();
        let t0 = std::time::Instant::now();
        let bench = ff(&args, &dir).await?;
        let wall = t0.elapsed().as_secs_f64();
        let info = probe(&dir.join("out.mp4")).await?;
        let dur = info.duration.unwrap_or(0.0);
        if (dur - plan.total).abs() > 0.3 || info.width != Some(720) || info.height != Some(1280) || !info.has_audio {
            return Err(format!("hasil tidak sesuai: {dur} dtk (harus {}), {:?}x{:?}, audio {}", plan.total, info.width, info.height, info.has_audio));
        }
        if let Some(keep) = std::env::var("EDIT_SELFTEST_KEEP").ok().filter(|p| !p.is_empty()) {
            tokio::fs::copy(dir.join("out.mp4"), keep).await.map_err(|e| e.to_string())?;
        }
        let size = tokio::fs::metadata(dir.join("out.mp4")).await.map(|m| m.len()).unwrap_or(0);
        Ok(format!("render uji OK: {:.2} dtk, 720x1280, dengan audio, {} KB | waktu {:.2} dtk | {bench}", dur, size / 1024, wall))
    }
    .await;
    let _ = tokio::fs::remove_dir_all(&dir).await;
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(v: Value) -> EditSpec {
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn colors_and_dims() {
        assert_eq!(parse_color("#fff"), Some(("0xFFFFFF".into(), 1.0)));
        assert_eq!(parse_color("#11223380").map(|c| c.0), Some("0x112233".into()));
        assert!(parse_color("red").is_none());
        assert_eq!(dims("9:16", 720), Some((720, 1280)));
        assert_eq!(dims("16:9", 1080), Some((1920, 1080)));
        assert_eq!(dims("4:5", 1080), Some((1080, 1350)));
        assert_eq!(dims("3:2", 720), None);
    }

    #[test]
    fn refs() {
        assert_eq!(parse_ref("edit-0123456789abcdef"), Some(VideoRef::Edit("0123456789abcdef")));
        assert_eq!(parse_ref("omni-1a2b3c4d5e6f"), Some(VideoRef::Gen(Engine::Omni, "1a2b3c4d5e6f")));
        assert_eq!(parse_ref("edit-xyz"), None);
    }

    #[test]
    fn wraps() {
        assert_eq!(wrap_text("Pedesnya nagih banget sekali buka langsung habis", 16), vec!["Pedesnya nagih", "banget sekali", "buka langsung", "habis"]);
        assert_eq!(atempo_chain(4.0), "atempo=2,atempo=2");
        assert_eq!(atempo_chain(0.25), "atempo=0.5,atempo=0.5");
        assert_eq!(atempo_chain(1.0), "");
        assert_eq!(n(1.5), "1.5");
        assert_eq!(n(2.0), "2");
    }

    #[test]
    fn keyframe_expression() {
        assert_eq!(piecewise(&[(0.0, 1.0)], "T"), "1");
        let e = piecewise(&[(0.0, 1.0), (1.0, 2.0)], "T");
        assert_eq!(e, "if(lt(T,0),1,if(lt(T,1),1+(1)*(T-0)/1,2))");
    }

    #[test]
    fn ass_karaoke_and_word() {
        let s: Subtitles = serde_json::from_value(json!({ "style": "karaoke", "items": [{ "text": "Halo semua", "start": 1, "end": 2 }] })).unwrap();
        let doc = ass_subtitles(&s, 720, 1280, 10.0);
        assert!(doc.contains("PlayResX: 720"));
        assert!(doc.contains("Dialogue: 0,0:00:01.00,0:00:02.00,S,,0,0,0,,{\\fad(80,0)}{\\k"));
        assert!(doc.contains("&H0000D4FF")); // highlight #FFD400 dalam urutan BGR
        let s: Subtitles = serde_json::from_value(json!({ "style": "word", "items": [{ "text": "Satu dua", "start": 0, "end": 1 }] })).unwrap();
        let doc = ass_subtitles(&s, 720, 1280, 10.0);
        assert_eq!(doc.matches("Dialogue:").count(), 2);
        assert_eq!(ass_time(3723.456), "1:02:03.46");
    }

    #[test]
    fn validation() {
        let ok = spec(json!({ "clips": [{ "source": "omni-1a2b3c4d5e6f" }, { "source": "color:#ff0000", "duration": 2, "transition": { "type": "fade" } }] }));
        assert!(validate(&ok).is_ok());
        let bad = spec(json!({ "clips": [{ "source": "omni-1a2b3c4d5e6f", "transition": { "type": "fade" } }] }));
        assert!(validate(&bad).is_err());
        let bad = spec(json!({ "clips": [{ "source": "file:///etc/passwd" }] }));
        assert!(validate(&bad).is_err());
        let bad = spec(json!({ "clips": [{ "source": "omni-1a2b3c4d5e6f", "speed": 9 }] }));
        assert!(validate(&bad).is_err());
        assert!(serde_json::from_value::<EditSpec>(json!({ "clips": [], "unknown": 1 })).is_err());
    }

    #[test]
    fn plan_has_transitions_texts_audio() {
        let s = spec(json!({
            "clips": [
                { "source": "https://x/a.mp4", "trim_start": 1, "trim_end": 5 },
                { "source": "https://x/b.jpg", "duration": 3, "zoom": "in", "transition": { "type": "slideleft", "duration": 0.5 } },
                { "source": "color:#E60000", "duration": 2 }
            ],
            "texts": [{ "text": "Promo 50%: hari ini saja!", "start": 0, "end": 3, "position": "top", "background": "#000000" }],
            "subtitles": { "items": [{ "text": "Pedesnya nagih", "start": 0.5, "end": 2.5 }] },
            "overlays": [{ "source": "https://x/logo.png" }],
            "audio": [{ "source": "https://x/m.mp3", "volume": 0.3, "loop": true, "fade_out": 1 }],
            "fade_out": 0.5
        }));
        validate(&s).unwrap();
        let vid = MediaInfo { duration: Some(8.0), has_video: true, has_audio: true, ..Default::default() };
        let img = MediaInfo { has_video: true, is_image: true, ..Default::default() };
        let aud = MediaInfo { duration: Some(30.0), has_audio: true, ..Default::default() };
        let mut res = HashMap::new();
        res.insert("https://x/a.mp4".to_string(), Resolved { file: Some("src0".into()), info: vid });
        res.insert("https://x/b.jpg".to_string(), Resolved { file: Some("src1".into()), info: img.clone() });
        res.insert("https://x/logo.png".to_string(), Resolved { file: Some("src2".into()), info: img });
        res.insert("https://x/m.mp3".to_string(), Resolved { file: Some("src3".into()), info: aud });
        let plan = build_plan(&s, &res).unwrap();
        // 4 + 3 - 0.5 (transisi) + 2 = 8.5 detik
        assert!((plan.total - 8.5).abs() < 1e-6, "{}", plan.total);
        let fc = &plan.args[plan.args.iter().position(|a| a == "-filter_complex").unwrap() + 1];
        assert!(fc.contains("xfade=transition=slideleft:duration=0.5:offset=3.5"));
        assert!(fc.contains("concat=n=2:v=1:a=1"));
        assert!(fc.contains("drawtext=fontfile=fb.ttf:textfile=t0.txt"));
        assert!(fc.contains("amix=inputs=2"));
        assert!(fc.contains("overlay="));
        assert!(plan.text_files.iter().any(|(_, t)| t.contains("Promo 50%")));
    }
}
