from __future__ import annotations

import json
import sqlite3
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

from .config import DEFAULT_SETTINGS, bootstrap

SCHEMA = """
PRAGMA journal_mode=WAL;
PRAGMA synchronous=NORMAL;
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS series (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    path TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL,
    sort_title TEXT NOT NULL,
    description TEXT DEFAULT '',
    author TEXT DEFAULT '',
    status TEXT DEFAULT '',
    cover_chapter_id INTEGER,
    chapter_count INTEGER DEFAULT 0,
    rating TEXT DEFAULT 'general',
    reader_mode TEXT DEFAULT NULL,
    reading_direction TEXT DEFAULT NULL,
    cover_offset INTEGER DEFAULT NULL,
    trim_margins INTEGER DEFAULT 0,
    auto_translate INTEGER DEFAULT 0,
    tagged_at REAL DEFAULT NULL,
    added_at REAL NOT NULL,
    updated_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS chapters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    series_id INTEGER NOT NULL REFERENCES series(id) ON DELETE CASCADE,
    path TEXT UNIQUE NOT NULL,
    filename TEXT NOT NULL,
    title TEXT NOT NULL,
    sort_key TEXT NOT NULL,
    volume_num REAL DEFAULT NULL,
    chapter_num REAL DEFAULT NULL,
    page_count INTEGER DEFAULT 0,
    file_size INTEGER DEFAULT 0,
    mtime REAL DEFAULT 0,
    read_page INTEGER DEFAULT 0,
    completed INTEGER DEFAULT 0,
    last_read_at REAL DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    category TEXT DEFAULT 'general'
);

CREATE TABLE IF NOT EXISTS series_tags (
    series_id INTEGER NOT NULL REFERENCES series(id) ON DELETE CASCADE,
    tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    score REAL NOT NULL,
    source TEXT DEFAULT 'onnx',
    PRIMARY KEY (series_id, tag_id)
);

CREATE TABLE IF NOT EXISTS page_translations (
    chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
    page_index INTEGER NOT NULL,
    target_lang TEXT NOT NULL,
    model TEXT DEFAULT '',
    bubbles_json TEXT NOT NULL,
    created_at REAL NOT NULL,
    PRIMARY KEY (chapter_id, page_index, target_lang)
);

CREATE TABLE IF NOT EXISTS tracked_sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id TEXT NOT NULL,
    remote_id TEXT NOT NULL,
    title TEXT NOT NULL,
    cover_url TEXT DEFAULT '',
    description TEXT DEFAULT '',
    lang TEXT DEFAULT 'en',
    series_id INTEGER REFERENCES series(id) ON DELETE SET NULL,
    auto_download INTEGER DEFAULT 1,
    last_checked_at REAL DEFAULT NULL,
    created_at REAL NOT NULL,
    UNIQUE(source_id, remote_id, lang)
);

CREATE TABLE IF NOT EXISTS downloaded_remote_chapters (
    tracked_id INTEGER NOT NULL REFERENCES tracked_sources(id) ON DELETE CASCADE,
    remote_chapter_id TEXT NOT NULL,
    chapter_label TEXT DEFAULT '',
    local_path TEXT DEFAULT '',
    downloaded_at REAL NOT NULL,
    PRIMARY KEY (tracked_id, remote_chapter_id)
);

CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,           -- scan | tag | translate_page | translate_chapter | translate_series | download
    status TEXT NOT NULL,         -- queued | running | done | failed | cancelled
    target_id INTEGER DEFAULT NULL,
    payload_json TEXT DEFAULT '{}',
    progress REAL DEFAULT 0.0,
    message TEXT DEFAULT '',
    error TEXT DEFAULT '',
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chapters_series ON chapters(series_id, sort_key);
CREATE INDEX IF NOT EXISTS idx_series_tags_tag ON series_tags(tag_id, score DESC);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status, kind, created_at);
"""


