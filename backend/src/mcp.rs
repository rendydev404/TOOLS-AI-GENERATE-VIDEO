//! Server MCP (Model Context Protocol) di /mcp: AI agent seperti ChatGPT dan Claude bisa membuat video jualan
//! atas nama pengguna. Transport "Streamable HTTP" tanpa sesi: setiap POST berisi satu pesan JSON-RPC dan dijawab
//! JSON biasa (tanpa SSE), jadi ringan dan aman saat server di-restart/di-deploy.
//! Login lewat OAuth 2.1 (lihat oauth.rs); pengguna cukup menempel alamat {APP_URL}/mcp di aplikasi AI-nya.
use crate::auth::User;
use crate::credits::{self, SCENE_CREDITS};
use crate::edit;
use crate::error::AppError;
use crate::generate;
use crate::nexabot::{self, Engine};
use crate::oauth;
use crate::state::AppState;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{Html, IntoResponse, Response};
use axum::Json;
use base64::Engine as _;
use serde_json::{json, Value};
use std::net::IpAddr;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

const PROTOCOL_VERSIONS: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_WAIT_SECS: u64 = 45;
const MAX_REFS: usize = 5;
pub(crate) const REF_MAX_BYTES: usize = 4 * 1024 * 1024;

const INSTRUCTIONS: &str = "Video Jualan makes short AI videos for the Indonesian market and charges the user's Video Jualan credits: 1 credit per video, refunded automatically if generation fails.

Two kinds of video:
- Affiliate: UGC-style promo videos that sell a product, service or app.
- Free (\"Video Bebas\"): anything that is not an ad, such as drama, horror, comedy, children's stories, education, motivation or \
cinematic scenes. Never add a product, promo or call to buy to these.
If the request doesn't make the kind clear, ask.

Workflow:
1. If unsure the user has credits, call cek_saldo.
2. Write the video prompt yourself, following the guide in the buat_video description. Before spending credits, show the user \
a short plan (what happens in the shot, the spoken line, aspect ratio, duration) and get a yes.
3. Call buat_video. It returns a video_id right away; generation takes about 1-3 minutes.
4. Call cek_video with wait_seconds=45, repeating until state is done or failed. Each call already waits on the server, so \
don't call it in a tight loop.
5. Give the user the watch/download link (valid 72 hours, ask them to download it).
Duration rules (tell the user when they matter):
- One video is ONE clip of 3-15 seconds. The length comes only from duration_seconds, never from the prompt text, so always set \
it to what the user asked for (asked for 15 seconds = duration_seconds 15). It costs 1 credit whatever the length.
- Longer than 15 seconds is not possible in one clip: split it into scenes, one video each, then join them with edit_video.
- A clip is one continuous shot. Several places or cuts, or more spoken words than fit (about 2.5 words per second: 8 s = 18 \
words, 15 s = 35 words), also need to be split into scenes.
For a multi-scene ad or story, make one video per scene (each costs 1 credit), repeat the exact same description of every \
character and place in each prompt so they stay consistent, then join the scenes with edit_video. Reply in the user's language (usually Indonesian).

Editing (like a video editor, done on the server; there is no editing screen for the user, you are the editor):
- edit_video renders a timeline: join and trim clips, transitions, speed, colour filters, zoom, image and solid-colour clips, \
text and TikTok-style subtitles, music or voice-over from links, logo/watermark, resize to 9:16/16:9/1:1/4:5, fade in/out. \
Costs 1 credit per render (refunded if it fails). Sources are video_ids from buat_video, daftar_video or earlier edits \
(edit-...), or public https links.
- Before editing, use info_video to get exact durations, so trims and text times fit.
- After cek_video says done, call lihat_frame on the result at a few times to check text placement and the look; if \
something is off, fix the timeline and render again.
- Typical ad: generated scenes joined with short transitions, a punch-in keyframe zoom on the hook, a hook text in the first \
2 s, karaoke or word subtitles of the spoken lines, a price/CTA end card (color clip + texts), the shop logo, and background \
music at volume 0.2-0.4 with duck=true so it dips under speech. Use layers for picture-in-picture, reaction videos, \
split-screen comparisons (before/after) and green-screen cut-outs.";

const BUAT_VIDEO_DESC: &str = "Start generating ONE short AI video (one continuous shot, 3-15 s) from a text prompt, for \
selling a product or for any free story, optionally with reference photos of the product, a person and/or a place. Costs 1 Video Jualan credit (refunded automatically if it fails). Returns \
video_id immediately; then call cek_video.

How to write the prompt (English, max 1000 characters; the model weighs the beginning most, so essentials first):
1. Format & style, e.g. 'Casual unedited vertical 9:16 smartphone UGC video, one continuous 8-second shot.'
2. Subject. Affiliate: who + product, e.g. 'A friendly Indonesian woman in her 20s holds a jar of spicy cassava chips, label facing the camera.' \
With reference photos, refer to them by order: 'The person from image 1 (same face and outfit) holds the product from image 2 exactly as shown.'
Free video: the characters (age, hair, clothes with colors) and the place; no product.
3. Action: one simple continuous action (taste, show, apply, unbox...).
4. Speech: 'She looks into the lens and speaks casual Indonesian with accurate lip sync, starting right away and finishing before the end: \"<line in Indonesian>\"'. \
Keep the line to about 2.5 words per second of video (8 s = about 18 words). In drama, horror or comedy the characters act and talk to each other instead: 'The mother says in natural \
Indonesian, never looking at the camera, accurate lip sync: \"...\"'. Or: 'No speech; natural ambient sound only.'
5. Setting and light in a few words, then: 'No subtitles, captions or on-screen text. Avoid warped hands.' For products add: 'the product \
label stays exactly as printed.' For realistic videos add: 'Avoid CGI look.'";

fn tools() -> Value {
    json!([
        {
            "name": "cek_saldo",
            "title": "Cek saldo kredit",
            "description": "Show the user's Video Jualan account: remaining credits, whether video generation is unlocked, cost per video, \
how many videos are still processing, and where to buy more credits.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false },
            "annotations": { "title": "Cek saldo kredit", "readOnlyHint": true, "openWorldHint": false }
        },
        {
            "name": "buat_video",
            "title": "Buat video",
            "description": BUAT_VIDEO_DESC,
            "inputSchema": {
                "type": "object",
                "properties": {
                    "prompt": { "type": "string", "minLength": 10, "maxLength": 1000,
                        "description": "Video prompt in English written with the guide above. Max 1000 characters." },
                    "title": { "type": "string", "maxLength": 120,
                        "description": "Short title in the user's language, shown in their video history, e.g. 'Keripik singkong - adegan 1'." },
                    "aspect_ratio": { "type": "string", "enum": ["9:16", "16:9"], "default": "9:16",
                        "description": "9:16 vertical (TikTok, Reels, Shorts) or 16:9 horizontal." },
                    "duration_seconds": { "type": "integer", "minimum": 3, "maximum": 15,
                        "description": "Length of the clip in seconds, 3-15. This alone decides the length; a duration written in the prompt does not. Use exactly what the user asked for, or 8 if they didn't say. For more than 15 seconds make several videos and join them with edit_video." },
                    "reference_images": { "type": "array", "maxItems": MAX_REFS, "items": { "type": "string" },
                        "description": "Optional photos the video must match (product, person). Each item is a direct public image link (https, JPG/PNG/WEBP) or a data:image/...;base64 URI. Refer to them in the prompt as image 1, image 2, ... in this order. omni: up to 5, veo: up to 3." },
                    "resolution": { "type": "integer", "enum": [720, 1080], "default": 720 }
                },
                "required": ["prompt", "duration_seconds"],
                "additionalProperties": false
            },
            "annotations": { "title": "Buat video", "readOnlyHint": false, "destructiveHint": false, "idempotentHint": false, "openWorldHint": true }
        },
        {
            "name": "cek_video",
            "title": "Cek status video",
            "description": "Check a video started with buat_video. Set wait_seconds (up to 45) to wait on the server until it finishes. \
When done, returns a link to watch and download the MP4 (valid 72 hours). If it failed, the credit has already been refunded.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "video_id": { "type": "string", "description": "The video_id returned by buat_video or daftar_video, e.g. omni-1a2b3c4d5e6f." },
                    "wait_seconds": { "type": "integer", "minimum": 0, "maximum": MAX_WAIT_SECS, "default": MAX_WAIT_SECS,
                        "description": "Wait up to this many seconds for the video to finish before answering." }
                },
                "required": ["video_id"],
                "additionalProperties": false
            },
            "annotations": { "title": "Cek status video", "readOnlyHint": true, "openWorldHint": false }
        },
        {
            "name": "daftar_video",
            "title": "Daftar video",
            "description": "List the user's recent videos (newest first) with status, prompt summary and watch link for finished ones \
(links last 72 hours). Includes videos made in the Video Jualan web app.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "limit": { "type": "integer", "minimum": 1, "maximum": 20, "default": 10 },
                    "offset": { "type": "integer", "minimum": 0, "default": 0, "description": "Skip this many videos (pagination)." }
                },
                "additionalProperties": false
            },
            "annotations": { "title": "Daftar video", "readOnlyHint": true, "openWorldHint": false }
        },
        {
            "name": "edit_video",
            "title": "Edit video",
            "description": EDIT_VIDEO_DESC,
            "inputSchema": edit_schema(),
            "annotations": { "title": "Edit video", "readOnlyHint": false, "destructiveHint": false, "idempotentHint": false, "openWorldHint": true }
        },
        {
            "name": "info_video",
            "title": "Info video",
            "description": "Get the exact duration, size and whether there is sound for a video_id (omni-…, veo-…, edit-…) or a public \
https link (video, image or audio). Free. Use it before edit_video to set trims and text times.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "video_id": { "type": "string", "description": "video_id from buat_video / daftar_video / edit_video." },
                    "source": { "type": "string", "description": "Alternatively a public https link to a video, image or audio file." }
                },
                "additionalProperties": false
            },
            "annotations": { "title": "Info video", "readOnlyHint": true, "openWorldHint": true }
        },
        {
            "name": "lihat_frame",
            "title": "Lihat frame",
            "description": "See still frames (JPEG images) of a video at given seconds, like a preview monitor. Free. Use it to check an \
edit result (text placement, logo, colours) or to choose where to cut.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "video_id": { "type": "string", "description": "video_id (omni-…, veo-…, edit-…) or use source for a link." },
                    "source": { "type": "string" },
                    "times": { "type": "array", "items": { "type": "number", "minimum": 0 }, "maxItems": 4, "description": "Seconds to capture, e.g. [0.5, 3, 7]. Default [1]." },
                    "width": { "type": "integer", "minimum": 160, "maximum": 720, "default": 480 }
                },
                "additionalProperties": false
            },
            "annotations": { "title": "Lihat frame", "readOnlyHint": true, "openWorldHint": true }
        }
    ])
}

