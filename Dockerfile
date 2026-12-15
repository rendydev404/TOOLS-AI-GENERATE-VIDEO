# syntax=docker/dockerfile:1
# UGC Marketing v2: frontend React (Vite) + server Rust (axum) + PostgreSQL.

# 1) Frontend + bundle mesin director untuk QuickJS
FROM node:22-alpine AS web
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# 2) Server Rust
FROM rust:1-bookworm AS server
WORKDIR /app/backend
COPY backend/Cargo.toml backend/Cargo.lock ./
# Cache dependensi: build kosong dulu, lalu kode asli.
RUN mkdir -p src js && echo 'fn main() {}' > src/main.rs && touch js/director-core.js \
    && cargo build --release     && rm -rf src target/release/deps/ugc_server* target/release/ugc-server* target/release/.fingerprint/ugc-server-*
COPY backend/ ./
COPY --from=web /app/backend/js/director-core.js ./js/director-core.js
# Sentuh sumber supaya Cargo pasti membangun kode asli: berkas dari git bisa lebih tua daripada build kosong di atas
# (terjadi saat Cargo.toml berubah), dan tanpa ini image berisi program kosong yang langsung keluar. grep = pastikan biner asli.
RUN touch src/main.rs && cargo build --release && grep -q 'Video Jualan server' target/release/ugc-server

# 3) ffmpeg ramping khusus editor MCP: hanya codec, format & filter yang dipakai (lihat backend/src/edit.rs).
#    Paket ffmpeg Debian menambah ±176 MB ke image (codec AV1/VP9 encoder, SDL, X11, …) dan unduhannya ke VPS sering
#    terputus; build ini ±10x lebih kecil. Sumber resmi ffmpeg.org, diverifikasi SHA-256. Di-cache oleh Buildx (gha).
FROM debian:bookworm-slim AS ffmpeg
ARG FFMPEG_VERSION=7.1.1
ARG FFMPEG_SHA256=733984395e0dbbe5c046abda2dc49a5544e7e0e1e2366bba849222ae9e3a03b1
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl xz-utils build-essential nasm pkg-config \
      libx264-dev libass-dev libfreetype-dev libfontconfig-dev libfribidi-dev libharfbuzz-dev zlib1g-dev \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /src
RUN curl -fsSL -o ffmpeg.tar.xz "https://ffmpeg.org/releases/ffmpeg-${FFMPEG_VERSION}.tar.xz" \
    && echo "${FFMPEG_SHA256}  ffmpeg.tar.xz" | sha256sum -c - \
    && tar xf ffmpeg.tar.xz --strip-components=1 && rm ffmpeg.tar.xz
RUN ./configure --prefix=/opt/ffmpeg \
      --disable-everything --disable-autodetect --disable-doc --disable-debug --disable-ffplay --disable-network \
      --enable-gpl --enable-pthreads --enable-zlib \
      --enable-libx264 --enable-libass --enable-libfreetype --enable-libfontconfig --enable-libfribidi --enable-libharfbuzz \
      --enable-avfilter --enable-swscale --enable-swresample --enable-avdevice --enable-indev=lavfi \
      --enable-protocol=file,pipe \
      --enable-demuxer=mov,matroska,mp3,aac,wav,ogg,flac,image2,image_png_pipe,image_jpeg_pipe,image_webp_pipe,image_gif_pipe,gif \
      --enable-muxer=mp4,mov,image2,image2pipe,wav,rawvideo \
      --enable-decoder=wrapped_avframe,pcm_f64le,pcm_s64le,pcm_s16be,h264,hevc,vp8,vp9,mpeg4,mjpeg,png,webp,gif,bmp,aac,aac_latm,mp3,mp3float,mp2,opus,vorbis,flac,alac,pcm_s16le,pcm_s24le,pcm_s32le,pcm_f32le,pcm_u8 \
      --enable-encoder=libx264,aac,mjpeg,png,pcm_s16le,rawvideo \
      --enable-parser=h264,hevc,vp8,vp9,mpeg4video,aac,aac_latm,mpegaudio,opus,vorbis,flac,png,mjpeg,webp,gif \
      --enable-bsf=aac_adtstoasc,h264_mp4toannexb,hevc_mp4toannexb \
      --enable-filter=format,aformat,null,anull,scale,crop,pad,hflip,vflip,eq,hue,boxblur,zoompan,loop,setpts,asetpts,fps,setsar,tpad,trim,atrim,settb,xfade,concat,acrossfade,overlay,colorchannelmixer,drawtext,ass,chromakey,fade,afade,anullsrc,color,atempo,volume,apad,adelay,amix,alimiter,asplit,sidechaincompress,aresample,testsrc2,sine,drawbox,split,lut2,gblur,maskedmerge,rotate,unsharp,vignette,reverse,areverse,afftdn,asetrate,aecho,highpass,lowpass,negate,lut,rgbashift,noise \
    && make -j"$(nproc)" && make install && strip /opt/ffmpeg/bin/ffmpeg /opt/ffmpeg/bin/ffprobe

