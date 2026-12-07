from __future__ import annotations

import time
from typing import Any
from urllib.parse import urlparse

import httpx
from fastapi import APIRouter, HTTPException, Query, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel

from ..config import bootstrap
from ..covers import autofetch_series_covers, reset_series_covers, search_cover_candidates
from ..db import db
from ..library import (
    ensure_chapter_cover_thumb,
    ensure_cover_thumb,
    get_chapter_pages,
    get_page_dimensions,
    read_page_bytes,
    trim_page_margins,
)
from ..tagger import find_similar_series

router = APIRouter(prefix="/api", tags=["library"])


class CoverFetchRequest(BaseModel):
    query: str | None = None
    provider: str | None = None
    remote_id: str | None = None
    cover_url: str | None = None
    background: bool = False


class SeriesPatch(BaseModel):
    title: str | None = None
    description: str | None = None
    author: str | None = None
    status: str | None = None
    rating: str | None = None
    reader_mode: str | None = None
    reading_direction: str | None = None
    cover_offset: bool | None = None
    trim_margins: bool | None = None
    auto_translate: bool | None = None


class ProgressUpdate(BaseModel):
    read_page: int
    completed: bool | None = None


@router.get("/series")
def list_series(
    q: str = "",
    tags: str = "",
    exclude_tags: str = "",
    rating: str = "",
    sort: str = "title",
    only_continue: bool = False,
) -> dict[str, Any]:
    include_list = [t.strip().lower() for t in tags.split(",") if t.strip()]
    exclude_list = [t.strip().lower() for t in exclude_tags.split(",") if t.strip()]

    with db.connect() as conn:
        rows = [
            dict(r)
            for r in conn.execute(
                """
                SELECT s.*,
                       (SELECT MAX(c.last_read_at) FROM chapters c WHERE c.series_id = s.id) AS last_read_at,
                       (SELECT COUNT(*) FROM chapters c WHERE c.series_id = s.id AND c.completed = 1) AS completed_chapters,
                       (SELECT COALESCE(SUM(c.page_count), 0) FROM chapters c WHERE c.series_id = s.id) AS total_pages,
                       (SELECT COALESCE(SUM(CASE WHEN c.completed = 1 THEN c.page_count ELSE c.read_page END), 0)
                        FROM chapters c WHERE c.series_id = s.id) AS read_pages,
                       (SELECT COUNT(DISTINCT pt.chapter_id)
                        FROM page_translations pt JOIN chapters c ON c.id = pt.chapter_id
                        WHERE c.series_id = s.id) AS translated_chapters
                FROM series s
                """
            )
        ]

        # Attach top tags per series
        tag_map: dict[int, list[dict[str, Any]]] = {}
        for tr in conn.execute(
            """
            SELECT st.series_id, t.name, t.category, st.score
            FROM series_tags st JOIN tags t ON t.id = st.tag_id
            ORDER BY st.score DESC
            """
        ):
            tag_map.setdefault(int(tr["series_id"]), []).append(
                {"name": tr["name"], "category": tr["category"], "score": tr["score"]}
            )

    out = []
    q_low = q.strip().lower()
    for s in rows:
        sid = int(s["id"])
        stags = tag_map.get(sid, [])
        tag_names = {t["name"].lower() for t in stags}

        if q_low:
            if q_low not in s["title"].lower() and q_low not in (s.get("author") or "").lower() and not any(q_low in tn for tn in tag_names):
                continue
        if rating and (s.get("rating") or "general") != rating:
            continue
        if include_list and not all(t in tag_names for t in include_list):
            continue
        if exclude_list and any(t in tag_names for t in exclude_list):
            continue
        if only_continue and not s.get("last_read_at"):
            continue

        s["tags"] = stags[:12]
        s["cover_offset"] = None if s["cover_offset"] is None else bool(s["cover_offset"])
        s["trim_margins"] = bool(s.get("trim_margins"))
        s["auto_translate"] = bool(s.get("auto_translate"))
        out.append(s)

    if sort == "recent":
        out.sort(key=lambda x: (x.get("last_read_at") or 0.0, x["added_at"]), reverse=True)
    elif sort == "added":
        out.sort(key=lambda x: x["added_at"], reverse=True)
    elif sort == "chapters":
        out.sort(key=lambda x: x["chapter_count"], reverse=True)
    else:
        out.sort(key=lambda x: x["sort_title"])

    return {"items": out, "total": len(out)}


