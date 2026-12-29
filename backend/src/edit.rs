//! Mesin editing video: dipakai AI agent (MCP) dan editor di dashboard (editor.rs). Timeline JSON (klip, transisi,
//! teks, subtitle, musik, logo, ukuran) dirakit dengan ffmpeg di latar belakang, lalu hasilnya disimpan seperti video
//! lain (job_files 72 jam + tautan /v/…). Gratis (tanpa kredit), dibatasi EDIT_DAILY_LIMIT render per hari per pengguna.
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

/// Edit video gratis: tidak memotong kredit (dashboard maupun MCP). Yang membatasi pemakaian server: EDIT_DAILY_LIMIT,
/// limiter per menit, jatah job aktif, dan antrean render.
pub const EDIT_CREDITS: i32 = 0;
pub const EDIT_DAILY_LIMIT: i64 = 60;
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

/// "clean:omni-…" = versi tanpa subtitle dari video buatan fitur link (subtitlenya dipasang lagi lewat `captions`).
fn split_clean(raw: &str) -> (bool, &str) {
    let raw = raw.trim();
    raw.strip_prefix("clean:").map_or((false, raw), |r| (true, r))
}

/// File unggahan editor ("upload-<hex>"): musik, foto, atau video dari perangkat pengguna. Disimpan di disk per akun.
pub fn parse_upload(raw: &str) -> Option<&str> {
    let id = raw.trim().strip_prefix("upload-")?;
    ((16..=32).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())).then_some(id)
}

/// Folder file unggahan editor. Dibersihkan `cache_janitor` (48 jam sejak terakhir dipakai, total maks 2 GB).
pub fn uploads_dir() -> PathBuf {
    std::env::temp_dir().join("vj-edit-uploads")
}
pub const UPLOAD_TTL: Duration = Duration::from_secs(48 * 3600);
const UPLOADS_MAX_BYTES: u64 = 2 * 1024 * 1024 * 1024;

/// Aset bawaan: "sticker:<id>" (PNG di STICKER_DIR) dan "sfx:<id>" (MP3 di SFX_DIR).
pub fn parse_asset(raw: &str) -> Option<(&'static str, &str)> {
    let raw = raw.trim();
    let (kind, id) = if let Some(id) = raw.strip_prefix("sticker:") {
        ("sticker", id)
    } else if let Some(id) = raw.strip_prefix("sfx:") {
        ("sfx", id)
    } else {
        return None;
    };
    ((1..=40).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')).then_some((kind, id))
}

pub fn asset_path(kind: &str, id: &str) -> PathBuf {
    let (key, default, ext) = if kind == "sticker" { ("STICKER_DIR", "assets/stickers", "png") } else { ("SFX_DIR", "assets/sfx", "mp3") };
    PathBuf::from(std::env::var(key).ok().filter(|s| !s.is_empty()).unwrap_or_else(|| default.into())).join(format!("{id}.{ext}"))
}

/// Path unggahan milik akun ini (nama file memuat id akun, jadi akun lain tidak bisa memakainya).
pub fn upload_path(user_id: i64, id: &str) -> PathBuf {
    uploads_dir().join(format!("u{user_id}-{id}"))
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
    /// Subtitle dari editor dashboard: huruf, warna, posisi, dan sorotan kata bebas dipilih.
    #[serde(default)]
    pub captions: Option<Captions>,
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
    /// Latar saat video tidak memenuhi layar (fit contain / diperkecil / digeser): "color" atau "blur".
    #[serde(default = "d_color")]
    pub canvas: String,
    /// Efek video pada rentang waktu (getar, kilat, buram, hitam putih, glitch, …).
    #[serde(default)]
    pub effects: Vec<Effect>,
}

fn d_color() -> String {
    "color".into()
}

/// Efek video di atas klip & layer, di bawah teks.
#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
pub struct Effect {
    #[serde(rename = "type")]
    pub kind: String,
    pub start: f64,
    pub end: f64,
}

pub const EFFECTS: [&str; 12] = ["shake", "zoom_pulse", "flash", "blur", "bw", "sepia", "glitch", "vignette", "invert", "letterbox", "grain", "warm"];

/// Posisi/ukuran/putaran klip di dalam bingkai. scale 1 = pas (sesuai fit); x/y = geser (% lebar/tinggi video).
#[derive(Deserialize, Debug, Clone, Default)]
#[serde(deny_unknown_fields, default)]
pub struct Transform {
    pub scale: Option<f64>,
    pub x: f64,
    pub y: f64,
    pub rotate: f64,
}

/// Titik kunci transform (detik sejak klip mulai).
#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
pub struct TKey {
    pub time: f64,
    #[serde(default = "d_one")]
    pub scale: f64,
    #[serde(default)]
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    #[serde(default)]
    pub rotate: f64,
}

/// Potong tepi sumber (% dari lebar/tinggi asli).
#[derive(Deserialize, Debug, Clone, Default)]
#[serde(deny_unknown_fields, default)]
pub struct Crop {
    pub left: f64,
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
}

/// Animasi masuk/keluar klip.
#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
pub struct ClipAnim {
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default = "d_half")]
    pub duration: f64,
}

pub const CLIP_ANIMS: [&str; 8] = ["fade", "zoom_in", "zoom_out", "slide_left", "slide_right", "slide_up", "slide_down", "spin"];
pub const VOICES: [&str; 5] = ["none", "chipmunk", "deep", "echo", "radio"];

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
    #[serde(default)]
    pub crop: Option<Crop>,
    #[serde(default)]
    pub transform: Option<Transform>,
    #[serde(default)]
    pub transform_keyframes: Vec<TKey>,
    #[serde(default)]
    pub anim_in: Option<ClipAnim>,
    #[serde(default)]
    pub anim_out: Option<ClipAnim>,
    /// Bekukan satu frame dari video (detik trim_start) selama `duration`.
    #[serde(default)]
    pub freeze: bool,
    /// Putar mundur.
    #[serde(default)]
    pub reverse: bool,
    /// Kurangi bising suara klip.
    #[serde(default)]
    pub denoise: bool,
    /// Pengubah suara: none, chipmunk, deep, echo, radio.
    #[serde(default = "d_none")]
    pub voice: String,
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
    /// Putaran (derajat).
    #[serde(default)]
    pub rotate: f64,
    #[serde(default)]
    pub fade_in: f64,
    #[serde(default)]
    pub fade_out: f64,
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
    /// Rona warna (derajat, -180..180).
    pub hue: f64,
    /// Suhu warna (-1 dingin .. 1 hangat).
    pub temperature: f64,
    /// Nuansa sepia/vintage (0..1).
    pub sepia: f64,
    /// Ketajaman (0..1).
    pub sharpen: f64,
    /// Vinyet / gelap di tepi (0..1).
    pub vignette: f64,
}

impl Filters {
    /// Matriks warna 3x3 (baris R, G, B) untuk suhu & sepia. Rumus yang sama dipakai pratinjau di browser.
    pub fn matrix(&self) -> Option<[f64; 9]> {
        if self.temperature.abs() < 1e-6 && self.sepia.abs() < 1e-6 {
            return None;
        }
        const SEPIA: [f64; 9] = [0.393, 0.769, 0.189, 0.349, 0.686, 0.168, 0.272, 0.534, 0.131];
        const ID: [f64; 9] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
        let s = self.sepia.clamp(0.0, 1.0);
        let mut m = [0.0; 9];
        for i in 0..9 {
            m[i] = ID[i] + (SEPIA[i] - ID[i]) * s;
        }
        let t = self.temperature.clamp(-1.0, 1.0);
        let gains = [1.0 + 0.16 * t, 1.0 + 0.04 * t, 1.0 - 0.18 * t];
        for row in 0..3 {
            for col in 0..3 {
                m[row * 3 + col] *= gains[row];
            }
        }
        Some(m)
    }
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
    /// Animasi keluar. Kosong = pudar bila `animation` bukan none.
    #[serde(default)]
    pub animation_out: Option<String>,
    /// Jenis huruf (lihat FONTS). Kosong = Montserrat.
    #[serde(default)]
    pub font: Option<String>,
    /// Tebal garis tepi (pengali, 1 = bawaan).
    #[serde(default = "d_one")]
    pub outline_width: f64,
    /// Bayangan. Kosong = otomatis (ada bila tanpa garis & tanpa kotak).
    #[serde(default)]
    pub shadow: Option<bool>,
}