const EDIT_VIDEO_DESC: &str = "Edit and render a new video from a timeline (server-side video editor, like CapCut/Premiere). \
Costs 1 Video Jualan credit per render (refunded if it fails). Returns video_id edit-… right away; rendering takes about \
20 s to 3 min, then call cek_video. Max 120 s output.

Timeline model: clips play one after another. Each clip's `transition` blends it in from the previous clip (that overlap \
shortens the total). All times in `texts`, `subtitles`, `overlays` and `audio` are seconds on the OUTPUT timeline. \
Tracks: `clips` (main sequence), `layers` (video/images on top: PiP, split screen, green screen), `overlays` (logos), \
`texts`/`subtitles`, `audio` (music/voice-over, optional auto-ducking). Sources: video_id (omni-…, veo-…, edit-…), a public https link (mp4/mov/webm video, jpg/png/webp image, mp3/m4a/wav audio), \
or for clips \"color:#RRGGBB\" (solid card, e.g. an end card with price text). Sizes (`size`, `width`, `margin`, `x`, `y`) are \
percentages of the video width/height. Colours are #RRGGBB.";

fn edit_schema() -> Value {
    let color = json!({ "type": "string", "pattern": "^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$" });
    let secs = json!({ "type": "number", "minimum": 0 });
    json!({
        "type": "object",
        "properties": {
            "title": { "type": "string", "description": "Short name for this edit (shown in daftar_video)." },
            "aspect_ratio": { "type": "string", "enum": ["9:16", "16:9", "1:1", "4:5"], "default": "9:16" },
            "resolution": { "type": "integer", "enum": [720, 1080], "default": 720, "description": "Short side in pixels." },
            "background_color": { "allOf": [color], "default": "#000000", "description": "Used for fit=contain bars." },
            "clips": {
                "type": "array", "minItems": 1, "maxItems": 30,
                "items": {
                    "type": "object",
                    "properties": {
                        "source": { "type": "string", "description": "video_id, https link (video/image), or \"color:#RRGGBB\"." },
                        "trim_start": { "type": "number", "minimum": 0, "default": 0, "description": "Video: start point in the source (s)." },
                        "trim_end": { "type": "number", "description": "Video: end point in the source (s). Default: source end." },
                        "duration": { "type": "number", "minimum": 0.3, "maximum": 60, "description": "Image/colour clips only (s). Default 3." },
                        "speed": { "type": "number", "minimum": 0.25, "maximum": 4, "default": 1 },
                        "volume": { "type": "number", "minimum": 0, "maximum": 3, "default": 1, "description": "Clip's own sound. 0 = mute." },
                        "fit": { "type": "string", "enum": ["cover", "contain"], "default": "cover", "description": "cover crops to fill; contain adds bars." },
                        "zoom": { "type": "string", "enum": ["none", "in", "out"], "default": "none", "description": "Slow Ken Burns zoom." },
                        "flip": { "type": "string", "enum": ["none", "horizontal", "vertical"], "default": "none" },
                        "transition": {
                            "type": "object",
                            "description": "Blend from the previous clip into this one (not allowed on the first clip).",
                            "properties": {
                                "type": { "type": "string", "enum": edit::TRANSITIONS },
                                "duration": { "type": "number", "minimum": 0.1, "maximum": 2, "default": 0.5 }
                            },
                            "required": ["type"], "additionalProperties": false
                        },
                        "keyframes": {
                            "type": "array", "maxItems": 12,
                            "description": "Camera moves inside this clip (overrides zoom): zoom and frame centre interpolated between points. Punch-in example: [{\"time\":0,\"zoom\":1},{\"time\":0.4,\"zoom\":1.5,\"x\":50,\"y\":35}].",
                            "items": {
                                "type": "object",
                                "properties": {
                                    "time": { "type": "number", "minimum": 0, "description": "Seconds from the start of this clip (after speed)." },
                                    "zoom": { "type": "number", "minimum": 1, "maximum": 4, "default": 1 },
                                    "x": { "type": "number", "minimum": 0, "maximum": 100, "default": 50, "description": "Centre x in % of the frame." },
                                    "y": { "type": "number", "minimum": 0, "maximum": 100, "default": 50 }
                                },
                                "required": ["time"], "additionalProperties": false
                            }
                        },
                        "filters": {
                            "type": "object",
                            "properties": {
                                "brightness": { "type": "number", "minimum": -1, "maximum": 1, "default": 0 },
                                "contrast": { "type": "number", "minimum": 0, "maximum": 3, "default": 1 },
                                "saturation": { "type": "number", "minimum": 0, "maximum": 3, "default": 1 },
                                "grayscale": { "type": "boolean", "default": false },
                                "blur": { "type": "number", "minimum": 0, "maximum": 20, "default": 0 }
                            },
                            "additionalProperties": false
                        }
                    },
                    "required": ["source"], "additionalProperties": false
                }
            },
            "texts": {
                "type": "array", "maxItems": 80,
                "description": "Text on screen: hooks, prices, CTAs, labels. Long text wraps automatically.",
                "items": {
                    "type": "object",
                    "properties": {
                        "text": { "type": "string", "maxLength": 300 },
                        "start": secs, "end": secs,
                        "position": { "type": "string", "enum": ["top", "center", "bottom"], "default": "center" },
                        "x": { "type": "number", "minimum": 0, "maximum": 100, "description": "Optional centre x in % (overrides position)." },
                        "y": { "type": "number", "minimum": 0, "maximum": 100, "description": "Optional centre y in % (overrides position)." },
                        "size": { "type": "number", "minimum": 2, "maximum": 20, "default": 6, "description": "Font size in % of video width (6 ≈ normal, 9 ≈ big hook)." },
                        "color": { "allOf": [color], "default": "#FFFFFF" },
                        "background": { "allOf": [color], "description": "Box colour behind the text, e.g. #E60000. Omit for no box." },
                        "background_opacity": { "type": "number", "minimum": 0, "maximum": 1, "default": 0.6 },
                        "outline": { "type": "boolean", "default": true },
                        "outline_color": { "allOf": [color], "default": "#000000" },
                        "bold": { "type": "boolean", "default": true },
                        "animation": { "type": "string", "enum": ["none", "fade", "slide_up", "pop"], "default": "fade" }
                    },
                    "required": ["text", "start", "end"], "additionalProperties": false
                }
            },
            "subtitles": {
                "type": "object",
                "description": "Captions of the spoken lines, one item per short phrase (2-6 words reads best).",
                "properties": {
                    "items": { "type": "array", "items": { "type": "object", "properties": {
                        "text": { "type": "string" }, "start": secs, "end": secs,
                        "words": { "type": "array", "maxItems": 40, "description": "Optional exact timing per word (karaoke/word styles). Without it, the item time is split across words by length.",
                            "items": { "type": "object", "properties": { "text": { "type": "string" }, "start": secs, "end": secs }, "required": ["text", "start", "end"], "additionalProperties": false } }
                    }, "required": ["text", "start", "end"], "additionalProperties": false } },
                    "style": { "type": "string", "enum": ["tiktok", "box", "clean", "karaoke", "word"], "default": "tiktok",
                        "description": "tiktok = bold white, black outline; box = white on dark box; clean = plain with shadow; karaoke = the whole phrase, each word lights up in highlight_color as it is spoken; word = one word at a time with a pop (fast-paced TikTok captions)." },
                    "highlight_color": { "allOf": [color], "default": "#FFD400", "description": "Karaoke highlight colour." },
                    "position": { "type": "string", "enum": ["top", "center", "bottom"], "default": "bottom" },
                    "size": { "type": "number", "minimum": 2, "maximum": 20, "default": 6.5 },
                    "color": { "allOf": [color] }
                },
                "required": ["items"], "additionalProperties": false
            },
            "overlays": {
                "type": "array", "maxItems": 10,
                "description": "Images on top of the video: logo, watermark, sticker, product cut-out (PNG with transparency works).",
                "items": {
                    "type": "object",
                    "properties": {
                        "source": { "type": "string", "description": "https link to an image." },
                        "start": { "type": "number", "minimum": 0, "default": 0 },
                        "end": { "type": "number", "description": "Default: video end." },
                        "position": { "type": "string", "enum": ["top_left", "top_right", "bottom_left", "bottom_right", "top", "bottom", "center"], "default": "top_right" },
                        "width": { "type": "number", "minimum": 2, "maximum": 100, "default": 18, "description": "% of video width." },
                        "opacity": { "type": "number", "minimum": 0, "maximum": 1, "default": 1 },
                        "margin": { "type": "number", "minimum": 0, "maximum": 30, "default": 4, "description": "% of video width from the edge." }
                    },
                    "required": ["source"], "additionalProperties": false
                }
            },
            "layers": {
                "type": "array", "maxItems": 6,
                "description": "Video or images ON TOP of the main video (second track): picture-in-picture, reaction cam, split screen (two videos side by side or stacked), green-screen cut-outs. Their sound is mixed in.",
                "items": {
                    "type": "object",
                    "properties": {
                        "source": { "type": "string", "description": "video_id or https link (video or image)." },
                        "start": { "type": "number", "minimum": 0, "default": 0, "description": "When it appears on the output timeline (s)." },
                        "end": { "type": "number", "description": "When it disappears. Default: when the source ends (video) / video end (image)." },
                        "trim_start": { "type": "number", "minimum": 0, "default": 0 },
                        "trim_end": { "type": "number" },
                        "duration": { "type": "number", "description": "Images only (s)." },
                        "position": { "type": "string", "enum": edit::LAYER_POSITIONS, "default": "bottom_right",
                            "description": "Corners/top/bottom/center = picture-in-picture sized by width; full = covers the frame; left_half/right_half/top_half/bottom_half = split screen (the main video still shows in the other half only if you add a second layer or it is wide enough — usually add two layers, one per half)." },
                        "x": { "type": "number", "minimum": 0, "maximum": 100, "description": "Custom centre x % (with y; overrides position for PiP)." },
                        "y": { "type": "number", "minimum": 0, "maximum": 100 },
                        "width": { "type": "number", "minimum": 5, "maximum": 100, "default": 35, "description": "PiP width in % of video width." },
                        "margin": { "type": "number", "minimum": 0, "maximum": 30, "default": 4 },
                        "opacity": { "type": "number", "minimum": 0, "maximum": 1, "default": 1 },
                        "volume": { "type": "number", "minimum": 0, "maximum": 3, "default": 1, "description": "Layer's own sound. 0 = mute." },
                        "flip": { "type": "string", "enum": ["none", "horizontal", "vertical"], "default": "none" },
                        "chroma_key": {
                            "type": "object",
                            "description": "Green screen: make this colour transparent.",
                            "properties": {
                                "color": { "allOf": [color], "default": "#00FF00" },
                                "similarity": { "type": "number", "minimum": 0.01, "maximum": 0.6, "default": 0.15, "description": "Higher removes more shades." },
                                "blend": { "type": "number", "minimum": 0, "maximum": 0.5, "default": 0.08, "description": "Edge softness." }
                            },
                            "additionalProperties": false
                        }
                    },
                    "required": ["source"], "additionalProperties": false
                }
            },
            "audio": {
                "type": "array", "maxItems": 8,
                "description": "Extra audio mixed with the clips' sound: background music, voice-over, sound effects.",
                "items": {
                    "type": "object",
                    "properties": {
                        "source": { "type": "string", "description": "https link to mp3/m4a/wav, or a video_id to use its sound." },
                        "start": { "type": "number", "minimum": 0, "default": 0, "description": "When it starts on the output timeline (s)." },
                        "trim_start": { "type": "number", "minimum": 0, "default": 0 },
                        "trim_end": { "type": "number" },
                        "volume": { "type": "number", "minimum": 0, "maximum": 3, "default": 1, "description": "Background music: 0.15-0.3." },
                        "fade_in": { "type": "number", "minimum": 0, "maximum": 10, "default": 0 },
                        "fade_out": { "type": "number", "minimum": 0, "maximum": 10, "default": 0 },
                        "loop": { "type": "boolean", "default": false, "description": "Repeat until the video ends (trim_end ignored)." },
                        "duck": { "type": "boolean", "default": false, "description": "Auto-duck: this track gets quieter whenever someone speaks (clip sound, layers, voice-over). Use for background music." },
                        "duck_amount": { "type": "string", "enum": ["light", "medium", "strong"], "default": "medium" }
                    },
                    "required": ["source"], "additionalProperties": false
                }
            },
            "fade_in": { "type": "number", "minimum": 0, "maximum": 5, "default": 0, "description": "Fade from black at the start (s)." },
            "fade_out": { "type": "number", "minimum": 0, "maximum": 5, "default": 0, "description": "Fade to black at the end (s)." }
        },
        "required": ["clips"],
        "additionalProperties": false
    })
}