@router.get("/series/{series_id}")
def get_series(series_id: int) -> dict[str, Any]:
    with db.connect() as conn:
        srow = conn.execute("SELECT * FROM series WHERE id = ?", (series_id,)).fetchone()
        if not srow:
            raise HTTPException(404, "Series not found")
        series = dict(srow)
        series["cover_offset"] = None if series["cover_offset"] is None else bool(series["cover_offset"])
        series["trim_margins"] = bool(series.get("trim_margins"))
        series["auto_translate"] = bool(series.get("auto_translate"))

        chapters = [
            dict(r)
            for r in conn.execute(
                """
                SELECT c.*,
                       (SELECT COUNT(*) FROM page_translations pt WHERE pt.chapter_id = c.id) AS translated_pages
                FROM chapters c
                WHERE c.series_id = ?
                ORDER BY c.sort_key
                """,
                (series_id,),
            )
        ]
        tags = [
            dict(r)
            for r in conn.execute(
                """
                SELECT t.name, t.category, st.score, st.source
                FROM series_tags st JOIN tags t ON t.id = st.tag_id
                WHERE st.series_id = ?
                ORDER BY st.score DESC
                """,
                (series_id,),
            )
        ]

    similar = find_similar_series(series_id, limit=8)
    return {
        "series": series,
        "chapters": chapters,
        "tags": tags,
        "similar": similar,
    }


@router.patch("/series/{series_id}")
def update_series(series_id: int, patch: SeriesPatch) -> dict[str, Any]:
    data = patch.model_dump(exclude_unset=True)
    if not data:
        return get_series(series_id)
    if "cover_offset" in data and data["cover_offset"] is not None:
        data["cover_offset"] = 1 if data["cover_offset"] else 0
    if "trim_margins" in data and data["trim_margins"] is not None:
        data["trim_margins"] = 1 if data["trim_margins"] else 0
    if "auto_translate" in data and data["auto_translate"] is not None:
        data["auto_translate"] = 1 if data["auto_translate"] else 0

    cols = ", ".join(f"{k} = ?" for k in data.keys())
    vals = list(data.values()) + [time.time(), series_id]
    with db.connect() as conn:
        cur = conn.execute(f"UPDATE series SET {cols}, updated_at = ? WHERE id = ?", vals)
        if cur.rowcount == 0:
            raise HTTPException(404, "Series not found")
    return get_series(series_id)


@router.get("/series/{series_id}/cover")
def get_series_cover(series_id: int):
    thumb = bootstrap.thumbs_dir / f"series_{series_id}.webp"
    if thumb.exists():
        return FileResponse(thumb, media_type="image/webp", headers={"Cache-Control": "public, max-age=86400"})
    with db.connect() as conn:
        row = conn.execute(
            "SELECT c.path, c.mtime FROM series s JOIN chapters c ON c.id = s.cover_chapter_id WHERE s.id = ?",
            (series_id,),
        ).fetchone()
    if not row:
        raise HTTPException(404, "Cover not found")
    built = ensure_cover_thumb(series_id, row["path"], float(row["mtime"]))
    if not built:
        raise HTTPException(404, "Could not generate cover")
    return FileResponse(built, media_type="image/webp", headers={"Cache-Control": "public, max-age=86400"})


