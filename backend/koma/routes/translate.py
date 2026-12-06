from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from ..db import db
from ..translator import translator

router = APIRouter(prefix="/api/translate", tags=["translate"])


class TranslatePageRequest(BaseModel):
    force: bool = False
    target_lang: str | None = None


class TranslateBatchRequest(BaseModel):
    force: bool = False
    target_lang: str | None = None


@router.get("/chapters/{chapter_id}/pages/{page_index}")
def get_cached_translation(chapter_id: int, page_index: int, target_lang: str | None = None) -> dict[str, Any]:
    settings = db.get_settings()
    lang = (target_lang or settings.get("translate_target_lang") or "English").strip()
    with db.connect() as conn:
        row = conn.execute(
            "SELECT model, bubbles_json, created_at FROM page_translations "
            "WHERE chapter_id=? AND page_index=? AND target_lang=?",
            (chapter_id, page_index, lang),
        ).fetchone()
    if not row:
        return {"exists": False, "chapter_id": chapter_id, "page_index": page_index, "target_lang": lang, "bubbles": []}
    return {
        "exists": True,
        "chapter_id": chapter_id,
        "page_index": page_index,
        "target_lang": lang,
        "model": row["model"],
        "bubbles": json.loads(row["bubbles_json"]),
        "created_at": row["created_at"],
    }


@router.post("/chapters/{chapter_id}/pages/{page_index}")
def translate_single_page(chapter_id: int, page_index: int, body: TranslatePageRequest | None = None) -> dict[str, Any]:
    req = body or TranslatePageRequest()
    try:
        res = translator.translate_page(
            chapter_id,
            page_index,
            force=req.force,
            target_lang=req.target_lang,
            wait_idle=False,
        )
        return {"exists": True, **res}
    except Exception as exc:
        raise HTTPException(502, str(exc))


@router.post("/chapters/{chapter_id}/queue")
def queue_translate_chapter(chapter_id: int, body: TranslateBatchRequest | None = None) -> dict[str, Any]:
    req = body or TranslateBatchRequest()
    with db.connect() as conn:
        row = conn.execute(
            "SELECT c.title, s.title AS stitle FROM chapters c JOIN series s ON s.id = c.series_id WHERE c.id = ?",
            (chapter_id,),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Chapter not found")
    jid = db.enqueue_job(
        "translate_chapter",
        target_id=chapter_id,
        payload={"force": req.force, "target_lang": req.target_lang},
        message=f"Translate chapter: {row['stitle']} — {row['title']}",
    )
    return {"job_id": jid}


@router.post("/series/{series_id}/queue")
def queue_translate_series(series_id: int, body: TranslateBatchRequest | None = None) -> dict[str, Any]:
    req = body or TranslateBatchRequest()
    with db.connect() as conn:
        row = conn.execute("SELECT title FROM series WHERE id = ?", (series_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Series not found")
    jid = db.enqueue_job(
        "translate_series",
        target_id=series_id,
        payload={"force": req.force, "target_lang": req.target_lang},
        message=f"Translate series: {row['title']}",
    )
    return {"job_id": jid}