# 4) Pengenal suara whisper.cpp + model "small" (±190 MB): mengecek ucapan dan menempatkan subtitle video dari link
#    (backend/src/speech.rs). Versi dan modelnya dikunci, jadi lapisannya hanya diunduh VPS sekali.
FROM debian:bookworm-slim AS whisper
ARG WHISPER_COMMIT=4979e04f5dcaccb36057e059bbaed8a2f5288315
ARG MODEL_SHA256=ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl git build-essential cmake \
    && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL --retry 5 -o /model.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin \
    && echo "${MODEL_SHA256}  /model.bin" | sha256sum -c -
RUN git clone -q --depth 1 -b v1.8.2 https://github.com/ggml-org/whisper.cpp /src \
    && test "$(git -C /src rev-parse HEAD)" = "$WHISPER_COMMIT" \
    && cmake -S /src -B /build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF \
         -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF -DCMAKE_EXE_LINKER_FLAGS="-static-libstdc++ -static-libgcc" \
    && cmake --build /build -j"$(nproc)" --target whisper-cli && strip /build/bin/whisper-cli

# 5) Runtime kecil. ffmpeg (di atas) dipakai fitur edit video MCP; font Montserrat (OFL) untuk teks & subtitle.
FROM debian:bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
      libx264-164 libass9 libfreetype6 libfontconfig1 libfribidi0 libharfbuzz0b \
    && rm -rf /var/lib/apt/lists/* && useradd --system --uid 10001 ugc
COPY --from=whisper /model.bin /opt/whisper/model.bin
COPY --from=whisper /build/bin/whisper-cli /usr/local/bin/
COPY --from=ffmpeg /opt/ffmpeg/bin/ffmpeg /opt/ffmpeg/bin/ffprobe /usr/local/bin/
RUN for f in drawtext ass xfade chromakey sidechaincompress zoompan lut2 gblur maskedmerge; do ffmpeg -hide_banner -filters 2>/dev/null | grep -qw "$f" || { echo "filter $f tidak ada"; exit 1; }; done
WORKDIR /app
COPY --from=server /app/backend/target/release/ugc-server /app/ugc-server
COPY --from=web /app/dist/client /app/dist/client
COPY backend/assets/fonts /app/assets/fonts
# Stiker & efek suara bawaan editor video (dibuat sendiri, bebas lisensi).
COPY backend/assets/stickers /app/assets/stickers
COPY backend/assets/sfx /app/assets/sfx
ENV PORT=8787 STATIC_DIR=/app/dist/client FONT_DIR=/app/assets/fonts STICKER_DIR=/app/assets/stickers SFX_DIR=/app/assets/sfx RUST_LOG=ugc_server=info,tower_http=warn
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8787/api/health || exit 1
USER ugc
CMD ["/app/ugc-server"]