/// Pilihan huruf: id → file di FONT_DIR.
pub const FONTS: [(&str, &str); 13] = [
    ("montserrat", "Montserrat-800.ttf"),
    ("montserrat-regular", "Montserrat-500.ttf"),
    ("poppins", "Poppins-ExtraBold.ttf"),
    ("bebas", "BebasNeue-Regular.ttf"),
    ("anton", "Anton-Regular.ttf"),
    ("bangers", "Bangers-Regular.ttf"),
    ("luckiest", "LuckiestGuy-Regular.ttf"),
    ("righteous", "Righteous-Regular.ttf"),
    ("abril", "AbrilFatface-Regular.ttf"),
    ("marker", "PermanentMarker-Regular.ttf"),
    ("pacifico", "Pacifico-Regular.ttf"),
    ("lobster", "Lobster-Regular.ttf"),
    ("courgette", "Courgette-Regular.ttf"),
];
pub const TEXT_ANIMS: [&str; 7] = ["none", "fade", "slide_up", "slide_down", "slide_left", "slide_right", "pop"];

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

/// Subtitle bergaya dari editor. Rumus letak dan ukurannya sama dengan CaptionLayer di src/components/editor/Captions.tsx.
#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
pub struct Captions {
    pub items: Vec<SubItem>,
    /// highlight = kata yang sedang diucapkan menyala, karaoke = menyala bertahap, word = satu kata bergantian, plain = tanpa sorotan.
    pub mode: String,
    pub font: String,
    /// Tinggi huruf, % lebar video (sama dengan TextItem.size).
    pub size: f64,
    /// Titik tengah, % tinggi video.
    pub y: f64,
    pub color: String,
    pub highlight: String,
    /// Warna kotak di belakang huruf. Kosong = garis tepi hitam.
    #[serde(default, rename = "box")]
    pub box_color: Option<String>,
}
pub const CAPTION_MODES: [&str; 4] = ["highlight", "karaoke", "word", "plain"];
const MAX_CAPTIONS: usize = 400;

