from __future__ import annotations

import time
from dataclasses import asdict
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from ..db import db
from ..downloader import check_tracked_updates
from ..sources import get_source, list_sources

router = APIRouter(prefix="/api/sources", tags=["sources"])


class TrackRequest(BaseModel):
    source_id: str
    remote_id: str
    lang: str = "en"
    auto_download: bool = True
    download_now: bool = True


@router.get("")
def get_sources() -> dict[str, Any]:
    return {"sources": list_sources()}


@router.get("/{source_id}/tags")
def get_source_tags(source_id: str) -> dict[str, Any]:
    try:
        src = get_source(source_id)
    except KeyError as e:
        raise HTTPException(404, str(e))
    try:
        return {"tags": src.get_tags()}
    except Exception as exc:
        raise HTTPException(502, f"Source error: {exc}")


@router.get("/{source_id}/search")
def search_source(
    source_id: str,
    q: str = "",
    tags: str = "",
    exclude_tags: str = "",
    ratings: str = "",
    status: str = "",
    sort: str = "",
    limit: int = 24,
    offset: int = 0,
) -> dict[str, Any]:
    try:
        src = get_source(source_id)
    except KeyError as e:
        raise HTTPException(404, str(e))
    inc = [t.strip() for t in tags.split(",") if t.strip()]
    exc = [t.strip() for t in exclude_tags.split(",") if t.strip()]
    rat = [r.strip() for r in ratings.split(",") if r.strip()]
    try:
        has_filters = bool(q.strip() or inc or exc or rat or status.strip() or sort.strip())
        if has_filters:
            items = src.search(
                q,
                limit=limit,
                offset=offset,
                included_tags=inc or None,
                excluded_tags=exc or None,
                content_ratings=rat or None,
                status=status.strip() or None,
                sort=sort.strip() or None,
            )
        else:
            items = src.get_popular(limit=limit, offset=offset)
        return {"items": [asdict(x) for x in items]}
    except Exception as exc:
        raise HTTPException(502, f"Source error: {exc}")


@router.get("/{source_id}/series/{remote_id}")
def get_remote_series(source_id: str, remote_id: str, lang: str = "en") -> dict[str, Any]:
    try:
        src = get_source(source_id)
        series = src.get_series(remote_id)
        chapters = src.get_chapters(remote_id, lang=lang)
        return {
            "series": asdict(series),
            "chapters": [asdict(c) for c in chapters],
        }
    except KeyError as e:
        raise HTTPException(404, str(e))
    except Exception as exc:
        raise HTTPException(502, f"Source error: {exc}")


@router.get("/tracked/list")
def list_tracked() -> dict[str, Any]:
    with db.connect() as conn:
        rows = [
            dict(r)
            for r in conn.execute(
                """
                SELECT ts.*,
                       (SELECT COUNT(*) FROM downloaded_remote_chapters d WHERE d.tracked_id = ts.id) AS downloaded_count
                FROM tracked_sources ts
                ORDER BY ts.created_at DESC
                """
            )
        ]
    return {"items": rows}


@router.post("/tracked")
def track_series(body: TrackRequest) -> dict[str, Any]:
    try:
        src = get_source(body.source_id)
        remote = src.get_series(body.remote_id)
    except Exception as exc:
        raise HTTPException(502, f"Could not fetch remote series: {exc}")

    now = time.time()
    with db.connect() as conn:
        conn.execute(
            """
            INSERT INTO tracked_sources(source_id, remote_id, title, cover_url, description, lang, auto_download, created_at)
            VALUES(?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(source_id, remote_id, lang) DO UPDATE SET
                title=excluded.title, cover_url=excluded.cover_url, auto_download=excluded.auto_download
            """,
            (
                body.source_id,
                body.remote_id,
                remote.title,
                remote.cover_url,
                remote.description,
                body.lang,
                1 if body.auto_download else 0,
                now,
            ),
        )
        tid = int(
            conn.execute(
                "SELECT id FROM tracked_sources WHERE source_id=? AND remote_id=? AND lang=?",
                (body.source_id, body.remote_id, body.lang),
            ).fetchone()[0]
        )

    queued = 0
    if body.download_now:
        res = check_tracked_updates(tracked_id=tid)
        queued = res["queued_downloads"]
    return {"tracked_id": tid, "title": remote.title, "queued_downloads": queued}


@router.delete("/tracked/{tracked_id}")
def untrack_series(tracked_id: int) -> dict[str, Any]:
    with db.connect() as conn:
        conn.execute("DELETE FROM tracked_sources WHERE id = ?", (tracked_id,))
    return {"ok": True}


@router.post("/tracked/check")
def check_all_tracked(tracked_id: int | None = None) -> dict[str, Any]:
    return check_tracked_updates(tracked_id=tracked_id)
