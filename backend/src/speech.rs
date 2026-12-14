//! Mendengarkan ucapan di video (dipakai link_render): whisper.cpp yang ikut di dalam image, jalan di CPU server ini,
//! tanpa layanan luar. Hasil mentahnya diubah menjadi kata + waktu di shared/link/transcript.ts.
//! Gagal atau belum terpasang = `transcript` None; videonya tetap jadi, hanya tanpa cek ucapan dan subtitle.
use serde_json::Value;
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

const RATE: usize = 16_000;
/// ±10 detik untuk video 15 detik di 2 thread; batasnya longgar karena CPU server dipakai bersama.
const TIMEOUT: Duration = Duration::from_secs(4 * 60);
/// -35 dB: di bawah ini dianggap diam (sama dengan silencedetect di Office AI).
const SILENCE: i32 = 583;
/// Hening untuk mencari ujung kalimat: 22 dB di bawah suara orangnya, minimal 0,16 detik. Dibandingkan dengan suaranya
/// sendiri karena tiap video berbeda kerasnya; bunyi mati di tengah kata ("k", "t") lebih pendek dari itu.
const FRAME: usize = RATE / 50;
const QUIET_DB: f64 = 22.0;
const MIN_QUIET_FRAMES: usize = 8;

pub struct Heard {
    pub transcript: Option<Value>,
    /// Detik mulainya diam di ujung video; None = berakhir dengan suara.
    pub silence_start: Option<f64>,
    /// Bagian hening [mulai, selesai] di sepanjang video, detik.
    pub quiet: Vec<[f64; 2]>,
    /// Sebab `transcript` kosong (untuk log dan selftest).
    pub error: Option<String>,
}

fn setting(key: &str, default: &str) -> String {
    std::env::var(key).ok().filter(|s| !s.is_empty()).unwrap_or_else(|| default.into())
}

pub async fn listen(video: &Path, dir: &Path) -> Heard {
    let wav = dir.join("suara.wav");
    let (silence_start, quiet) = match extract(video, &wav).await {
        Ok(found) => found,
        Err(error) => {
            tracing::warn!(%error, "suara video tidak bisa dibaca");
            return Heard { transcript: None, silence_start: None, quiet: vec![], error: Some(error) };
        }
    };
    match transcribe(&wav, dir).await {
        Ok(v) => Heard { transcript: Some(v), silence_start, quiet, error: None },
        Err(error) => {
            tracing::error!(%error, "pengenal suara gagal, ucapan tidak dicek");
            Heard { transcript: None, silence_start, quiet, error: Some(error) }
        }
    }
}

async fn extract(video: &Path, wav: &Path) -> Result<(Option<f64>, Vec<[f64; 2]>), String> {
    let run = crate::edit::ffmpeg_cmd()
        .args(["-hide_banner", "-loglevel", "error", "-y", "-i"])
        .arg(video)
        .args(["-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "-f", "wav"])
        .arg(wav)
        .stdin(Stdio::null())
        .kill_on_drop(true)
        .output();
    let out = tokio::time::timeout(Duration::from_secs(60), run).await.map_err(|_| "ffmpeg terlalu lama".to_string())?.map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).chars().take(300).collect());
    }
    let bytes = tokio::fs::read(wav).await.map_err(|e| e.to_string())?;
    let data = bytes.windows(4).position(|w| w == b"data").ok_or("berkas suara tidak dikenal")? + 8;
    let pcm = bytes.get(data..).unwrap_or_default();
    Ok((trailing_silence(pcm), quiet_spans(pcm)))
}

fn trailing_silence(pcm: &[u8]) -> Option<f64> {
    let loud = pcm.chunks_exact(2).rposition(|s| i32::from(i16::from_le_bytes([s[0], s[1]])).abs() > SILENCE).map_or(0, |i| i + 1);
    let quiet = pcm.len() / 2 - loud;
    (quiet > RATE * 3 / 10).then(|| loud as f64 / RATE as f64)
}