/// Nama huruf di dalam berkasnya (salah nama = libass diam-diam memakai huruf lain) dan tinggi barisnya dibagi ukuran
/// huruf. Fontsize di ASS = tinggi baris (ascent + descent OS/2 win), bukan ukuran huruf seperti di CSS.
fn ass_font(id: &str) -> (&'static str, f64) {
    match id {
        "montserrat-regular" => ("Montserrat Thin Medium", 1.562),
        "poppins" => ("Poppins ExtraBold", 1.762),
        "bebas" => ("Bebas Neue", 1.3),
        "anton" => ("Anton", 1.7334),
        "bangers" => ("Bangers", 1.757),
        "luckiest" => ("Luckiest Guy", 1.2256),
        "righteous" => ("Righteous", 1.2417),
        "abril" => ("Abril Fatface", 1.349),
        "marker" => ("Permanent Marker", 1.4268),
        "pacifico" => ("Pacifico", 1.935),
        "lobster" => ("Lobster", 1.49),
        "courgette" => ("Courgette", 1.25),
        _ => ("Montserrat Thin ExtraBold", 1.562),
    }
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
    #[serde(default)]
    pub denoise: bool,
    #[serde(default = "d_none")]
    pub voice: String,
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
    if parse_ref(split_clean(s).1).is_some() || parse_upload(s).is_some() || parse_asset(s).is_some() || is_url(s) {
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
        if c.keyframes.len() > 12 || c.transform_keyframes.len() > 12 {
            return Err(format!("{w}.keyframes maksimal 12."));
        }
        if let Some(cr) = &c.crop {
            for (v, n) in [(cr.left, "left"), (cr.top, "top"), (cr.right, "right"), (cr.bottom, "bottom")] {
                range(v, 0.0, 45.0, &format!("{w}.crop.{n}"))?;
            }
        }
        let check_tf = |sc: f64, x: f64, y: f64, r: f64, what: &str| -> Result<(), String> {
            range(sc, 0.1, 5.0, &format!("{what}.scale"))?;
            range(x, -150.0, 150.0, &format!("{what}.x"))?;
            range(y, -150.0, 150.0, &format!("{what}.y"))?;
            range(r, -720.0, 720.0, &format!("{what}.rotate"))
        };
        if let Some(t) = &c.transform {
            check_tf(t.scale.unwrap_or(1.0), t.x, t.y, t.rotate, &format!("{w}.transform"))?;
        }
        for (k, kf) in c.transform_keyframes.iter().enumerate() {
            range(kf.time, 0.0, 120.0, &format!("{w}.transform_keyframes[{k}].time"))?;
            check_tf(kf.scale, kf.x, kf.y, kf.rotate, &format!("{w}.transform_keyframes[{k}]"))?;
        }
        for (a, n) in [(&c.anim_in, "anim_in"), (&c.anim_out, "anim_out")] {
            if let Some(a) = a {
                if !CLIP_ANIMS.contains(&a.kind.as_str()) {
                    return Err(format!("{w}.{n}.type harus salah satu: {}.", CLIP_ANIMS.join(", ")));
                }
                range(a.duration, 0.1, 3.0, &format!("{w}.{n}.duration"))?;
            }
        }
        if !VOICES.contains(&c.voice.as_str()) {
            return Err(format!("{w}.voice harus salah satu: {}.", VOICES.join(", ")));
        }
        if c.reverse && c.freeze {
            return Err(format!("{w}: reverse dan freeze tidak bisa bersamaan."));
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
            range(f.hue, -180.0, 180.0, &format!("{w}.filters.hue"))?;
            range(f.temperature, -1.0, 1.0, &format!("{w}.filters.temperature"))?;
            range(f.sepia, 0.0, 1.0, &format!("{w}.filters.sepia"))?;
            range(f.sharpen, 0.0, 1.0, &format!("{w}.filters.sharpen"))?;
            range(f.vignette, 0.0, 1.0, &format!("{w}.filters.vignette"))?;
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
        if !TEXT_ANIMS.contains(&t.animation.as_str()) || t.animation_out.as_deref().is_some_and(|a| !TEXT_ANIMS.contains(&a)) {
            return Err(format!("{w}.animation harus salah satu: {}.", TEXT_ANIMS.join(", ")));
        }
        if t.font.as_deref().is_some_and(|f| !FONTS.iter().any(|(id, _)| *id == f)) {
            return Err(format!("{w}.font tidak dikenal. Pilihan: {}.", FONTS.iter().map(|f| f.0).collect::<Vec<_>>().join(", ")));
        }
        range(t.outline_width, 0.0, 4.0, &format!("{w}.outline_width"))?;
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
    if let Some(c) = &spec.captions {
        if c.items.len() > MAX_CAPTIONS {
            return Err(format!("Maksimal {MAX_CAPTIONS} potongan subtitle."));
        }
        if !CAPTION_MODES.contains(&c.mode.as_str()) || !FONTS.iter().any(|(id, _)| *id == c.font) {
            return Err("Gaya subtitle tidak dikenal. Muat ulang editor lalu coba lagi.".into());
        }
        range(c.size, 2.0, 20.0, "captions.size")?;
        range(c.y, 0.0, 100.0, "captions.y")?;
        for col in [Some(&c.color), Some(&c.highlight), c.box_color.as_ref()].into_iter().flatten() {
            parse_color(col).ok_or("Warna subtitle harus seperti #FFFFFF.")?;
        }
        for (i, it) in c.items.iter().enumerate() {
            check_text(&it.text, it.start, it.end, &format!("captions.items[{i}]"))?;
            if it.words.as_ref().is_some_and(|w| w.len() > 60) {
                return Err(format!("captions.items[{i}].words maksimal 60."));
            }
            if it.words.iter().flatten().any(|w| !w.start.is_finite() || !w.end.is_finite() || w.text.chars().count() > 300) {
                return Err(format!("captions.items[{i}].words tidak valid."));
            }
        }
    }
    if spec.overlays.len() > MAX_OVERLAYS {
        return Err(format!("Maksimal {MAX_OVERLAYS} overlay."));
    }
    for (i, o) in spec.overlays.iter().enumerate() {
        let w = format!("overlays[{i}]");
        if !is_url(o.source.trim()) && parse_upload(&o.source).is_none() && parse_asset(&o.source).is_none() {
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
        range(l.rotate, -360.0, 360.0, &format!("{w}.rotate"))?;
        range(l.fade_in, 0.0, 5.0, &format!("{w}.fade_in"))?;
        range(l.fade_out, 0.0, 5.0, &format!("{w}.fade_out"))?;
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
        if !VOICES.contains(&a.voice.as_str()) {
            return Err(format!("{w}.voice harus salah satu: {}.", VOICES.join(", ")));
        }
    }
    range(spec.fade_in, 0.0, 5.0, "fade_in")?;
    range(spec.fade_out, 0.0, 5.0, "fade_out")?;
    if !matches!(spec.canvas.as_str(), "color" | "blur") {
        return Err("canvas harus color atau blur.".into());
    }
    if spec.effects.len() > 12 {
        return Err("Maksimal 12 efek.".into());
    }
    for (i, e) in spec.effects.iter().enumerate() {
        if !EFFECTS.contains(&e.kind.as_str()) {
            return Err(format!("effects[{i}].type harus salah satu: {}.", EFFECTS.join(", ")));
        }
        if !(e.start.is_finite() && e.end.is_finite() && e.start >= 0.0 && e.end > e.start + 0.1 && e.end <= MAX_TOTAL_SECS) {
            return Err(format!("effects[{i}]: start/end tidak valid."));
        }
    }
    if spec.clips.iter().filter(|c| c.reverse).count() > 4 {
        return Err("Maksimal 4 klip diputar mundur.".into());
    }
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
    if let Some((kind, id)) = parse_asset(source) {
        let path = asset_path(kind, id);
        return if path.is_file() { Ok(path) } else { Err(format!("{source} tidak ada.")) };
    }
    if let Some(id) = parse_upload(source) {
        let path = upload_path(user_id, id);
        if !tokio::fs::try_exists(&path).await.unwrap_or(false) {
            return Err("file unggahan sudah tidak ada di server (lewat 48 jam). Unggah ulang filenya.".into());
        }
        touch(&path);
        return Ok(path);
    }
    let dir = cache_dir();
    tokio::fs::create_dir_all(&dir).await.map_err(|_| "gagal menyiapkan cache.".to_string())?;
    let (clean, reference) = split_clean(source);
    if let Some(r) = parse_ref(reference) {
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
        let path = dir.join(format!("{engine}-{upstream}{}.mp4", if clean { "-clean" } else { "" }));
        if fresh(&path, CACHE_TTL) {
            touch(&path);
            return Ok(path);
        }
        let tmp = dir.join(format!("{engine}-{upstream}.{}.part", crate::util::random_hex(4)));
        let copied = crate::files::copy_to_file(&state.db, job_id, if clean { crate::files::Part::Clean } else { crate::files::Part::Final }, &tmp).await.map_err(|_| "gagal membaca video dari database.".to_string())?;
        if !copied {
            let Some(engine) = Engine::parse(engine).filter(|_| !clean) else {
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

/// Tiap 10 menit: buang bahan cache yang tidak dipakai 30 menit (unggahan editor: 48 jam), lalu yang paling lama
/// bila folder melebihi batasnya.
pub async fn cache_janitor() {
    let mut tick = tokio::time::interval(Duration::from_secs(600));
    loop {
        tick.tick().await;
        sweep(&cache_dir(), CACHE_TTL, CACHE_MAX_BYTES);
        sweep(&uploads_dir(), UPLOAD_TTL, UPLOADS_MAX_BYTES);
    }
}

fn sweep(dir: &Path, ttl: Duration, max_bytes: u64) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    let mut files: Vec<(std::time::SystemTime, u64, PathBuf)> = Vec::new();
    for e in rd.flatten() {
        let Ok(m) = e.metadata() else { continue };
        let modified = m.modified().unwrap_or(std::time::UNIX_EPOCH);
        let stale = modified.elapsed().map(|a| a > ttl).unwrap_or(true);
        if stale {
            let _ = std::fs::remove_file(e.path());
        } else {
            files.push((modified, m.len(), e.path()));
        }
    }
    let mut total: u64 = files.iter().map(|f| f.1).sum();
    files.sort_by_key(|f| f.0);
    for (_, len, path) in files {
        if total <= max_bytes {
            break;
        }
        if std::fs::remove_file(&path).is_ok() {
            total -= len;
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

/// Dokumen ASS untuk subtitle dari editor. Setiap kata punya baris sendiri: sorotannya pindah tepat saat kata itu diucapkan.
pub fn ass_captions(c: &Captions, w: u32, h: u32, total: f64) -> String {
    let color = |raw: &str| ass_color(&parse_color(raw).map(|v| v.0).unwrap_or_else(|| "0xFFFFFF".into()));
    let (font, ratio) = ass_font(&c.font);
    let fs = w as f64 * c.size / 100.0;
    let (border, edge, back) = match &c.box_color {
        Some(b) => (3, fs * 0.28, color(b)),
        None => (1, fs * 0.14, "&H00000000".into()),
    };
    let (base, lit) = (color(&c.color), color(&c.highlight));
    let mut doc = format!(
        "[Script Info]\nScriptType: v4.00+\nPlayResX: {w}\nPlayResY: {h}\nWrapStyle: 0\nScaledBorderAndShadow: yes\n\n\
[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n\
Style: S,{font},{},{base},{base},{back},{back},0,0,0,0,100,100,0,0,{border},{},0,5,{m},{m},0,1\n\n\
[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n",
        n(fs * ratio),
        n(edge),
        m = (w as f64 / 12.0).round() as i64,
    );
    let pos = format!("\\pos({},{})", n(w as f64 / 2.0), n(h as f64 * c.y / 100.0));
    for it in c.items.iter().filter(|it| it.start < total) {
        let words = word_times(it);
        let stop = it.end.min(total);
        let mut push = |start: f64, end: f64, text: String| {
            if end - start >= 0.02 {
                doc.push_str(&format!("Dialogue: 0,{},{},S,,0,0,0,,{text}\n", ass_time(start), ass_time(end)));
            }
        };
        if c.mode == "plain" {
            let line = words.iter().map(|x| ass_text(&x.0)).collect::<Vec<_>>().join(" ");
            push(it.start, stop, format!("{{{pos}}}{line}"));
            continue;
        }
        for (i, (text, start, _)) in words.iter().enumerate() {
            let start = if i == 0 { it.start } else { *start };
            let end = words.get(i + 1).map_or(stop, |next| next.1.min(stop));
            if c.mode == "word" {
                push(start, end, format!("{{{pos}\\fscx70\\fscy70\\t(0,90,\\fscx100\\fscy100)}}{}", ass_text(text)));
                continue;
            }
            let line = words.iter().enumerate().map(|(k, x)| {
                let on = if c.mode == "karaoke" { k <= i } else { k == i };
                format!("{{\\1c{}&}}{}", if on { &lit } else { &base }, ass_text(&x.0))
            });
            push(start, end, format!("{{{pos}}}{}", line.collect::<Vec<_>>().join(" ")));
        }
    }
    doc
}

/// Filter warna sebelum diskala (urutan sama dengan pratinjau di browser).
fn color_filters(f: &Filters) -> Vec<String> {
    let mut out = Vec::new();
    let (cn, sa) = (f.contrast.unwrap_or(1.0), f.saturation.unwrap_or(1.0));
    if f.brightness.abs() > 1e-6 || (cn - 1.0).abs() > 1e-6 || (sa - 1.0).abs() > 1e-6 {
        out.push(format!("eq=brightness={}:contrast={}:saturation={}", n(f.brightness), n(cn), n(sa)));
    }
    if f.hue.abs() > 0.5 {
        out.push(format!("hue=h={}", n(f.hue)));
    }
    if let Some(m) = f.matrix() {
        out.push(format!(
            "colorchannelmixer=rr={}:rg={}:rb={}:gr={}:gg={}:gb={}:br={}:bg={}:bb={}",
            n(m[0]),
            n(m[1]),
            n(m[2]),
            n(m[3]),
            n(m[4]),
            n(m[5]),
            n(m[6]),
            n(m[7]),
            n(m[8])
        ));
    }
    if f.grayscale {
        out.push("hue=s=0".into());
    }
    if f.blur > 0.0 {
        out.push(format!("boxblur={}", n(f.blur.round().max(1.0))));
    }
    if f.sharpen > 0.01 {
        out.push(format!("unsharp=5:5:{}", n(0.3 + 1.2 * f.sharpen)));
    }
    out
}

fn vignette_filter(f: &Filters) -> Option<String> {
    (f.vignette > 0.01).then(|| format!("vignette=angle={}", n(0.25 + 0.75 * f.vignette.min(1.0))))
}

pub enum EffectPlan {
    /// Filter yang mendukung `enable` (diberi batas waktu satu per satu).
    Inline(Vec<String>),
    /// Filter tanpa `enable` (crop/scale): dijalankan di cabang lalu ditumpuk hanya pada rentang efek.
    Branch(String),
}

/// Filter satu efek video. `s0` = detik mulai efek (untuk ekspresi waktu).
pub fn effect_filters(kind: &str, w: u32, h: u32, s0: &str) -> EffectPlan {
    let one = |f: &str| EffectPlan::Inline(vec![f.to_string()]);
    match kind {
        "shake" => EffectPlan::Branch(format!(
            "crop=w=iw*0.92:h=ih*0.92:x='iw*0.04+iw*0.03*sin(t*41)':y='ih*0.04+ih*0.025*cos(t*37)',scale={w}:{h}:flags={SWS}"
        )),
        "zoom_pulse" => EffectPlan::Branch(format!(
            "scale=w='trunc({w}*(1.08+0.06*sin((t-{s0})*9))/2)*2':h='trunc({h}*(1.08+0.06*sin((t-{s0})*9))/2)*2':eval=frame:flags={SWS},crop={w}:{h}"
        )),
        "flash" => one(&format!("eq=brightness='0.6*max(0,1-mod(t-{s0},0.5)/0.2)':eval=frame")),
        "blur" => one("boxblur=12:2"),
        "bw" => one("hue=s=0"),
        "sepia" => one("colorchannelmixer=rr=0.393:rg=0.769:rb=0.189:gr=0.349:gg=0.686:gb=0.168:br=0.272:bg=0.534:bb=0.131"),
        "glitch" => one("rgbashift=rh=-14:bh=14:gv=4"),
        "vignette" => one("vignette=angle=PI/3"),
        "invert" => one("negate"),
        "letterbox" => EffectPlan::Inline(vec![
            "drawbox=x=0:y=0:w=iw:h=ih*0.12:color=black:t=fill".into(),
            "drawbox=x=0:y=ih*0.88:w=iw:h=ih*0.12:color=black:t=fill".into(),
        ]),
        "grain" => one("noise=alls=22:allf=t"),
        _ => one("colorchannelmixer=rr=1.15:gg=1.03:bb=0.82"),
    }
}

/// Kurangi bising & pengubah suara (setelah aformat 44100 Hz).
fn audio_fx(denoise: bool, voice: &str) -> Vec<String> {
    let mut out = Vec::new();
    if denoise {
        out.push("afftdn=nr=14:nf=-35".into());
    }
    match voice {
        "chipmunk" => out.extend(["asetrate=59535".to_string(), "aresample=44100".into(), "atempo=0.7407".into()]),
        "deep" => out.extend(["asetrate=34398".to_string(), "aresample=44100".into(), "atempo=1.2821".into()]),
        "echo" => out.push("aecho=0.8:0.7:110:0.35".into()),
        "radio" => out.extend(["highpass=f=450".to_string(), "lowpass=f=3200".into(), "volume=1.6".into()]),
        _ => {}
    }
    out
}

/// Ekspresi gerak klip (waktu `t` = detik sejak klip mulai): ukuran, geser (% bingkai), putaran (derajat).
pub struct Motion {
    pub scale: String,
    pub x: String,
    pub y: String,
    pub rotate: String,
    pub rotates: bool,
    pub dynamic: bool,
    pub fade_in: Option<f64>,
    pub fade_out: Option<f64>,
}

pub fn clip_motion(c: &Clip, d: f64) -> Motion {
    let tf = c.transform.clone().unwrap_or_default();
    let mut kf = c.transform_keyframes.clone();
    kf.sort_by(|a, b| a.time.total_cmp(&b.time));
    let pw = |f: &dyn Fn(&TKey) -> f64| piecewise(&kf.iter().map(|k| (k.time.min(d), f(k))).collect::<Vec<_>>(), "t");
    let (mut s, mut x, mut y, mut r) = if kf.is_empty() {
        (n(tf.scale.unwrap_or(1.0)), n(tf.x), n(tf.y), n(tf.rotate))
    } else {
        (pw(&|k| k.scale), pw(&|k| k.x), pw(&|k| k.y), pw(&|k| k.rotate))
    };
    let mut dynamic = kf.len() > 1;
    let mut rotates = if kf.is_empty() { tf.rotate.abs() > 0.01 } else { kf.iter().any(|k| k.rotate.abs() > 0.01) };
    let (mut fade_in, mut fade_out) = (None, None);
    if let Some(a) = &c.anim_in {
        let dd = a.duration.min(d / 2.0).max(0.05);
        // Perlambatan di ujung: e naik 0→1 cepat lalu melambat.
        let e = format!("(1-pow(1-min(1,t/{}),2))", n(dd));
        match a.kind.as_str() {
            "fade" => fade_in = Some(dd),
            "zoom_in" => s = format!("({s})*(0.6+0.4*{e})"),
            "zoom_out" => s = format!("({s})*(1.4-0.4*{e})"),
            "slide_left" => x = format!("({x})+100*(1-{e})"),
            "slide_right" => x = format!("({x})-100*(1-{e})"),
            "slide_up" => y = format!("({y})+100*(1-{e})"),
            "slide_down" => y = format!("({y})-100*(1-{e})"),
            "spin" => {
                r = format!("({r})-360*(1-{e})");
                rotates = true;
                s = format!("({s})*(0.5+0.5*{e})");
            }
            _ => {}
        }
        dynamic |= a.kind != "fade";
    }
    if let Some(a) = &c.anim_out {
        let dd = a.duration.min(d / 2.0).max(0.05);
        let q = format!("pow(max(0,(t-{})/{}),2)", n(d - dd), n(dd));
        match a.kind.as_str() {
            "fade" => fade_out = Some(dd),
            "zoom_in" => s = format!("({s})*(1+0.5*{q})"),
            "zoom_out" => s = format!("({s})*(1-0.6*{q})"),
            "slide_left" => x = format!("({x})-100*{q}"),
            "slide_right" => x = format!("({x})+100*{q}"),
            "slide_up" => y = format!("({y})-100*{q}"),
            "slide_down" => y = format!("({y})+100*{q}"),
            "spin" => {
                r = format!("({r})+360*{q}");
                rotates = true;
                s = format!("({s})*(1-0.5*{q})");
            }
            _ => {}
        }
        dynamic |= a.kind != "fade";
    }
    Motion { scale: s, x, y, rotate: r, rotates, dynamic, fade_in, fade_out }
}

struct Resolved {
    file: Option<PathBuf>,
    info: MediaInfo,
}

pub struct Plan {
    pub args: Vec<String>,
    pub total: f64,
    pub text_files: Vec<(String, String)>,
    /// Font pilihan pengguna (nama file di FONT_DIR) yang perlu disalin ke folder kerja.
    pub font_files: Vec<String>,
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
        // Gambar atau frame beku: satu frame diskala/difilter sekali lalu diulang (bukan didekode 30x per detik).
        let mut image = false;
        let v_label: String;
        if let Some((col, _)) = &color {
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
                let k = add_input(vec!["-threads".into(), DEC_THREADS.into(), "-i".into(), file], &mut inputs);
                v_label = format!("{k}:v");
                image = true;
            } else if c.freeze {
                d = c.duration.unwrap_or(2.0);
                let dur = r.info.duration.unwrap_or(0.0);
                let at = c.trim_start.min((dur - 0.05).max(0.0));
                let k = add_input(vec!["-threads".into(), DEC_THREADS.into(), "-ss".into(), n(at), "-i".into(), file], &mut inputs);
                v_label = format!("{k}:v");
                image = true;
                chain.push("trim=end_frame=1,setpts=PTS-STARTPTS".into());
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
        if let Some(cr) = c.crop.as_ref().filter(|cr| cr.left + cr.top + cr.right + cr.bottom > 0.01) {
            chain.push(format!(
                "crop=trunc(iw*{}/2)*2:trunc(ih*{}/2)*2:iw*{}:ih*{}",
                n((100.0 - cr.left - cr.right) / 100.0),
                n((100.0 - cr.top - cr.bottom) / 100.0),
                n(cr.left / 100.0),
                n(cr.top / 100.0)
            ));
        }
        match c.flip.as_str() {
            "horizontal" => chain.push("hflip".into()),
            "vertical" => chain.push("vflip".into()),
            _ => {}
        }
        if let Some(f) = &c.filters {
            chain.extend(color_filters(f));
        }
        let vignette = c.filters.as_ref().and_then(vignette_filter);
        let frames = (d * FPS as f64).ceil().max(1.0);
        let compose = color.is_none()
            && (c.transform.is_some()
                || !c.transform_keyframes.is_empty()
                || c.anim_in.is_some()
                || c.anim_out.is_some()
                || (spec.canvas == "blur" && c.fit == "contain"));
        if compose {
            // Klip ditaruh di atas latar (warna / video yang diburamkan) dengan posisi, ukuran, putaran & animasi.
            let fit = if c.fit == "contain" { "decrease" } else { "increase" };
            chain.push(format!("scale={w}:{h}:force_original_aspect_ratio={fit}:flags={SWS},scale=trunc(iw/2)*2:trunc(ih/2)*2:flags={SWS}"));
            if let Some(v) = &vignette {
                chain.push(v.clone());
            }
            if image {
                chain.push(format!("loop=loop={}:size=1:start=0,setpts=N/{FPS}/TB", n(frames + 1.0)));
            }
            let base = format!("cb{i}");
            fg.push(format!("[{v_label}]{}[{base}]", chain.join(",")));
            let fg_in = if spec.canvas == "blur" {
                let even = |v: u32| ((v / 8).max(2) / 2 * 2).max(2);
                fg.push(format!("[{base}]split[cf{i}][cs{i}]"));
                fg.push(format!(
                    "[cs{i}]scale={w}:{h}:force_original_aspect_ratio=increase:flags={SWS},crop={w}:{h},scale={}:{}:flags={SWS},boxblur=6:2,scale={w}:{h}:flags={SWS},setsar=1,fps={FPS},format=yuv420p,tpad=stop_mode=clone:stop_duration=1,trim=duration={}[cg{i}]",
                    even(w),
                    even(h),
                    n(d)
                ));
                format!("cf{i}")
            } else {
                fg.push(format!("color=c={bg}:s={w}x{h}:r={FPS}:d={}[cg{i}]", n(d)));
                base
            };
            let m = clip_motion(c, d);
            let mut dyn_chain: Vec<String> = vec!["format=rgba".into()];
            if m.rotates {
                dyn_chain.push(format!("rotate=a='({})*PI/180':ow='hypot(iw,ih)':oh='hypot(iw,ih)':c=black@0", m.rotate));
            }
            if m.dynamic {
                dyn_chain.push(format!("scale=w='max(2,trunc(iw*({s})/2)*2)':h='max(2,trunc(ih*({s})/2)*2)':eval=frame:flags={SWS}", s = m.scale));
            } else if m.scale != "1" {
                dyn_chain.push(format!("scale=trunc(iw*{s}/2)*2:trunc(ih*{s}/2)*2:flags={SWS}", s = m.scale));
            }
            if let Some(fi) = m.fade_in {
                dyn_chain.push(format!("fade=t=in:st=0:d={}:alpha=1", n(fi)));
            }
            if let Some(fo) = m.fade_out {
                dyn_chain.push(format!("fade=t=out:st={}:d={}:alpha=1", n((d - fo).max(0.0)), n(fo)));
            }
            fg.push(format!("[{fg_in}]{}[cd{i}]", dyn_chain.join(",")));
            fg.push(format!(
                "[cg{i}][cd{i}]overlay=x='(W-w)/2+({})*W/100':y='(H-h)/2+({})*H/100':eval={}:eof_action=pass,fps={FPS},format=yuv420p,setsar=1,tpad=stop_mode=clone:stop_duration=1,trim=duration={},settb=AVTB[v{i}]",
                m.x,
                m.y,
                if m.dynamic { "frame" } else { "init" },
                n(d)
            ));
        } else {
            if color.is_none() {
                if c.fit == "contain" {
                    chain.push(format!("scale={w}:{h}:force_original_aspect_ratio=decrease:flags={SWS},pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color={bg}"));
                } else {
                    chain.push(format!("scale={w}:{h}:force_original_aspect_ratio=increase:flags={SWS},crop={w}:{h}"));
                }
            }
            if let Some(v) = vignette {
                chain.push(v);
            }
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
        }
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
                a.extend(audio_fx(c.denoise, &c.voice));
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
        if l.rotate.abs() > 0.01 {
            chain.push(format!("format=rgba,rotate=a={a}:ow=rotw({a}):oh=roth({a}):c=black@0", a = n(l.rotate.to_radians())));
        }
        if r.info.is_image {
            chain.push(format!("loop=loop={}:size=1:start=0,setpts=N/{FPS}/TB", n((len * FPS as f64).ceil() + 1.0)));
        }
        if l.fade_in > 0.0 {
            chain.push(format!("format=rgba,fade=t=in:st=0:d={}:alpha=1", n(l.fade_in.min(len / 2.0))));
        }
        if l.fade_out > 0.0 {
            let fo = l.fade_out.min(len / 2.0);
            chain.push(format!("format=rgba,fade=t=out:st={}:d={}:alpha=1", n(len - fo), n(fo)));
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

    // 3b. Efek video pada rentang waktu (di bawah teks). Filter yang mendukung `enable` langsung dibatasi waktunya
    // (tanpa memecah aliran, supaya frame tidak menumpuk di memori); getar & zoom memakai cabang yang berjalan seiring.
    for (k, e) in spec.effects.iter().enumerate() {
        if e.start >= total - 0.05 {
            continue;
        }
        let (s0, e0) = (n(e.start), n(e.end.min(total)));
        match effect_filters(&e.kind, w, h, &s0) {
            EffectPlan::Inline(list) => {
                let chain: Vec<String> = list
                    .into_iter()
                    .map(|f| format!("{f}{}enable='between(t,{s0},{e0})'", if f.contains('=') { ":" } else { "=" }))
                    .collect();
                fg.push(format!("[{cv}]{}[ex{k}]", chain.join(",")));
            }
            EffectPlan::Branch(f) => {
                fg.push(format!("[{cv}]split[em{k}][es{k}]"));
                fg.push(format!("[es{k}]{f}[ef{k}]"));
                fg.push(format!("[em{k}][ef{k}]overlay=eof_action=pass:enable='between(t,{s0},{e0})'[ex{k}]"));
            }
        }
        cv = format!("ex{k}");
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
                animation_out: None,
                font: None,
                outline_width: 1.0,
                shadow: None,
            });
        }
    }
    let mut dt = 0usize;
    let mut font_files: Vec<String> = Vec::new();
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
        let font = match t.font.as_deref().and_then(|f| FONTS.iter().find(|(id, _)| *id == f)) {
            Some((_, file)) => {
                if !font_files.iter().any(|x| x == file) {
                    font_files.push(file.to_string());
                }
                *file
            }
            None if t.bold => "fb.ttf",
            None => "fr.ttf",
        };
        let (s0, e0) = (n(t.start), n(end));
        let f = n(0.25f64.min((end - t.start) / 3.0));
        let a_in = t.animation.as_str();
        let a_out = t.animation_out.as_deref().unwrap_or(if a_in == "none" { "none" } else { "fade" });
        let alpha_in = if a_in == "none" { None } else { Some(format!("min(1,(t-{s0})/{f})")) };
        let alpha_out = if a_out == "none" { None } else { Some(format!("min(1,({e0}-t)/{f})")) };
        let alpha = match (alpha_in, alpha_out) {
            (None, None) if col_a >= 0.999 => String::new(),
            (None, None) => format!(":alpha={}", n(col_a)),
            (i, o) => format!(":alpha='max(0,min({},{}))*{}'", i.unwrap_or_else(|| "1".into()), o.unwrap_or_else(|| "1".into()), n(col_a)),
        };
        // Gerak masuk (pin: 1→0 dalam 0,3 dtk) & keluar (pout: 0→1 di 0,3 dtk terakhir).
        let pin = format!("max(0,1-(t-{s0})/0.3)");
        let pout = format!("max(0,1-({e0}-t)/0.3)");
        let mut dy: Vec<String> = Vec::new();
        let mut dx: Vec<String> = Vec::new();
        let mut k: Vec<String> = Vec::new();
        let (sh, sw) = (n(fs * 1.2), n(w as f64 * 0.15));
        match a_in {
            "slide_up" => dy.push(format!("{sh}*{pin}")),
            "slide_down" => dy.push(format!("-{sh}*{pin}")),
            "slide_left" => dx.push(format!("{sw}*{pin}")),
            "slide_right" => dx.push(format!("-{sw}*{pin}")),
            "pop" => k.push(format!("(1-0.5*{pin}*{pin})")),
            _ => {}
        }
        match a_out {
            "slide_up" => dy.push(format!("-{sh}*{pout}")),
            "slide_down" => dy.push(format!("{sh}*{pout}")),
            "slide_left" => dx.push(format!("-{sw}*{pout}")),
            "slide_right" => dx.push(format!("{sw}*{pout}")),
            "pop" => k.push(format!("(1-0.5*{pout}*{pout})")),
            _ => {}
        }
        let kexpr = (!k.is_empty()).then(|| k.join("*"));
        let cyb = base_y + block / 2.0;
        for (li, line) in lines.iter().enumerate() {
            let file = format!("t{dt}.txt");
            text_files.push((file.clone(), line.clone()));
            dt += 1;
            let y0 = base_y + li as f64 * line_h;
            let mut yparts = match &kexpr {
                Some(ke) => vec![format!("{}+({})*({})", n(cyb), n(y0 - cyb), ke), format!("{}*(1-({ke}))/2", n(fs))],
                None => vec![n(y0)],
            };
            yparts.extend(dy.iter().cloned());
            let y = if yparts.len() == 1 { yparts[0].clone() } else { format!("'{}'", yparts.join("+")) };
            let cx = match t.x {
                Some(x) => format!("w*{}", n(x / 100.0)),
                None => "w/2".into(),
            };
            let mut xparts = vec![format!("{cx}-text_w/2")];
            xparts.extend(dx.iter().cloned());
            let x = format!("'{}'", xparts.join("+"));
            let size = match &kexpr {
                Some(ke) => format!("'{}*{ke}'", n(fs)),
                None => n(fs),
            };
            let mut f = format!(
                "drawtext=fontfile={font}:textfile={file}:expansion=none:fontsize={size}:fontcolor={col}:x={x}:y={y}:enable='between(t,{s0},{e0})'{alpha}"
            );
            if let Some(b) = &t.background {
                let (bc, _) = parse_color(b).unwrap_or(("0x000000".into(), 1.0));
                f.push_str(&format!(":box=1:boxcolor={bc}@{}:boxborderw={}", n(t.background_opacity), n((fs * 0.28).round())));
            }
            if t.outline && t.outline_width > 0.01 {
                f.push_str(&format!(":borderw={}:bordercolor={oc}", n((fs * 0.09 * t.outline_width).round().max(1.0))));
            }
            let shadow = t.shadow.unwrap_or(!t.outline && t.background.is_none());
            if shadow {
                let o = n((fs * 0.05).round().max(2.0));
                f.push_str(&format!(":shadowx={o}:shadowy={o}:shadowcolor=0x000000@0.6"));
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
    if let Some(c) = spec.captions.as_ref().filter(|c| !c.items.is_empty()) {
        text_files.push(("caps.ass".into(), ass_captions(c, w, h, total)));
        fg.push(format!("[{cv}]ass=caps.ass:fontsdir=fonts[vcap]"));
        cv = "vcap".into();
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
        ch.extend(audio_fx(a.denoise, &a.voice));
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
    Ok(Plan { args, total, text_files, font_files })
}

/// Klip yang diputar mundur dibalik dulu per potongan 1 detik: filter `reverse` menyimpan semua frame di RAM, jadi
/// membalik klip utuh bisa butuh ratusan MB. Potongan dibalik satu per satu lalu disambung dengan urutan terbalik.
async fn prepare_reversed(spec: &mut EditSpec, res: &mut HashMap<String, Resolved>, dir: &Path) -> Result<(), String> {
    for i in 0..spec.clips.len() {
        if !spec.clips[i].reverse {
            continue;
        }
        let c = spec.clips[i].clone();
        spec.clips[i].reverse = false;
        let Some(r) = res.get(c.source.trim()) else { continue };
        if r.info.is_image || c.freeze || c.source.starts_with("color:") {
            continue;
        }
        let file = r.file.clone().ok_or("bahan tidak ditemukan")?;
        let has_audio = r.info.has_audio;
        let dur = r.info.duration.ok_or_else(|| format!("clips[{i}]: durasi video tidak terbaca."))?;
        let te = c.trim_end.unwrap_or(dur).min(dur);
        let span = te - c.trim_start;
        if span < 0.2 {
            return Err(format!("clips[{i}]: terlalu pendek untuk diputar mundur."));
        }
        if span > 30.0 {
            return Err(format!("clips[{i}]: klip mundur maksimal 30 detik. Potong dulu klipnya."));
        }
        let mut segs: Vec<PathBuf> = Vec::new();
        let mut st = c.trim_start;
        let mut k = 0;
        while te - st > 0.04 {
            let len = (te - st).min(1.0);
            let out = dir.join(format!("rv{i}_{k}.mp4"));
            let mut cmd = ffmpeg_cmd();
            cmd.args(["-hide_banner", "-loglevel", "error", "-y", "-threads", "1", "-ss", &n(st), "-t", &n(len), "-i"]).arg(&file);
            cmd.args(["-vf", "reverse", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "16", "-pix_fmt", "yuv420p", "-threads", "2"]);
            if has_audio {
                cmd.args(["-af", "areverse", "-c:a", "aac", "-b:a", "160k"]);
            } else {
                cmd.arg("-an");
            }
            let o = cmd.arg(&out).current_dir(dir).stdin(Stdio::null()).kill_on_drop(true).output().await.map_err(|_| "ffmpeg tidak bisa dijalankan.".to_string())?;
            if !o.status.success() {
                return Err(format!("clips[{i}]: gagal membalik video."));
            }
            segs.push(out);
            st += len;
            k += 1;
        }
        let joined = dir.join(format!("rv{i}.mp4"));
        let mut cmd = ffmpeg_cmd();
        cmd.args(["-hide_banner", "-loglevel", "error", "-y"]);
        for seg in segs.iter().rev() {
            cmd.args(["-threads", "1", "-i"]).arg(seg);
        }
        let pads: String = (0..segs.len()).map(|j| if has_audio { format!("[{j}:v][{j}:a]") } else { format!("[{j}:v]") }).collect();
        let filter = format!("{pads}concat=n={}:v=1:a={}", segs.len(), if has_audio { 1 } else { 0 });
        cmd.args(["-filter_complex", &filter, "-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-pix_fmt", "yuv420p", "-threads", "2"]);
        if has_audio {
            cmd.args(["-c:a", "aac", "-b:a", "160k"]);
        }
        let o = cmd.arg(&joined).current_dir(dir).stdin(Stdio::null()).kill_on_drop(true).output().await.map_err(|_| "ffmpeg tidak bisa dijalankan.".to_string())?;
        for seg in &segs {
            let _ = tokio::fs::remove_file(seg).await;
        }
        if !o.status.success() {
            return Err(format!("clips[{i}]: gagal menyambung video mundur."));
        }
        let info = probe(&joined).await?;
        let key = format!("__rev{i}");
        let got = info.duration.unwrap_or(span);
        res.insert(key.clone(), Resolved { file: Some(joined), info });
        let clip = &mut spec.clips[i];
        clip.source = key;
        clip.trim_start = 0.0;
        clip.trim_end = Some(got.min(span));
    }
    Ok(())
}

/// Font untuk subtitle ASS di subfolder sendiri: libass mencoba memuat SEMUA file di `fontsdir` sebagai font.
pub(crate) async fn copy_ass_fonts(dir: &Path) -> Result<(), String> {
    let fonts = dir.join("fonts");
    tokio::fs::create_dir_all(&fonts).await.map_err(|_| "gagal menyiapkan font.".to_string())?;
    tokio::fs::copy(font_dir().join("Montserrat-800.ttf"), fonts.join("Montserrat-800.ttf")).await.map_err(|_| "font tidak ditemukan di server.".to_string())?;
    Ok(())
}

/// Huruf pilihan subtitle dari editor.
async fn copy_caption_font(spec: &EditSpec, dir: &Path) -> Result<(), String> {
    let Some((_, file)) = spec.captions.as_ref().and_then(|c| FONTS.iter().find(|(id, _)| *id == c.font)) else { return Ok(()) };
    tokio::fs::copy(font_dir().join(file), dir.join("fonts").join(file)).await.map_err(|_| "font tidak ditemukan di server.".to_string())?;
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
    pub job_id: i64,
    pub video_id: String,
    pub credits_left: i64,
}

/// Validasi, cek batas harian, catat job (gratis), lalu render di latar belakang.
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
    // Pakai index gen_jobs_user_idx (user_id, created_at).
    let today: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM gen_jobs WHERE user_id = $1 AND purpose = 'edit' AND created_at > now() - interval '24 hours'",
    )
    .bind(user.id)
    .fetch_one(&state.db)
    .await?;
    if today >= EDIT_DAILY_LIMIT {
        return Err(AppError::too_many(format!(
            "Batas {EDIT_DAILY_LIMIT} ekspor per 24 jam sudah tercapai. Coba lagi besok."
        )));
    }
    let title = spec.title.clone().unwrap_or_else(|| "Edit video".into());
    let title: String = title.chars().take(200).collect();
    let params = json!({
        "mode": "edit", "aspect": spec.aspect_ratio, "resolution": spec.resolution,
        "clips": spec.clips.len(), "texts": spec.texts.len() + spec.subtitles.as_ref().map(|s| s.items.len()).unwrap_or(0) + spec.captions.as_ref().map(|c| c.items.len()).unwrap_or(0),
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
    Ok(Started { job_id, video_id: format!("edit-{upstream}"), credits_left: balance.video })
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
    let mut spec = spec.clone();
    prepare_reversed(&mut spec, &mut res, dir).await?;
    let plan = build_plan(&spec, &res)?;
    for (file, text) in &plan.text_files {
        tokio::fs::write(dir.join(file), text).await.map_err(|_| "gagal menyiapkan teks.".to_string())?;
    }
    let fonts = font_dir();
    for (src, dst) in [("Montserrat-800.ttf", "fb.ttf"), ("Montserrat-500.ttf", "fr.ttf")] {
        tokio::fs::copy(fonts.join(src), dir.join(dst)).await.map_err(|_| "font tidak ditemukan di server.".to_string())?;
    }
    for f in &plan.font_files {
        tokio::fs::copy(fonts.join(f), dir.join(f)).await.map_err(|_| "font tidak ditemukan di server.".to_string())?;
    }
    copy_ass_fonts(dir).await?;
    copy_caption_font(&spec, dir).await?;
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
            return Err("Render terlalu lama (lebih dari 15 menit). Silakan coba lagi.".into());
        }
    };
    let _ = progress_task.await;
    let err_text = err_task.await.unwrap_or_default();
    if !status.success() {
        let tail: String = err_text.lines().rev().take(12).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join(" | ");
        tracing::warn!(job = job_id, stderr = %tail, "ffmpeg gagal");
        return Err("Render gagal. Periksa timeline (durasi, waktu teks, sumber) lalu coba lagi.".into());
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
        "done" => json!({ "state": "done", "id": job_id, "width": p["width"], "height": p["height"], "durationS": p["durationS"] }),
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
        if let Err(err) = generate::fail_and_refund(state, id, user_id, "Server dimulai ulang saat render. Silakan ulangi.").await {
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
        // Timeline kedua: fitur editor dashboard (transform & keyframe, animasi, latar blur, beku, mundur, filter warna,
        // efek, stiker, font, efek suara, pengubah suara).
        let spec2: EditSpec = serde_json::from_value(json!({
            "aspect_ratio": "9:16", "resolution": 720, "canvas": "blur",
            "captions": { "mode": "highlight", "font": "bangers", "size": 7, "y": 70, "color": "#FFFFFF", "highlight": "#00E5FF", "box": null, "items": [
                { "text": "CEK SEKARANG", "start": 0.2, "end": 1.4, "words": [{ "text": "CEK", "start": 0.2, "end": 0.6 }, { "text": "SEKARANG", "start": 0.6, "end": 1.4 }] }
            ] },
            "clips": [
                { "source": "https://t/v", "trim_start": 0, "trim_end": 2, "fit": "contain", "crop": { "left": 5, "right": 5 },
                  "filters": { "hue": 20, "temperature": 0.5, "sepia": 0.3, "sharpen": 0.5, "vignette": 0.6, "contrast": 1.1 },
                  "transform_keyframes": [{ "time": 0, "scale": 0.8, "rotate": -8 }, { "time": 1.8, "scale": 1.2, "x": 10, "rotate": 8 }],
                  "anim_in": { "type": "zoom_in", "duration": 0.5 }, "denoise": true, "voice": "chipmunk" },
                { "source": "https://t/v", "trim_start": 1, "trim_end": 3, "reverse": true, "transform": { "scale": 0.7, "x": -10, "y": 5, "rotate": 12 },
                  "anim_out": { "type": "slide_left", "duration": 0.4 }, "voice": "echo", "transition": { "type": "fade", "duration": 0.3 } },
                { "source": "https://t/v", "trim_start": 2.5, "duration": 1.2, "freeze": true, "anim_in": { "type": "spin", "duration": 0.6 } },
                { "source": "https://t/i", "duration": 1.5, "anim_in": { "type": "fade", "duration": 0.4 }, "anim_out": { "type": "zoom_out", "duration": 0.4 } }
            ],
            "texts": [
                { "text": "Font Poppins pop", "start": 0, "end": 2.5, "x": 50, "y": 25, "size": 8, "font": "poppins", "animation": "pop", "animation_out": "slide_down", "outline_width": 1.6 },
                { "text": "Bangers geser", "start": 1, "end": 4, "x": 40, "y": 60, "size": 9, "font": "bangers", "animation": "slide_left", "outline": false, "shadow": true },
                { "text": "Lobster", "start": 3, "end": 6, "x": 50, "y": 80, "size": 7, "font": "lobster", "animation": "slide_right", "animation_out": "pop", "background": "#E60000", "outline": false }
            ],
            "layers": [
                { "source": "sticker:sale", "x": 75, "y": 20, "width": 30, "start": 0.3, "end": 3, "rotate": 15, "fade_in": 0.3, "fade_out": 0.3 }
            ],
            "effects": [
                { "type": "shake", "start": 0.2, "end": 0.8 }, { "type": "zoom_pulse", "start": 0.9, "end": 1.4 }, { "type": "flash", "start": 1.5, "end": 1.9 },
                { "type": "glitch", "start": 2, "end": 2.4 }, { "type": "invert", "start": 2.5, "end": 2.7 }, { "type": "letterbox", "start": 2.8, "end": 3.5 },
                { "type": "grain", "start": 3.6, "end": 4 }, { "type": "vignette", "start": 4, "end": 4.4 }, { "type": "sepia", "start": 4.5, "end": 4.8 },
                { "type": "bw", "start": 4.8, "end": 5 }, { "type": "blur", "start": 5, "end": 5.2 }, { "type": "warm", "start": 5.2, "end": 5.5 }
            ],
            "audio": [{ "source": "sfx:ding", "start": 0.5 }, { "source": "https://t/a", "start": 2, "denoise": true, "voice": "radio" }, { "source": "https://t/a", "start": 3, "voice": "deep" }]
        }))
        .map_err(|e| e.to_string())?;
        // Untuk pengukuran: timeline lain dari file JSON (sumber tetap https://t/v, https://t/i, https://t/a).
        let specs: Vec<EditSpec> = match std::env::var("EDIT_SELFTEST_SPEC").ok().filter(|p| !p.is_empty()) {
            Some(path) => vec![serde_json::from_slice(&std::fs::read(path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?],
            None => vec![spec, spec2],
        };
        let mut report = Vec::new();
        for (no, spec) in specs.into_iter().enumerate() {
            validate(&spec)?;
            let mut spec = spec;
            let mut res = HashMap::new();
            for (src, file) in [("https://t/v", "src0.mp4"), ("https://t/i", "src1.png"), ("https://t/a", "src2.wav"), ("https://t/g", "src3.mp4")] {
                let info = probe(&dir.join(file)).await?;
                res.insert(src.to_string(), Resolved { file: Some(PathBuf::from(file)), info });
            }
            for src in ["sticker:sale", "sfx:ding"] {
                let (kind, id) = parse_asset(src).ok_or("aset")?;
                let path = std::fs::canonicalize(asset_path(kind, id)).map_err(|e| format!("{src}: {e}"))?;
                let info = probe(&path).await?;
                res.insert(src.to_string(), Resolved { file: Some(path), info });
            }
            prepare_reversed(&mut spec, &mut res, &dir).await?;
            let plan = build_plan(&spec, &res)?;
            for (file, text) in &plan.text_files {
                tokio::fs::write(dir.join(file), text).await.map_err(|e| e.to_string())?;
            }
            for (src, dst) in [("Montserrat-800.ttf", "fb.ttf"), ("Montserrat-500.ttf", "fr.ttf")] {
                tokio::fs::copy(font_dir().join(src), dir.join(dst)).await.map_err(|e| format!("font {src}: {e}"))?;
            }
            for f in &plan.font_files {
                tokio::fs::copy(font_dir().join(f), dir.join(f)).await.map_err(|e| format!("font {f}: {e}"))?;
            }
            copy_ass_fonts(&dir).await?;
            let args: Vec<&str> = plan.args.iter().map(String::as_str).filter(|a| *a != "-progress" && *a != "pipe:1").collect();
            let t0 = std::time::Instant::now();
            let bench = ff(&args, &dir).await.map_err(|e| format!("timeline {}: {e}", no + 1))?;
            let wall = t0.elapsed().as_secs_f64();
            let info = probe(&dir.join("out.mp4")).await?;
            let dur = info.duration.unwrap_or(0.0);
            if (dur - plan.total).abs() > 0.3 || info.width != Some(720) || info.height != Some(1280) || !info.has_audio {
                return Err(format!("hasil tidak sesuai: {dur} dtk (harus {}), {:?}x{:?}, audio {}", plan.total, info.width, info.height, info.has_audio));
            }
            if let Some(keep) = std::env::var("EDIT_SELFTEST_KEEP").ok().filter(|p| !p.is_empty()) {
                let keep = if no == 0 { keep } else { keep.replace(".mp4", &format!("-{}.mp4", no + 1)) };
                tokio::fs::copy(dir.join("out.mp4"), keep).await.map_err(|e| e.to_string())?;
            }
            let size = tokio::fs::metadata(dir.join("out.mp4")).await.map(|m| m.len()).unwrap_or(0);
            report.push(format!("render uji {} OK: {:.2} dtk, 720x1280, dengan audio, {} KB | waktu {:.2} dtk | {bench}", no + 1, dur, size / 1024, wall));
        }
        Ok(report.join("\n"))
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
    fn captions_ass() {
        let items = json!([{ "text": "Cek {ini} ya", "start": 1.0, "end": 2.0, "words": [
            { "text": "Cek", "start": 1.1, "end": 1.4 }, { "text": "{ini}", "start": 1.4, "end": 1.7 }, { "text": "ya", "start": 1.7, "end": 1.9 }] }]);
        let doc = |mode: &str, box_color: Value| {
            let c: Captions = serde_json::from_value(json!({ "items": items, "mode": mode, "font": "poppins", "size": 5, "y": 70,
                "color": "#FFFFFF", "highlight": "#FFE600", "box": box_color })).unwrap();
            ass_captions(&c, 720, 1280, 10.0)
        };
        let lines = |d: &str| d.lines().filter(|l| l.starts_with("Dialogue")).map(String::from).collect::<Vec<_>>();
        // Satu baris per kata, dari awal sampai akhir potongan tanpa celah; kurung kurawal tidak jadi perintah ASS.
        let hl = lines(&doc("highlight", Value::Null));
        assert_eq!(hl.len(), 3);
        assert!(hl[0].contains("0:00:01.00,0:00:01.40") && hl[2].contains("0:00:01.70,0:00:02.00"), "{hl:?}");
        assert!(!hl[0].contains("{ini}"));
        assert_eq!(hl[1].matches("\\1c&H0000E6FF&").count(), 1, "{hl:?}");
        assert_eq!(lines(&doc("karaoke", Value::Null))[1].matches("\\1c&H0000E6FF&").count(), 2);
        assert_eq!(lines(&doc("word", Value::Null)).len(), 3);
        let boxed = doc("plain", json!("#111111"));
        assert_eq!(lines(&boxed).len(), 1);
        assert!(boxed.contains(",100,100,0,0,3,"), "{boxed}");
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
        assert!(validate(&spec(json!({ "clips": [{ "source": "upload-0123456789abcdef" }] }))).is_ok());
        assert!(validate(&spec(json!({ "clips": [{ "source": "upload-../../etc/passwd" }] }))).is_err());
        assert!(validate(&spec(json!({ "clips": [{ "source": "upload-0123456789ABCDEF" }] }))).is_err());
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
