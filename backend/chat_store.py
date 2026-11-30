from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

BACKEND_DIR = Path(__file__).resolve().parent
DATA_DIR = BACKEND_DIR / "data"
DB_PATH = DATA_DIR / "chat_history.db"


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _connect() -> sqlite3.Connection:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db() -> None:
    with _connect() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS sessions (
                thread_id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                thread_id TEXT NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                engine TEXT,
                model TEXT,
                tools_used TEXT,
                trace_id TEXT,
                latency_ms INTEGER,
                created_at TEXT NOT NULL,
                FOREIGN KEY (thread_id) REFERENCES sessions(thread_id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_messages_thread_id
            ON messages(thread_id, id);
            """
        )


def _derive_title(text: str) -> str:
    clean = " ".join(text.strip().split())
    return (clean[:56] + "...") if len(clean) > 56 else (clean or "New Conversation")


def upsert_session(thread_id: str, title: str) -> None:
    now = _utc_now()
    clean_title = _derive_title(title)
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO sessions (thread_id, title, created_at, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(thread_id) DO UPDATE SET updated_at = excluded.updated_at
            """,
            (thread_id, clean_title, now, now),
        )


def append_message(
    thread_id: str,
    role: str,
    content: str,
    *,
    engine: str | None = None,
    model: str | None = None,
    tools_used: list[str] | None = None,
    trace_id: str | None = None,
    latency_ms: int | None = None,
) -> int:
    now = _utc_now()
    if role == "user":
        upsert_session(thread_id, content)
    else:
        upsert_session(thread_id, "Conversation")

    tools_json = json.dumps(tools_used) if tools_used else None
    with _connect() as conn:
        cursor = conn.execute(
            """
            INSERT INTO messages (
                thread_id, role, content, engine, model, tools_used, trace_id, latency_ms, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (thread_id, role, content, engine, model, tools_json, trace_id, latency_ms, now),
        )
        conn.execute(
            "UPDATE sessions SET updated_at = ? WHERE thread_id = ?",
            (now, thread_id),
        )
        return int(cursor.lastrowid)


def list_sessions(limit: int = 50) -> list[dict[str, Any]]:
    with _connect() as conn:
        rows = conn.execute(
            """
            SELECT s.thread_id, s.title, s.created_at, s.updated_at,
                   COUNT(m.id) AS message_count
            FROM sessions s
            LEFT JOIN messages m ON m.thread_id = s.thread_id
            GROUP BY s.thread_id
            ORDER BY s.updated_at DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
    return [
        {
            "threadId": r["thread_id"],
            "title": r["title"],
            "createdAt": r["created_at"],
            "updatedAt": r["updated_at"],
            "messageCount": r["message_count"],
        }
        for r in rows
    ]


def get_session_messages(thread_id: str) -> list[dict[str, Any]]:
    with _connect() as conn:
        rows = conn.execute(
            """
            SELECT id, thread_id, role, content, engine, model, tools_used, trace_id, latency_ms, created_at
            FROM messages
            WHERE thread_id = ?
            ORDER BY id ASC
            """,
            (thread_id,),
        ).fetchall()
    out: list[dict[str, Any]] = []
    for r in rows:
        tools = []
        if r["tools_used"]:
            try:
                tools = json.loads(r["tools_used"])
            except json.JSONDecodeError:
                tools = []
        out.append(
            {
                "id": str(r["id"]),
                "threadId": r["thread_id"],
                "role": r["role"],
                "content": r["content"],
                "engine": r["engine"],
                "model": r["model"],
                "toolsUsed": tools,
                "traceId": r["trace_id"],
                "latencyMs": r["latency_ms"],
                "createdAt": r["created_at"],
            }
        )
    return out


def delete_session(thread_id: str) -> bool:
    with _connect() as conn:
        cursor = conn.execute("DELETE FROM sessions WHERE thread_id = ?", (thread_id,))
        return cursor.rowcount > 0


init_db()