/// Logo Video Jualan untuk daftar konektor di aplikasi AI (MCP 2025-11-25 `serverInfo.icons`). Versi 48 px ditanam
/// sebagai data URI (selalu terbaca walau klien menolak URL), sisanya dari domain yang sama dengan server.
fn server_icons(state: &AppState) -> Value {
    static ICON48: OnceLock<String> = OnceLock::new();
    let data = ICON48.get_or_init(|| {
        format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(include_bytes!("../assets/icon-48.png")))
    });
    let base = &state.cfg.app_url;
    json!([
        { "src": data, "mimeType": "image/png", "sizes": ["48x48"] },
        { "src": format!("{base}/icon-192.png"), "mimeType": "image/png", "sizes": ["192x192"] },
        { "src": format!("{base}/icon-512.png"), "mimeType": "image/png", "sizes": ["512x512"] },
        { "src": format!("{base}/favicon.svg"), "mimeType": "image/svg+xml", "sizes": ["any"] }
    ])
}

// ---------------------------------------------------------------- HTTP

fn unauthorized(state: &AppState, invalid_token: bool) -> Response {
    let mut challenge = format!("Bearer resource_metadata=\"{}\", scope=\"{}\"", oauth::resource_metadata_url(state), oauth::SCOPE);
    if invalid_token {
        challenge.push_str(", error=\"invalid_token\", error_description=\"Token tidak berlaku. Hubungkan ulang.\"");
    }
    let mut res = (StatusCode::UNAUTHORIZED, Json(json!({ "error": "unauthorized", "error_description": "Hubungkan akun Video Jualan dulu." })))
        .into_response();
    if let Ok(v) = HeaderValue::from_str(&challenge) {
        res.headers_mut().insert(header::WWW_AUTHENTICATE, v);
    }
    res
}