@router.get("/chapters/{chapter_id}/cover")
def get_chapter_cover(chapter_id: int):
    custom = bootstrap.thumbs_dir / f"chapter_{chapter_id}.webp"
    if custom.exists() and custom.stat().st_size > 100:
        return FileResponse(custom, media_type="image/webp", headers={"Cache-Control": "public, max-age=86400"})
    with db.connect() as conn:
        row = conn.execute("SELECT path, mtime FROM chapters WHERE id = ?", (chapter_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Chapter not found")
    built = ensure_chapter_cover_thumb(chapter_id, row["path"], float(row["mtime"]))
    if not built:
        raise HTTPException(404, "Could not generate chapter cover")
    return FileResponse(built, media_type="image/webp", headers={"Cache-Control": "public, max-age=86400"})


@router.get("/series/{series_id}/remote-covers")
def get_remote_covers(series_id: int, q: str = "") -> dict[str, Any]:
    with db.connect() as conn:
        row = conn.execute("SELECT title FROM series WHERE id = ?", (series_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Series not found")
    query = q.strip() or str(row["title"])
    try:
        candidates = search_cover_candidates(query, include_volumes_for_top=True)
        return {"query": query, "candidates": candidates}
    except Exception as exc:
        raise HTTPException(502, f"Cover lookup failed: {exc}")


@router.post("/series/{series_id}/fetch-covers")
def fetch_series_covers(series_id: int, body: CoverFetchRequest | None = None) -> dict[str, Any]:
    req = body or CoverFetchRequest()
    with db.connect() as conn:
        row = conn.execute("SELECT title FROM series WHERE id = ?", (series_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Series not found")
    if req.background:
        jid = db.enqueue_job(
            "fetch_covers",
            target_id=series_id,
            payload=req.model_dump(exclude_none=True),
            message=f"Fetch covers: {row['title']}",
        )
        return {"job_id": jid, "queued": True}
    try:
        return autofetch_series_covers(
            series_id,
            query=req.query,
            provider=req.provider,
            remote_id=req.remote_id,
            cover_url=req.cover_url,
        )
    except Exception as exc:
        raise HTTPException(502, f"Cover fetch failed: {exc}")


@router.delete("/series/{series_id}/cover")
def delete_series_cover(series_id: int) -> dict[str, Any]:
    return reset_series_covers(series_id)


@router.post("/covers/fetch-all")
def enqueue_fetch_all_covers() -> dict[str, Any]:
    with db.connect() as conn:
        rows = list(conn.execute("SELECT id, title FROM series WHERE chapter_count > 0 ORDER BY sort_title"))
    jids = [
        db.enqueue_job("fetch_covers", target_id=int(r["id"]), message=f"Fetch covers: {r['title']}")
        for r in rows
    ]
    return {"queued": len(jids), "job_ids": jids}


_PROXY_ALLOWED_HOSTS = {
    "uploads.mangadex.org",
    "mangadex.org",
    "s4.anilist.co",
    "cdn.myanimelist.net",
}


@router.get("/proxy/image")
def proxy_remote_image(url: str = Query(..., min_length=8)):
    """Safe allowlisted image proxy to avoid browser hotlink/Referer blocks on manga cover CDNs."""
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or (parsed.hostname or "").lower() not in _PROXY_ALLOWED_HOSTS:
        raise HTTPException(400, "Image host not allowed")
    headers = {"User-Agent": "Koma/0.1 (self-hosted manga reader)"}
    if (parsed.hostname or "").lower().endswith("mangadex.org"):
        headers["Referer"] = "https://mangadex.org/"
    try:
        r = httpx.get(url, headers=headers, timeout=15.0, follow_redirects=True)
        r.raise_for_status()
    except Exception as exc:
        raise HTTPException(502, f"Upstream image error: {exc}")
    ctype = r.headers.get("content-type", "image/jpeg").split(";")[0].strip()
    if not ctype.startswith("image/"):
        raise HTTPException(502, "Upstream did not return an image")
    return Response(
        content=r.content,
        media_type=ctype,
        headers={"Cache-Control": "public, max-age=86400"},
    )


@router.get("/chapters/{chapter_id}")
def get_chapter_meta(chapter_id: int) -> dict[str, Any]:
    with db.connect() as conn:
        ch = conn.execute("SELECT * FROM chapters WHERE id = ?", (chapter_id,)).fetchone()
        if not ch:
            raise HTTPException(404, "Chapter not found")
        ch_dict = dict(ch)
        srow = conn.execute("SELECT * FROM series WHERE id = ?", (ch["series_id"],)).fetchone()
        series = dict(srow) if srow else {}
        series["cover_offset"] = None if series.get("cover_offset") is None else bool(series["cover_offset"])
        series["trim_margins"] = bool(series.get("trim_margins"))

        siblings = list(
            conn.execute(
                "SELECT id, title, page_count FROM chapters WHERE series_id = ? ORDER BY sort_key",
                (ch["series_id"],),
            )
        )
        translated_pages = [
            int(r["page_index"])
            for r in conn.execute(
                "SELECT DISTINCT page_index FROM page_translations WHERE chapter_id = ?",
                (chapter_id,),
            )
        ]

    idx = next((i for i, r in enumerate(siblings) if int(r["id"]) == chapter_id), -1)
    prev_id = int(siblings[idx - 1]["id"]) if idx > 0 else None
    next_id = int(siblings[idx + 1]["id"]) if idx >= 0 and idx + 1 < len(siblings) else None
    dims = get_page_dimensions(ch_dict["path"], float(ch_dict["mtime"]))

    return {
        "chapter": ch_dict,
        "series": series,
        "pages": dims,
        "translated_pages": translated_pages,
        "prev_chapter_id": prev_id,
        "next_chapter_id": next_id,
        "chapter_index": idx,
        "total_chapters": len(siblings),
    }


@router.get("/chapters/{chapter_id}/pages/{page_index}")
def get_chapter_page(chapter_id: int, page_index: int, trim: bool = False):
    with db.connect() as conn:
        ch = conn.execute("SELECT path, mtime FROM chapters WHERE id = ?", (chapter_id,)).fetchone()
    if not ch:
        raise HTTPException(404, "Chapter not found")
    try:
        data, mime = read_page_bytes(ch["path"], page_index, float(ch["mtime"]))
    except IndexError:
        raise HTTPException(404, "Page out of range")
    if trim:
        data, mime = trim_page_margins(data, mime)
    return Response(
        content=data,
        media_type=mime,
        headers={"Cache-Control": "public, max-age=604800, immutable"},
    )


@router.post("/chapters/{chapter_id}/progress")
def save_progress(chapter_id: int, body: ProgressUpdate) -> dict[str, Any]:
    now = time.time()
    with db.connect() as conn:
        ch = conn.execute("SELECT page_count FROM chapters WHERE id = ?", (chapter_id,)).fetchone()
        if not ch:
            raise HTTPException(404, "Chapter not found")
        pcount = int(ch["page_count"])
        rp = max(0, min(max(0, pcount - 1), body.read_page))
        comp = body.completed if body.completed is not None else (pcount > 0 and rp >= pcount - 1)
        conn.execute(
            "UPDATE chapters SET read_page = ?, completed = ?, last_read_at = ? WHERE id = ?",
            (rp, 1 if comp else 0, now, chapter_id),
        )
    return {"ok": True, "read_page": rp, "completed": comp}


@router.get("/tags")
def list_tags(limit: int = Query(120, ge=1, le=500), q: str = "") -> dict[str, Any]:
    with db.connect() as conn:
        if q.strip():
            rows = conn.execute(
                """
                SELECT t.name, t.category, COUNT(st.series_id) AS count
                FROM tags t JOIN series_tags st ON st.tag_id = t.id
                WHERE LOWER(t.name) LIKE ?
                GROUP BY t.id
                ORDER BY count DESC, t.name ASC
                LIMIT ?
                """,
                (f"%{q.strip().lower()}%", limit),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT t.name, t.category, COUNT(st.series_id) AS count
                FROM tags t JOIN series_tags st ON st.tag_id = t.id
                GROUP BY t.id
                ORDER BY count DESC, t.name ASC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
    return {"tags": [dict(r) for r in rows]}


@router.post("/series/{series_id}/tag")
def enqueue_tag_series(series_id: int) -> dict[str, Any]:
    with db.connect() as conn:
        row = conn.execute("SELECT title FROM series WHERE id = ?", (series_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Series not found")
    jid = db.enqueue_job("tag", target_id=series_id, message=f"ONNX tag: {row['title']}")
    return {"job_id": jid}


@router.post("/tags/scan-all")
def enqueue_tag_all(only_untagged: bool = True) -> dict[str, Any]:
    with db.connect() as conn:
        if only_untagged:
            rows = list(
                conn.execute(
                    "SELECT id, title FROM series WHERE tagged_at IS NULL AND chapter_count > 0 ORDER BY sort_title"
                )
            )
        else:
            rows = list(
                conn.execute("SELECT id, title FROM series WHERE chapter_count > 0 ORDER BY sort_title")
            )
    jids = [db.enqueue_job("tag", target_id=int(r["id"]), message=f"ONNX tag: {r['title']}") for r in rows]
    return {"queued": len(jids), "job_ids": jids}