fn quiet_spans(pcm: &[u8]) -> Vec<[f64; 2]> {
    let level: Vec<f64> = pcm
        .chunks_exact(FRAME * 2)
        .map(|f| {
            let power = f.chunks_exact(2).map(|s| (f64::from(i16::from_le_bytes([s[0], s[1]])) / 32768.0).powi(2)).sum::<f64>() / FRAME as f64;
            10.0 * (power + 1e-10).log10()
        })
        .collect();
    let mut sorted = level.clone();
    sorted.sort_by(f64::total_cmp);
    let Some(voice) = sorted.get(sorted.len() * 9 / 10) else { return vec![] };
    let limit = voice - QUIET_DB;
    let secs = |frame: usize| (frame * FRAME) as f64 / RATE as f64;
    let mut spans = vec![];
    let mut from = None;
    for (i, quiet) in level.iter().map(|l| *l < limit).chain([false]).enumerate() {
        match (quiet, from) {
            (true, None) => from = Some(i),
            (false, Some(start)) => {
                if i - start >= MIN_QUIET_FRAMES {
                    spans.push([secs(start), secs(i)]);
                }
                from = None;
            }
            _ => {}
        }
    }
    spans
}

async fn transcribe(wav: &Path, dir: &Path) -> Result<Value, String> {
    let out = dir.join("ucapan");
    let run = tokio::process::Command::new("nice")
        .args(["-n", "10"])
        .arg(setting("WHISPER_BIN", "whisper-cli"))
        .arg("-m")
        .arg(setting("WHISPER_MODEL", "/opt/whisper/model.bin"))
        // --dtw (waktu per kata) hanya jalan tanpa flash attention (-nfa).
        .args(["-l", "id", "-t", "2", "-bs", "5", "--dtw", "small", "-nfa", "-np", "-ojf", "-of"])
        .arg(&out)
        .arg("-f")
        .arg(wav)
        .stdin(Stdio::null())
        .kill_on_drop(true)
        .output();
    let done = tokio::time::timeout(TIMEOUT, run).await.map_err(|_| "terlalu lama".to_string())?.map_err(|e| e.to_string())?;
    if !done.status.success() {
        let err: String = String::from_utf8_lossy(&done.stderr).chars().take(400).collect();
        return Err(format!("{}: {err}", done.status));
    }
    // Potongan huruf non-latin bisa terbelah di antara token, jadi teksnya belum tentu UTF-8 yang sah.
    let raw = tokio::fs::read(dir.join("ucapan.json")).await.map_err(|e| e.to_string())?;
    serde_json::from_str(&String::from_utf8_lossy(&raw)).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diam_di_ujung() {
        let tone = |secs: f64, v: i16| v.to_le_bytes().repeat((secs * RATE as f64) as usize);
        assert_eq!(trailing_silence(&[tone(2.0, 9000), tone(1.0, 100)].concat()), Some(2.0));
        assert_eq!(trailing_silence(&[tone(2.0, 9000), tone(0.2, 0)].concat()), None);
        assert_eq!(trailing_silence(&[]), None);
    }

    #[test]
    fn bagian_hening() {
        let tone = |secs: f64, v: i16| v.to_le_bytes().repeat((secs * RATE as f64).round() as usize);
        // Jeda 0,1 detik (bunyi mati di tengah kata) bukan hening; suara latar pelan tetap dihitung hening.
        let pcm = [tone(1.0, 9000), tone(0.1, 100), tone(1.0, 9000), tone(0.3, 200), tone(1.6, 9000), tone(1.0, 300)].concat();
        assert_eq!(quiet_spans(&pcm), vec![[2.1, 2.4], [4.0, 5.0]]);
        assert_eq!(quiet_spans(&tone(2.0, 9000)), Vec::<[f64; 2]>::new());
        assert_eq!(quiet_spans(&[]), Vec::<[f64; 2]>::new());
    }
}