fn rpc_error(id: &Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

/// GET /mcp: server ini tidak membuka aliran SSE (semua jawaban langsung di POST). Dibuka di browser → panduan singkat.
pub async fn handle_get(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let accept = headers.get(header::ACCEPT).and_then(|v| v.to_str().ok()).unwrap_or_default();
    if accept.contains("text/html") && !accept.contains("text/event-stream") {
        let body = format!(
            "<div class=\"card\"><h1>Alamat MCP Video Jualan</h1><p class=\"sub\">Alamat ini bukan untuk dibuka di browser. \
             Tempel di ChatGPT, Claude, atau aplikasi AI lain yang mendukung MCP:</p><p class=\"sub\"><b>{}</b></p>\
             <a class=\"btn\" href=\"/fitur-mcp\">Lihat panduan</a></div>",
            oauth::mcp_url(&state)
        );
        return Html(oauth::page("Alamat MCP", &body)).into_response();
    }
    (StatusCode::METHOD_NOT_ALLOWED, [(header::ALLOW, "POST")], "Gunakan POST (MCP Streamable HTTP).").into_response()
}

pub async fn handle_post(State(state): State<AppState>, headers: HeaderMap, body: Bytes) -> Response {
    let user = match oauth::user_from_bearer(&state, &headers).await {
        Ok(Ok(u)) => u,
        Ok(Err(invalid)) => return unauthorized(&state, invalid),
        Err(err) => {
            tracing::error!(error = %err, "cek token MCP gagal");
            return (StatusCode::SERVICE_UNAVAILABLE, Json(rpc_error(&Value::Null, -32603, "Server sibuk, coba lagi."))).into_response();
        }
    };
    if !state.limiter.check(&format!("mcp:{}", user.id), 240, Duration::from_secs(60)) {
        return (StatusCode::TOO_MANY_REQUESTS, Json(rpc_error(&Value::Null, -32000, "Terlalu banyak permintaan. Tunggu sebentar."))).into_response();
    }
    let Ok(msg) = serde_json::from_slice::<Value>(&body) else {
        return (StatusCode::BAD_REQUEST, Json(rpc_error(&Value::Null, -32700, "Parse error"))).into_response();
    };
    // Batch (versi protokol lama) tetap dilayani satu per satu.
    if let Value::Array(items) = msg {
        let mut out = Vec::new();
        for item in &items {
            if let Some(res) = handle_message(&state, &user, item).await {
                out.push(res);
            }
        }
        return if out.is_empty() { StatusCode::ACCEPTED.into_response() } else { Json(Value::Array(out)).into_response() };
    }
    match handle_message(&state, &user, &msg).await {
        Some(res) => Json(res).into_response(),
        None => StatusCode::ACCEPTED.into_response(),
    }
}

/// None = notifikasi / jawaban dari klien (tidak perlu dibalas).
async fn handle_message(state: &AppState, user: &User, msg: &Value) -> Option<Value> {
    let method = msg.get("method").and_then(|m| m.as_str())?;
    let id = msg.get("id").filter(|v| !v.is_null())?.clone();
    let params = msg.get("params").cloned().unwrap_or(Value::Null);
    let result = match method {
        "initialize" => {
            let wanted = params["protocolVersion"].as_str().unwrap_or_default();
            let version = PROTOCOL_VERSIONS.iter().find(|v| **v == wanted).copied().unwrap_or(PROTOCOL_VERSIONS[0]);
            json!({
                "protocolVersion": version,
                "capabilities": { "tools": { "listChanged": false } },
                "serverInfo": {
                    "name": "video-jualan",
                    "title": "Video Jualan",
                    "version": env!("CARGO_PKG_VERSION"),
                    "description": "Bikin & edit video AI langsung dari chat: video affiliate/jualan atau video bebas (drama, horor, komedi, dongeng, dll).",
                    "websiteUrl": state.cfg.app_url,
                    "icons": server_icons(state),
                },
                "instructions": INSTRUCTIONS,
            })
        }
        "ping" => json!({}),
        "tools/list" => json!({ "tools": tools() }),
        "tools/call" => {
            let name = params["name"].as_str().unwrap_or_default();
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            let started = Instant::now();
            let result = call_tool(state, user, name, &args).await;
            tracing::info!(user = user.id, tool = name, ms = started.elapsed().as_millis() as u64, ok = result.is_ok(), "tool MCP");
            match result {
                Ok(r) => r,
                Err(ToolError::Unknown) => return Some(rpc_error(&id, -32602, &format!("Tool tidak dikenal: {name}"))),
                Err(ToolError::Message(m)) => tool_error(&m),
            }
        }
        "resources/list" => json!({ "resources": [] }),
        "resources/templates/list" => json!({ "resourceTemplates": [] }),
        "prompts/list" => json!({ "prompts": [] }),
        _ => return Some(rpc_error(&id, -32601, &format!("Method tidak didukung: {method}"))),
    };
    Some(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
}

// ---------------------------------------------------------------- Tools

enum ToolError {
    Unknown,
    Message(String),
}

impl From<AppError> for ToolError {
    fn from(err: AppError) -> Self {
        ToolError::Message(err.message)
    }
}

impl From<sqlx::Error> for ToolError {
    fn from(err: sqlx::Error) -> Self {
        tracing::error!(error = %err, "database error (MCP)");
        ToolError::Message("Terjadi kesalahan di server. Coba lagi.".into())
    }
}

type ToolResult = Result<Value, ToolError>;

fn tool_ok(text: String, data: Value) -> Value {
    json!({ "content": [{ "type": "text", "text": text }], "structuredContent": data, "isError": false })
}

fn tool_error(message: &str) -> Value {
    json!({ "content": [{ "type": "text", "text": message }], "isError": true })
}

async fn call_tool(state: &AppState, user: &User, name: &str, args: &Value) -> ToolResult {
    match name {
        "cek_saldo" => cek_saldo(state, user).await,
        "buat_video" => buat_video(state, user, args).await,
        "cek_video" => cek_video(state, user, args).await,
        "daftar_video" => daftar_video(state, user, args).await,
        "edit_video" => edit_video(state, user, args).await,
        "info_video" => info_video(state, user, args).await,
        "lihat_frame" => lihat_frame(state, user, args).await,
        _ => Err(ToolError::Unknown),
    }
}

fn buy_url(state: &AppState) -> String {
    format!("{}/kredit", state.cfg.app_url)
}

/// Pesan error dari alur generate, dilengkapi langkah lanjut untuk kasus kredit/akses.
fn explain(state: &AppState, err: AppError) -> ToolError {
    let hint = match err.code {
        Some("no_access") | Some("no_credits") => format!(" Beli paket kredit di {} lalu coba lagi.", buy_url(state)),
        _ => String::new(),
    };
    ToolError::Message(format!("{}{hint}", err.message))
}

async fn cek_saldo(state: &AppState, user: &User) -> ToolResult {
    let balance = credits::balance(&state.db, user.id).await?;
    let has_access = credits::has_access(&state.db, user).await?;
    let active = generate::active_jobs(state, user.id).await?;
    let enabled = state.cfg.generate_enabled();
    let videos_left = balance.video / i64::from(SCENE_CREDITS);
    let mut text = format!(
        "Akun: {}\nSisa kredit: {} (bisa dipakai untuk apa saja: 1 kredit per video, 1 kredit per edit)",
        user.email, balance.total
    );
    text.push_str(&format!("\nVideo sedang diproses: {}/{}", active, state.cfg.max_active_jobs));
    if let Some(exp) = balance.next_expiry {
        text.push_str(&format!("\n{} kredit berlaku sampai {}", balance.expiring_amount, exp.format("%d-%m-%Y")));
    }
    if !enabled {
        text.push_str("\nFitur generate sedang tidak tersedia.");
    } else if !has_access || videos_left == 0 {
        text.push_str(&format!("\nBeli paket kredit di {}", buy_url(state)));
    }
    Ok(tool_ok(
        text,
        json!({
            "email": user.email,
            "credits": balance.total,
            "videoCredits": balance.video,
            "creditsPerEdit": crate::edit::EDIT_CREDITS,
            "creditsPerVideo": SCENE_CREDITS,
            "canGenerate": enabled && has_access && videos_left > 0,
            "activeVideos": active,
            "maxActiveVideos": state.cfg.max_active_jobs,
            "nextExpiry": balance.next_expiry,
            "buyCreditsUrl": buy_url(state),
        }),
    ))
}

fn video_id(engine: &str, upstream: &str) -> String {
    format!("{engine}-{upstream}")
}

const DEFAULT_DURATION: i64 = 8;
const MAX_DURATION: i64 = 15;

/// Panjang video yang ditulis di dalam prompt ("video 15 detik", "8-second shot", linimasa "11-15 dtk"), bila ada.
/// Kalimat dalam tanda kutip (dialog, mis. "cuma 10 detik langsung bersih") dan waktu sebagian ("2 detik pertama") diabaikan.
fn duration_in_prompt(prompt: &str) -> Option<i64> {
    let mut quoted = false;
    let text: Vec<char> = prompt
        .chars()
        .map(|c| match c {
            '"' => {
                quoted = !quoted;
                ' '
            }
            '“' => {
                quoted = true;
                ' '
            }
            '”' => {
                quoted = false;
                ' '
            }
            _ if quoted => ' ',
            _ => c.to_ascii_lowercase(),
        })
        .collect();
    let number = |mut i: usize| {
        let start = i;
        while i < text.len() && text[i].is_ascii_digit() {
            i += 1;
        }
        (text[start..i].iter().collect::<String>().parse::<i64>().unwrap_or(0), i)
    };
    let skip = |mut i: usize, set: &[char]| {
        while i < text.len() && set.contains(&text[i]) {
            i += 1;
        }
        i
    };
    let mut found: Option<i64> = None;
    let mut i = 0;
    while i < text.len() {
        if !text[i].is_ascii_digit() {
            i += 1;
            continue;
        }
        let start = i;
        let (mut value, mut end) = number(i);
        // Linimasa "11-15 dtk": yang dipakai angka terakhirnya.
        let second = skip(end, &[' ', '-', '–', '—']);
        let range = second > end && text[end..second].iter().any(|c| *c != ' ') && text.get(second).is_some_and(|c| c.is_ascii_digit());
        if range {
            (value, end) = number(second);
        }
        i = end;
        // Bagian desimal ("2.5 detik") atau rasio ("9:16") bukan panjang video.
        if start > 1 && matches!(text[start - 1], '.' | ',' | ':') && text[start - 2].is_ascii_digit() {
            continue;
        }
        let unit_at = skip(end, &[' ', '-']);
        let unit: String = text[unit_at..].iter().take_while(|c| c.is_alphabetic()).collect();
        let is_unit = matches!(unit.as_str(), "detik" | "dtk" | "second" | "seconds" | "sec" | "secs") || (unit == "s" && unit_at == end && value <= MAX_DURATION);
        if !is_unit {
            continue;
        }
        let from = start.saturating_sub(40);
        let to = (unit_at + unit.chars().count() + 40).min(text.len());
        let around: String = text[from..to].iter().collect();
        let about_video = ["video", "klip", "clip", "shot", "durasi", "duration"].iter().any(|k| around.contains(k));
        if range || about_video {
            found = found.max(Some(value));
        }
    }
    found
}

/// Panjang video yang dipakai. Prompt yang menyebut durasi lain ditolak sebelum kredit dipotong, supaya pengguna tidak
/// membayar video yang panjangnya salah (12 Des 2026: prompt "15 detik" tanpa duration_seconds jadi video 8 detik).
fn resolve_duration(arg: &Value, prompt: &str) -> Result<i64, String> {
    let given = match arg {
        Value::Null => None,
        // Sebagian agent mengirim angka sebagai teks ("15").
        v => Some(v.as_f64().or_else(|| v.as_str().and_then(|s| s.trim().parse().ok())).filter(|n| n.fract() == 0.0).ok_or("duration_seconds harus angka bulat 3-15.")? as i64),
    };
    let stated = duration_in_prompt(prompt);
    let split = "Satu video maksimal 15 detik. Untuk yang lebih panjang, buat beberapa video (satu per adegan, masing-masing 1 kredit) lalu gabungkan dengan edit_video.";
    let seconds = match (given, stated) {
        (Some(g), Some(s)) if s > g && s <= MAX_DURATION => {
            return Err(format!(
                "Durasi tidak cocok: duration_seconds={g}, tapi prompt menyebut {s} detik. Panjang video hanya mengikuti duration_seconds. \
                 Kirim ulang dengan duration_seconds={s}, atau ubah prompt supaya sesuai {g} detik. Belum ada kredit yang terpakai."
            ))
        }
        (Some(g), _) => g,
        (None, Some(s)) => s,
        (None, None) => DEFAULT_DURATION,
    };
    if seconds > MAX_DURATION {
        return Err(format!("{split} Belum ada kredit yang terpakai."));
    }
    if seconds < 3 {
        return Err("Durasi video minimal 3 detik. Belum ada kredit yang terpakai.".into());
    }
    Ok(seconds)
}

async fn buat_video(state: &AppState, user: &User, args: &Value) -> ToolResult {
    let prompt = args["prompt"].as_str().unwrap_or_default();
    // Dicek sebelum foto diunduh & kredit dipotong.
    let duration = resolve_duration(&args["duration_seconds"], prompt).map_err(ToolError::Message)?;
    let refs: Vec<&str> = match &args["reference_images"] {
        Value::Null => vec![],
        Value::Array(a) => a.iter().filter_map(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()).collect(),
        Value::String(s) if !s.trim().is_empty() => vec![s.trim()],
        _ => return Err(ToolError::Message("reference_images harus berupa daftar link gambar.".into())),
    };
    if refs.len() > MAX_REFS {
        return Err(ToolError::Message(format!("Maksimal {MAX_REFS} foto acuan.")));
    }
    let mut media = Vec::with_capacity(refs.len());
    for (i, r) in refs.iter().enumerate() {
        let uri = fetch_reference(r).await.map_err(|e| ToolError::Message(format!("Foto acuan ke-{}: {e}", i + 1)))?;
        media.push(Value::String(uri));
    }
    let body = json!({
        "engine": "omni",
        "title": args["title"].as_str(),
        "mode": if media.is_empty() { "t2v" } else { "i2v" },
        "prompt": prompt,
        "aspect": args["aspect_ratio"].as_str().unwrap_or("9:16"),
        "durationS": duration,
        "resolution": args["resolution"].as_i64().unwrap_or(720),
        "media": media,
    });
    let res = generate::start_video(state, user, &body).await.map_err(|e| explain(state, e))?;
    let job = &res["job"];
    let engine = job["engine"].as_str().unwrap_or("omni");
    let id = video_id(engine, job["jobId"].as_str().unwrap_or_default());
    let est = job["estSeconds"].as_i64().filter(|s| *s > 0).unwrap_or(120);
    let left = res["balance"].as_i64().unwrap_or_default();
    Ok(tool_ok(
        format!(
            "Video sedang dibuat ({duration} detik). video_id: {id}\nPerkiraan selesai ±{est} detik. 1 kredit terpakai, sisa {left} kredit.\n\
             Panggil cek_video dengan video_id ini dan wait_seconds=45 sampai selesai."
        ),
        json!({ "videoId": id, "state": "processing", "durationSeconds": duration, "estimatedSeconds": est, "creditCost": SCENE_CREDITS, "creditsLeft": left }),
    ))
}

/// Tautan tonton/unduh tanpa login (token acak, dibuat sekali per video).
async fn share_link(state: &AppState, user_id: i64, engine: &str, upstream: &str) -> Result<Option<String>, sqlx::Error> {
    let token: Option<String> = sqlx::query_scalar(
        "UPDATE gen_jobs SET share_token = COALESCE(share_token, replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')) \
         WHERE user_id = $1 AND engine = $2 AND upstream_id = $3 AND kind = 'video' RETURNING share_token",
    )
    .bind(user_id)
    .bind(engine)
    .bind(upstream)
    .fetch_optional(&state.db)
    .await?;
    Ok(token.map(|t| format!("{}/v/{t}", state.cfg.app_url)))
}

async fn cek_video(state: &AppState, user: &User, args: &Value) -> ToolResult {
    let raw = args["video_id"].as_str().unwrap_or_default();
    let target = edit::parse_ref(raw).ok_or_else(|| ToolError::Message("video_id tidak valid. Contoh: omni-1a2b3c4d5e6f atau edit-0123456789abcdef.".into()))?;
    let wait = args["wait_seconds"].as_u64().unwrap_or(MAX_WAIT_SECS).min(MAX_WAIT_SECS);
    let deadline = Instant::now() + Duration::from_secs(wait);
    let (engine, id) = match target {
        edit::VideoRef::Gen(e, id) => (e.as_str(), id),
        edit::VideoRef::Edit(id) => ("edit", id),
    };
    let status = loop {
        let status = match target {
            edit::VideoRef::Gen(e, id) => generate::job_status_for(state, user.id, e, id).await?,
            edit::VideoRef::Edit(id) => edit::status(state, user.id, id).await?,
        };
        let st = status["state"].as_str().unwrap_or("processing");
        if st == "done" || st == "failed" || Instant::now() + Duration::from_secs(5) > deadline {
            break status;
        }
        tokio::time::sleep(Duration::from_secs(if engine == "edit" { 3 } else { 5 })).await;
    };
    let vid = video_id(engine, id);
    let st = status["state"].as_str().unwrap_or("processing");
    match st {
        "done" => {
            let link = share_link(state, user.id, engine, id).await?;
            let text = match &link {
                Some(l) => format!("Video selesai! Tonton & unduh: {l}\n(Tautan berlaku 72 jam. Sarankan pengguna mengunduhnya.)"),
                None => "Video selesai, tapi tautannya tidak bisa dibuat. Buka aplikasi Video Jualan.".to_string(),
            };
            Ok(tool_ok(text, json!({ "videoId": vid, "state": "done", "url": link, "width": status["width"], "height": status["height"] })))
        }
        "failed" => {
            let err = status["error"].as_str().unwrap_or("Video gagal dibuat.");
            let refund_note = if err.contains("dikembalikan") { "" } else { " Kredit sudah dikembalikan." };
            Ok(tool_ok(
                format!("Video gagal: {err}{refund_note}"),
                json!({ "videoId": vid, "state": "failed", "error": err, "refunded": true, "retryable": status["retryable"] }),
            ))
        }
        _ => {
            let progress = status["progress"].as_str().unwrap_or("AI sedang membuat video…");
            Ok(tool_ok(
                format!("Masih diproses: {progress} Panggil cek_video lagi (wait_seconds=45)."),
                json!({ "videoId": vid, "state": st, "progress": progress }),
            ))
        }
    }
}

#[derive(sqlx::FromRow)]
struct ListRow {
    engine: String,
    upstream_id: String,
    state: String,
    prompt: Option<String>,
    params: Option<Value>,
    error: Option<String>,
    created_at: chrono::DateTime<chrono::Utc>,
    share_token: Option<String>,
}

async fn daftar_video(state: &AppState, user: &User, args: &Value) -> ToolResult {
    let limit = args["limit"].as_i64().unwrap_or(10).clamp(1, 20);
    let offset = args["offset"].as_i64().unwrap_or(0).clamp(0, 10_000);
    // Video selesai yang masih tersimpan (72 jam) diberi token tautan sekaligus dalam satu query.
    let rows = sqlx::query_as::<_, ListRow>(
        "WITH page AS ( \
             SELECT id FROM gen_jobs WHERE user_id = $1 AND kind = 'video' AND upstream_id NOT LIKE 'pending-%' \
             ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3), \
         linked AS ( \
             UPDATE gen_jobs j SET share_token = replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') \
             FROM page WHERE j.id = page.id AND j.state = 'done' AND j.share_token IS NULL \
               AND j.finished_at > now() - make_interval(hours => $4) \
             RETURNING j.id, j.share_token) \
         SELECT j.engine, j.upstream_id, j.state, j.prompt, j.params, j.error, j.created_at, \
                COALESCE(l.share_token, j.share_token) AS share_token \
         FROM gen_jobs j JOIN page ON page.id = j.id LEFT JOIN linked l ON l.id = j.id \
         ORDER BY j.created_at DESC, j.id DESC",
    )
    .bind(user.id)
    .bind(limit + 1)
    .bind(offset)
    .bind(crate::files::KEEP_HOURS)
    .fetch_all(&state.db)
    .await?;
    let has_more = rows.len() as i64 > limit;
    let mut lines = Vec::new();
    let mut items = Vec::new();
    for (i, r) in rows.into_iter().take(limit as usize).enumerate() {
        let id = video_id(&r.engine, &r.upstream_id);
        let summary: String = r.prompt.as_deref().unwrap_or_default().chars().take(110).collect();
        let link = r.share_token.as_ref().filter(|_| r.state == "done").map(|t| format!("{}/v/{t}", state.cfg.app_url));
        let when = r.created_at.with_timezone(&chrono::FixedOffset::east_opt(7 * 3600).expect("WIB")).format("%d-%m %H:%M WIB");
        let status = match r.state.as_str() {
            "done" => "selesai",
            "failed" => "gagal",
            _ => "diproses",
        };
        lines.push(format!(
            "{}. [{status}] {when} · {id}\n   {summary}{}",
            offset as usize + i + 1,
            link.as_ref().map(|l| format!("\n   {l}")).unwrap_or_default()
        ));
        items.push(json!({
            "videoId": id, "state": r.state, "createdAt": r.created_at, "prompt": summary, "url": link,
            "aspect": r.params.as_ref().and_then(|p| p.get("aspect")).cloned(),
            "durationSeconds": r.params.as_ref().and_then(|p| p.get("durationS")).cloned(),
            "error": r.error,
        }));
    }
    let text = if lines.is_empty() {
        "Belum ada video.".to_string()
    } else {
        let mut t = lines.join("\n");
        if has_more {
            t.push_str(&format!("\n\nMasih ada video lain: panggil daftar_video dengan offset={}.", offset + limit));
        }
        t
    };
    Ok(tool_ok(text, json!({ "videos": items, "hasMore": has_more, "nextOffset": has_more.then_some(offset + limit) })))
}

// ---------------------------------------------------------------- Editing video (hanya lewat AI agent)

async fn edit_video(state: &AppState, user: &User, args: &Value) -> ToolResult {
    let spec: edit::EditSpec = serde_json::from_value(args.clone())
        .map_err(|e| ToolError::Message(format!("Timeline tidak valid: {e}. Lihat skema tool edit_video.")))?;
    let started = edit::start(state, user, spec).await.map_err(|e| explain(state, e))?;
    Ok(tool_ok(
        format!(
            "Video sedang diedit. video_id: {}\n{} kredit terpakai, sisa {} kredit.\n\
             Panggil cek_video dengan video_id ini dan wait_seconds=45 sampai selesai, lalu lihat_frame untuk memeriksa hasilnya.",
            started.video_id,
            edit::EDIT_CREDITS,
            started.credits_left
        ),
        json!({ "videoId": started.video_id, "state": "processing", "creditCost": edit::EDIT_CREDITS, "creditsLeft": started.credits_left }),
    ))
}

fn source_arg(args: &Value) -> Result<String, ToolError> {
    let s = args["source"].as_str().or_else(|| args["video_id"].as_str()).unwrap_or_default().trim().to_string();
    if s.is_empty() {
        return Err(ToolError::Message("Isi video_id (mis. omni-1a2b3c… atau edit-…) atau source berupa link https.".into()));
    }
    Ok(s)
}

async fn info_video(state: &AppState, user: &User, args: &Value) -> ToolResult {
    let source = source_arg(args)?;
    if !state.limiter.check(&format!("peek:{}", user.id), 30, Duration::from_secs(60)) {
        return Err(ToolError::Message("Terlalu cepat. Tunggu sebentar.".into()));
    }
    let info = edit::info(state, user.id, &source).await.map_err(ToolError::Message)?;
    let kind = if info.is_image { "gambar" } else if info.has_video { "video" } else if info.has_audio { "audio" } else { "tidak dikenal" };
    let size = match (info.width, info.height) {
        (Some(w), Some(h)) => format!("{w}x{h}"),
        _ => "-".into(),
    };
    let dur = info.duration.map(|d| format!("{d:.2} detik")).unwrap_or_else(|| "-".into());
    Ok(tool_ok(
        format!("{source}: {kind}, durasi {dur}, ukuran {size}, suara: {}.", if info.has_audio { "ada" } else { "tidak ada" }),
        json!({
            "source": source, "kind": kind, "durationSeconds": info.duration, "width": info.width, "height": info.height,
            "hasAudio": info.has_audio, "hasVideo": info.has_video,
        }),
    ))
}

async fn lihat_frame(state: &AppState, user: &User, args: &Value) -> ToolResult {
    let source = source_arg(args)?;
    if !state.limiter.check(&format!("peek:{}", user.id), 30, Duration::from_secs(60)) {
        return Err(ToolError::Message("Terlalu cepat. Tunggu sebentar.".into()));
    }
    let mut times: Vec<f64> = match &args["times"] {
        Value::Array(a) => a.iter().filter_map(|v| v.as_f64()).filter(|t| t.is_finite() && *t >= 0.0).collect(),
        Value::Number(x) => x.as_f64().into_iter().collect(),
        _ => vec![],
    };
    if times.is_empty() {
        times.push(1.0);
    }
    times.truncate(4);
    let width = args["width"].as_u64().unwrap_or(480).clamp(160, 720) as u32;
    let frames = edit::frames(state, user.id, &source, &times, width).await.map_err(ToolError::Message)?;
    let mut content = vec![json!({
        "type": "text",
        "text": format!("Frame dari {source} pada detik {}.", frames.iter().map(|(t, _)| format!("{t:.1}")).collect::<Vec<_>>().join(", ")),
    })];
    for (_, jpg) in &frames {
        content.push(json!({ "type": "image", "data": base64::engine::general_purpose::STANDARD.encode(jpg), "mimeType": "image/jpeg" }));
    }
    Ok(json!({ "content": content, "isError": false }))
}

// ---------------------------------------------------------------- Foto acuan dari link

fn is_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            !(v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || v4.is_broadcast()
                || v4.is_documentation()
                || v4.is_unspecified()
                || v4.is_multicast()
                || o[0] == 0
                || (o[0] == 100 && (o[1] & 0xc0) == 64)
                || (o[0] == 192 && o[1] == 0 && o[2] == 0)
                || (o[0] == 198 && (o[1] & 0xfe) == 18)
                || o[0] >= 240)
        }
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_public_ip(IpAddr::V4(v4));
            }
            let s = v6.segments();
            !(v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (s[0] & 0xfe00) == 0xfc00
                || (s[0] & 0xffc0) == 0xfe80
                || (s[0] == 0x2001 && s[1] == 0x0db8))
        }
    }
}