class Database:
    def __init__(self, path: Path) -> None:
        self.path = path
        self._lock = threading.RLock()

    def init(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        bootstrap.thumbs_dir.mkdir(parents=True, exist_ok=True)
        bootstrap.models_dir.mkdir(parents=True, exist_ok=True)
        with self.connect() as conn:
            conn.executescript(SCHEMA)
            # Lightweight schema migrations for existing databases
            series_cols = {r["name"] for r in conn.execute("PRAGMA table_info(series)")}
            if "trim_margins" not in series_cols:
                conn.execute("ALTER TABLE series ADD COLUMN trim_margins INTEGER DEFAULT 0")
            # Seed initial settings from env if not already present in DB
            existing = {
                row["key"] for row in conn.execute("SELECT key FROM settings")
            }
            seed = dict(DEFAULT_SETTINGS)
            if bootstrap.library_dirs:
                seed["library_dirs"] = bootstrap.library_dirs
            if bootstrap.download_dir:
                seed["download_dir"] = bootstrap.download_dir
            elif bootstrap.library_dirs:
                seed["download_dir"] = bootstrap.library_dirs[0]

            for k, v in seed.items():
                if k not in existing:
                    conn.execute(
                        "INSERT INTO settings(key, value) VALUES(?, ?)",
                        (k, json.dumps(v)),
                    )
            # Reset any interrupted running jobs from a prior crash/restart
            conn.execute(
                "UPDATE jobs SET status='queued', updated_at=? WHERE status='running'",
                (time.time(),),
            )

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        with self._lock:
            conn = sqlite3.connect(str(self.path), timeout=30.0, check_same_thread=False)
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA foreign_keys=ON;")
            try:
                yield conn
                conn.commit()
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()

    def get_settings(self) -> dict[str, Any]:
        out = dict(DEFAULT_SETTINGS)
        with self.connect() as conn:
            for row in conn.execute("SELECT key, value FROM settings"):
                try:
                    out[row["key"]] = json.loads(row["value"])
                except Exception:
                    out[row["key"]] = row["value"]
        return out

    def update_settings(self, patch: dict[str, Any]) -> dict[str, Any]:
        with self.connect() as conn:
            for k, v in patch.items():
                if k in DEFAULT_SETTINGS:
                    conn.execute(
                        "INSERT INTO settings(key, value) VALUES(?, ?) "
                        "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                        (k, json.dumps(v)),
                    )
        return self.get_settings()

    def enqueue_job(
        self, kind: str, target_id: int | None = None, payload: dict[str, Any] | None = None, message: str = ""
    ) -> int:
        now = time.time()
        with self.connect() as conn:
            cur = conn.execute(
                "INSERT INTO jobs(kind, status, target_id, payload_json, progress, message, error, created_at, updated_at) "
                "VALUES(?, 'queued', ?, ?, 0.0, ?, '', ?, ?)",
                (kind, target_id, json.dumps(payload or {}), message, now, now),
            )
            return int(cur.lastrowid)

    def update_job(
        self,
        job_id: int,
        *,
        status: str | None = None,
        progress: float | None = None,
        message: str | None = None,
        error: str | None = None,
    ) -> None:
        fields = ["updated_at = ?"]
        vals: list[Any] = [time.time()]
        if status is not None:
            fields.append("status = ?")
            vals.append(status)
        if progress is not None:
            fields.append("progress = ?")
            vals.append(progress)
        if message is not None:
            fields.append("message = ?")
            vals.append(message)
        if error is not None:
            fields.append("error = ?")
            vals.append(error)
        vals.append(job_id)
        with self.connect() as conn:
            conn.execute(f"UPDATE jobs SET {', '.join(fields)} WHERE id = ?", vals)

    def is_job_cancelled(self, job_id: int | None) -> bool:
        if not job_id:
            return False
        with self.connect() as conn:
            row = conn.execute("SELECT status FROM jobs WHERE id = ?", (job_id,)).fetchone()
            return (row is None) or (row["status"] == "cancelled")


db = Database(bootstrap.db_path)
