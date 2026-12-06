from __future__ import annotations

import os
import re
import time
import zipfile
from pathlib import Path
from typing import Any

import httpx

from .db import db
from .library import scan_libraries
from .sources import get_source


def _safe_filename(name: str, max_bytes: int = 85) -> str:
    clean = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "", name).strip(" .")
    clean = re.sub(r"\s+", " ", clean)
    b = clean.encode("utf-8")
    if len(b) > max_bytes:
        clean = b[:max_bytes].decode("utf-8", errors="ignore").rstrip(" .")
    return clean or "Untitled"


def _format_chapter_filename(series_title: str, volume: str, chapter: str, title: str) -> str:
    st = _safe_filename(series_title, 60)
    parts = [st]
    if volume:
        try:
            parts.append(f"v{int(float(volume)):02d}")
        except ValueError:
            parts.append(f"v{volume}")
    if chapter:
        if chapter.isdigit():
            parts.append(f"c{int(chapter):03d}")
        else:
            parts.append(f"c{chapter}")
    name = " ".join(parts)
    return _safe_filename(name, 88) + ".cbz"


def download_remote_chapter(
    tracked_id: int,
    remote_chapter_id: str,
    chapter_meta: dict[str, Any],
    job_id: int | None = None,
) -> dict[str, Any]:
    settings = db.get_settings()
    dl_root = (settings.get("download_dir") or "").strip()
    if not dl_root:
        libs = settings.get("library_dirs") or []
        if not libs:
            raise RuntimeError("No library_dirs or download_dir configured in Settings")
        dl_root = libs[0]

    with db.connect() as conn:
        tr = conn.execute("SELECT * FROM tracked_sources WHERE id = ?", (tracked_id,)).fetchone()
        if not tr:
            raise RuntimeError(f"Tracked source {tracked_id} not found")
        already = conn.execute(
            "SELECT 1 FROM downloaded_remote_chapters WHERE tracked_id=? AND remote_chapter_id=?",
            (tracked_id, remote_chapter_id),
        ).fetchone()
        if already:
            return {"skipped": True, "remote_chapter_id": remote_chapter_id}

    src = get_source(tr["source_id"])
    series_dir = Path(dl_root) / _safe_filename(tr["title"], 78)
    series_dir.mkdir(parents=True, exist_ok=True)

    fname = _format_chapter_filename(
        tr["title"],
        str(chapter_meta.get("volume") or ""),
        str(chapter_meta.get("chapter") or ""),
        str(chapter_meta.get("title") or ""),
    )
    out_path = series_dir / fname
    tmp_path = out_path.with_suffix(".cbz.part")

    if job_id:
        db.update_job(
            job_id,
            status="running",
            progress=0.05,
            message=f"Fetching pages for {tr['title']} ch.{chapter_meta.get('chapter') or '?'}...",
        )

    urls = src.get_page_urls(remote_chapter_id)
    if not urls:
        raise RuntimeError("Source returned 0 pages for chapter")

    headers = src.image_headers()
    with httpx.Client(headers=headers, follow_redirects=True, timeout=30.0) as client:
        with zipfile.ZipFile(tmp_path, "w", compression=zipfile.ZIP_STORED) as zf:
            for idx, url in enumerate(urls, 1):
                if job_id:
                    with db.connect() as conn:
                        st = conn.execute("SELECT status FROM jobs WHERE id = ?", (job_id,)).fetchone()
                        if st and st["status"] == "cancelled":
                            tmp_path.unlink(missing_ok=True)
                            return {"cancelled": True}
                    db.update_job(
                        job_id,
                        progress=round(0.05 + 0.90 * (idx / len(urls)), 3),
                        message=f"Downloading {tr['title']} ch.{chapter_meta.get('chapter') or '?'} ({idx}/{len(urls)})",
                    )
                r = client.get(url)
                r.raise_for_status()
                ext = Path(url.split("?")[0]).suffix.lower()
                if ext not in {".jpg", ".jpeg", ".png", ".webp", ".gif"}:
                    ext = ".jpg"
                zf.writestr(f"{idx:04d}{ext}", r.content)
                time.sleep(0.15)

    os.replace(tmp_path, out_path)
    now = time.time()
    with db.connect() as conn:
        conn.execute(
            "INSERT OR REPLACE INTO downloaded_remote_chapters"
            "(tracked_id, remote_chapter_id, chapter_label, local_path, downloaded_at) "
            "VALUES(?, ?, ?, ?, ?)",
            (
                tracked_id,
                remote_chapter_id,
                str(chapter_meta.get("chapter") or ""),
                str(out_path.resolve()),
                now,
            ),
        )

    # Refresh library so the new chapter appears immediately
    scan_libraries()

    # Link tracked source -> local series_id
    with db.connect() as conn:
        srow = conn.execute("SELECT id, auto_translate FROM series WHERE path = ?", (str(series_dir.resolve()),)).fetchone()
        if srow:
            conn.execute(
                "UPDATE tracked_sources SET series_id = ? WHERE id = ?",
                (int(srow["id"]), tracked_id),
            )
            if srow["auto_translate"]:
                ch_row = conn.execute(
                    "SELECT id FROM chapters WHERE path = ?", (str(out_path.resolve()),)
                ).fetchone()
                if ch_row:
                    db.enqueue_job(
                        "translate_chapter",
                        target_id=int(ch_row["id"]),
                        message=f"Auto-translate {tr['title']} ch.{chapter_meta.get('chapter') or '?'}",
                    )

    if job_id:
        db.update_job(
            job_id,
            status="done",
            progress=1.0,
            message=f"Downloaded {tr['title']} ch.{chapter_meta.get('chapter') or '?'} ({len(urls)} pages)",
        )
    return {"path": str(out_path), "pages": len(urls)}


def check_tracked_updates(tracked_id: int | None = None) -> dict[str, Any]:
    """Suwayomi-style scheduled chapter checker: checks tracked manga and queues new chapters."""
    with db.connect() as conn:
        if tracked_id is not None:
            rows = list(conn.execute("SELECT * FROM tracked_sources WHERE id = ?", (tracked_id,)))
        else:
            rows = list(conn.execute("SELECT * FROM tracked_sources WHERE auto_download = 1"))

    queued = 0
    checked = 0
    for tr in rows:
        try:
            src = get_source(tr["source_id"])
            chapters = src.get_chapters(tr["remote_id"], lang=tr["lang"])
            with db.connect() as conn:
                done_ids = {
                    r["remote_chapter_id"]
                    for r in conn.execute(
                        "SELECT remote_chapter_id FROM downloaded_remote_chapters WHERE tracked_id = ?",
                        (tr["id"],),
                    )
                }
                conn.execute(
                    "UPDATE tracked_sources SET last_checked_at = ? WHERE id = ?",
                    (time.time(), tr["id"]),
                )
            for ch in chapters:
                if ch.remote_id in done_ids:
                    continue
                db.enqueue_job(
                    "download",
                    target_id=int(tr["id"]),
                    payload={
                        "tracked_id": int(tr["id"]),
                        "remote_chapter_id": ch.remote_id,
                        "chapter": ch.chapter,
                        "volume": ch.volume,
                        "title": ch.title,
                    },
                    message=f"Queued download: {tr['title']} ch.{ch.chapter or '?'}",
                )
                queued += 1
            checked += 1
        except Exception:
            continue
    return {"checked": checked, "queued_downloads": queued}