/// Aturan tambahan untuk `guarded_get`.
pub(crate) struct GetRules {
    pub user_agent: &'static str,
    /// Dicek di alamat awal dan setiap pengalihan.
    pub allow_host: fn(&str) -> bool,
    pub max_redirects: usize,
    pub timeout: Duration,
}

pub(crate) async fn safe_get(raw: &str) -> Result<reqwest::Response, String> {
    let rules = GetRules { user_agent: "VideoJualan-MCP/1.0", allow_host: |_| true, max_redirects: 3, timeout: Duration::from_secs(120) };
    guarded_get(raw, &rules).await
}

/// GET ke link publik dengan pengaman SSRF: hanya http(s), IP publik, DNS yang sudah dicek dipakai langsung untuk
/// koneksi (tidak bisa diganti di tengah jalan), dan setiap pengalihan dicek ulang.
pub(crate) async fn guarded_get(raw: &str, rules: &GetRules) -> Result<reqwest::Response, String> {
    let mut url = reqwest::Url::parse(raw.trim()).map_err(|_| "link tidak valid.".to_string())?;
    for _ in 0..=rules.max_redirects {
        if !matches!(url.scheme(), "https" | "http") {
            return Err("link harus diawali https://".into());
        }
        let host = url.host_str().ok_or("link tidak valid.")?.to_string();
        if !(rules.allow_host)(&host) {
            return Err("alamat tidak diizinkan.".into());
        }
        let port = url.port_or_known_default().unwrap_or(443);
        let addrs: Vec<std::net::SocketAddr> = tokio::net::lookup_host((host.trim_matches(['[', ']']), port))
            .await
            .map_err(|_| "alamat file tidak ditemukan.".to_string())?
            .collect();
        if addrs.is_empty() || addrs.iter().any(|a| !is_public_ip(a.ip())) {
            return Err("alamat file tidak diizinkan.".into());
        }
        let client = reqwest::Client::builder()
            .user_agent(rules.user_agent)
            .redirect(reqwest::redirect::Policy::none())
            .resolve_to_addrs(&host, &addrs)
            .connect_timeout(Duration::from_secs(8))
            .timeout(rules.timeout)
            .build()
            .map_err(|_| "gagal menyiapkan unduhan.".to_string())?;
        let res = client
            .get(url.clone())
            .header(header::ACCEPT_LANGUAGE, "id-ID,id;q=0.9,en;q=0.8")
            .header(header::ACCEPT_ENCODING, "identity")
            .send()
            .await.map_err(|_| "file tidak bisa diunduh.".to_string())?;
        if res.status().is_redirection() {
            let next = res.headers().get(header::LOCATION).and_then(|v| v.to_str().ok()).ok_or("file tidak bisa diunduh.")?;
            url = url.join(next).map_err(|_| "file tidak bisa diunduh.".to_string())?;
            continue;
        }
        if !res.status().is_success() {
            return Err(format!("file tidak bisa diunduh (HTTP {}).", res.status().as_u16()));
        }
        return Ok(res);
    }
    Err("terlalu banyak pengalihan link.".into())
}

