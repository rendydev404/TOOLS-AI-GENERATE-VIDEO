//! Notifikasi di dalam aplikasi (ikon lonceng). Jumlah yang belum dibaca ikut di /api/auth/me dan dicek ringan tiap menit
//! selama tab terbuka; isinya baru dimuat saat lonceng dibuka.
use crate::auth::CurrentUser;
use crate::error::ApiResult;
use crate::state::AppState;
use axum::extract::State;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};

const LIMIT: i64 = 20;
pub const CLEANUP_QUERY: &str = "DELETE FROM notifications WHERE created_at < now() - interval '90 days'";

pub struct Note<'a> {
    /// commission | paid | rejected | request (menentukan ikon).
    pub kind: &'a str,
    pub title: &'a str,
    pub body: &'a str,
    pub link: &'a str,
}

/// Simpan notifikasi untuk satu pengguna. Dipanggil di dalam transaksi kejadiannya supaya keduanya tersimpan atau batal bersama.
pub async fn push(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, user_id: i64, n: &Note<'_>) -> Result<(), sqlx::Error> {
    sqlx::query("INSERT INTO notifications (user_id, kind, title, body, link) VALUES ($1, $2, $3, $4, $5)")
        .bind(user_id)
        .bind(n.kind)
        .bind(n.title)
        .bind(n.body)
        .bind(n.link)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

pub async fn push_admins(db: &sqlx::PgPool, n: &Note<'_>) -> Result<(), sqlx::Error> {
    sqlx::query("INSERT INTO notifications (user_id, kind, title, body, link) SELECT id, $1, $2, $3, $4 FROM users WHERE is_admin AND banned_at IS NULL")
        .bind(n.kind)
        .bind(n.title)
        .bind(n.body)
        .bind(n.link)
        .execute(db)
        .await?;
    Ok(())
}

pub async fn unread(db: &sqlx::PgPool, user_id: i64) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar("SELECT COUNT(*) FROM notifications WHERE user_id = $1 AND read_at IS NULL").bind(user_id).fetch_one(db).await
}

pub async fn unread_count(State(state): State<AppState>, CurrentUser(user): CurrentUser) -> ApiResult<Json<Value>> {
    Ok(Json(json!({ "ok": true, "unread": unread(&state.db, user.id).await? })))
}

pub async fn list(State(state): State<AppState>, CurrentUser(user): CurrentUser) -> ApiResult<Json<Value>> {
    type Row = (i64, String, String, String, String, bool, DateTime<Utc>);
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT id, kind, title, body, link, read_at IS NOT NULL, created_at FROM notifications WHERE user_id = $1 ORDER BY id DESC LIMIT $2",
    )
    .bind(user.id)
    .bind(LIMIT)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(json!({
        "ok": true,
        "items": rows.iter().map(|r| json!({
            "id": r.0, "kind": r.1, "title": r.2, "body": r.3, "link": r.4, "read": r.5, "at": r.6,
        })).collect::<Vec<_>>(),
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadBody {
    /// Id terbaru yang sudah tampil. Notifikasi yang masuk setelah itu tetap belum dibaca.
    up_to: i64,
}

pub async fn mark_read(State(state): State<AppState>, CurrentUser(user): CurrentUser, Json(b): Json<ReadBody>) -> ApiResult<Json<Value>> {
    sqlx::query("UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL AND id <= $2")
        .bind(user.id)
        .bind(b.up_to)
        .execute(&state.db)
        .await?;
    Ok(Json(json!({ "ok": true, "unread": unread(&state.db, user.id).await? })))
}
