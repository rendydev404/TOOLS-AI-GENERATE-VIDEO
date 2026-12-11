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

# 3) Runtime kecil. ffmpeg dipakai fitur edit video MCP (hanya AI agent); font Montserrat (OFL) untuk teks & subtitle.
FROM debian:bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl ffmpeg \
    && rm -rf /var/lib/apt/lists/* && useradd --system --uid 10001 ugc \
    && ffmpeg -hide_banner -filters 2>/dev/null | grep -qw drawtext && ffmpeg -hide_banner -filters 2>/dev/null | grep -qw xfade
WORKDIR /app
COPY --from=server /app/backend/target/release/ugc-server /app/ugc-server
COPY --from=web /app/dist/client /app/dist/client
COPY backend/assets/fonts /app/assets/fonts
ENV PORT=8787 STATIC_DIR=/app/dist/client FONT_DIR=/app/assets/fonts RUST_LOG=ugc_server=info,tower_http=warn
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8787/api/health || exit 1
USER ugc
CMD ["/app/ugc-server"]