/// Unduh foto acuan dari link publik → data URI.
async fn fetch_reference(raw: &str) -> Result<String, String> {
    if raw.starts_with("data:") {
        return Ok(raw.to_string());
    }
    let (mime, buf) = fetch_image(raw).await?;
    Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(&buf)))
}

/// Unduh gambar (maks 4 MB) dari link publik → (mime, isi). Jenisnya dicek dari isi file, bukan dari header.
pub(crate) async fn fetch_image(raw: &str) -> Result<(&'static str, Vec<u8>), String> {
    let mut res = safe_get(raw).await?;
    if res.content_length().is_some_and(|n| n as usize > REF_MAX_BYTES) {
        return Err("gambar terlalu besar (maks 4 MB).".into());
    }
    let mut buf = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|_| "unduhan gambar terputus.".to_string())? {
        if buf.len() + chunk.len() > REF_MAX_BYTES {
            return Err("gambar terlalu besar (maks 4 MB).".into());
        }
        buf.extend_from_slice(&chunk);
    }
    let mime = nexabot::sniff_image(&buf).ok_or("link bukan file gambar langsung (JPG/PNG/WEBP). Pakai link yang langsung membuka gambarnya.")?;
    Ok((mime, buf))
}

// ---------------------------------------------------------------- Tautan tonton/unduh (/v/{token})

fn simple_page(status: StatusCode, title: &str, msg: &str) -> Response {
    oauth::error_page(status, title, msg)
}

pub async fn shared_video(State(state): State<AppState>, Path(token): Path<String>, headers: HeaderMap) -> Response {
    if token.len() != 64 || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
        return simple_page(StatusCode::NOT_FOUND, "Video tidak ditemukan", "Tautan tidak valid.");
    }
    let row: Option<(i64, String, String, String)> = match sqlx::query_as(
        "SELECT id, engine, upstream_id, state FROM gen_jobs WHERE share_token = $1 AND kind = 'video'",
    )
    .bind(&token)
    .fetch_optional(&state.db)
    .await
    {
        Ok(r) => r,
        Err(err) => {
            tracing::error!(error = %err, "buka tautan video gagal");
            return simple_page(StatusCode::INTERNAL_SERVER_ERROR, "Terjadi kesalahan", "Coba lagi sebentar lagi.");
        }
    };
    let Some((job_id, engine, upstream, st)) = row else {
        return simple_page(StatusCode::NOT_FOUND, "Video tidak ditemukan", "Tautan tidak valid atau videonya sudah dihapus.");
    };
    if st != "done" {
        return simple_page(StatusCode::NOT_FOUND, "Video belum selesai", "Tunggu sebentar lalu buka lagi tautan ini.");
    }
    let mut res = match crate::files::serve(&state, job_id, &headers).await {
        Ok(Some(r)) => r,
        Ok(None) => {
            let Some(engine) = Engine::parse(&engine) else {
                return simple_page(StatusCode::NOT_FOUND, "Video tidak ditemukan", "Tautan tidak valid.");
            };
            match generate::stream_video(&state, job_id, engine, &upstream, &headers).await {
                Ok(r) => r,
                Err(_) => {
                    return simple_page(
                        StatusCode::GONE,
                        "Video sudah tidak tersedia",
                        "Video disimpan 72 jam setelah selesai. Buat ulang dari aplikasi AI kamu atau di Video Jualan.",
                    )
                }
            }
        }
        Err(_) => return simple_page(StatusCode::INTERNAL_SERVER_ERROR, "Terjadi kesalahan", "Coba lagi sebentar lagi."),
    };
    let h = res.headers_mut();
    if let Ok(v) = HeaderValue::from_str(&format!("inline; filename=\"video-jualan-{job_id}.mp4\"")) {
        h.insert(header::CONTENT_DISPOSITION, v);
    }
    h.insert("x-robots-tag", HeaderValue::from_static("noindex"));
    res
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn durasi_dari_prompt() {
        // Kasus nyata video #189: prompt 15 detik dengan linimasa, tanpa duration_seconds.
        let real = "Video vertikal 9:16 15 detik bergaya komersial modern. 0-3 dtk: sketsa; narasi \"Bingung?\" 3-7 dtk: palet. 11-15 dtk: kemasan.";
        assert_eq!(duration_in_prompt(real), Some(15));
        assert_eq!(resolve_duration(&Value::Null, real), Ok(15));
        assert!(resolve_duration(&json!(8), real).unwrap_err().contains("duration_seconds=15"));
        assert_eq!(resolve_duration(&json!(15), real), Ok(15));
        assert_eq!(duration_in_prompt("vertical 9:16, one continuous 8-second shot."), Some(8));
        assert_eq!(duration_in_prompt("A 10s clip of rain"), Some(10));
        assert_eq!(duration_in_prompt("0–4 dtk: buka, 4 – 12 detik: tutup"), Some(12));
        // Bukan panjang video.
        assert_eq!(duration_in_prompt("She says \"cuma 10 detik langsung bersih\" while holding the soap"), None);
        assert_eq!(duration_in_prompt("80s retro style, warm light"), None);
        assert_eq!(duration_in_prompt("a 1980s video store"), None);
        assert_eq!(duration_in_prompt("pauses for 2 seconds, then smiles"), None);
        assert_eq!(duration_in_prompt("Photorealistic 9:16, 25-year-old woman"), None);
    }

    #[test]
    fn aturan_durasi() {
        assert_eq!(resolve_duration(&Value::Null, "kopi"), Ok(8));
        assert_eq!(resolve_duration(&json!("15"), "kopi"), Ok(15));
        assert_eq!(resolve_duration(&json!(12.0), "video: buka di 2 detik pertama"), Ok(12));
        assert!(resolve_duration(&json!(30), "kopi").unwrap_err().contains("maksimal 15 detik"));
        assert!(resolve_duration(&Value::Null, "video 30 detik tentang kopi").unwrap_err().contains("edit_video"));
        assert!(resolve_duration(&json!(2), "kopi").is_err());
        assert!(resolve_duration(&json!(7.5), "kopi").is_err());
    }

    #[test]
    fn ip_filter() {
        for bad in ["127.0.0.1", "10.0.0.5", "192.168.1.1", "172.16.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"] {
            assert!(!is_public_ip(bad.parse().unwrap()), "{bad}");
        }
        for ok in ["8.8.8.8", "142.250.4.100", "2606:4700::6810:84e5"] {
            assert!(is_public_ip(ok.parse().unwrap()), "{ok}");
        }
    }

    #[test]
    fn video_ids() {
        use edit::{parse_ref, VideoRef};
        assert_eq!(parse_ref("omni-1a2b3c4d5e6f"), Some(VideoRef::Gen(Engine::Omni, "1a2b3c4d5e6f")));
        assert_eq!(parse_ref(" veo:abcdef0123456789 "), Some(VideoRef::Gen(Engine::Veo, "abcdef0123456789")));
        assert_eq!(parse_ref("omni-xyz"), None);
        assert_eq!(parse_ref("sora-1a2b3c4d5e6f"), None);
        assert_eq!(video_id("omni", "abc"), "omni-abc");
    }

    #[test]
    fn tool_schemas_are_objects() {
        let t = tools();
        let names: Vec<&str> = t.as_array().unwrap().iter().map(|x| x["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["cek_saldo", "buat_video", "cek_video", "daftar_video", "edit_video", "info_video", "lihat_frame"]);
        assert!(t.as_array().unwrap().iter().all(|x| x["inputSchema"]["type"] == "object"));
    }
}
