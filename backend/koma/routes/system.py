from __future__ import annotations

import time
from typing import Any

import httpx
from fastapi import APIRouter

from .. import __version__
from ..db import db

router = APIRouter(prefix="/api", tags=["system"])


@router.get("/health")
def health() -> dict[str, Any]:
    with db.connect() as conn:
        n_series = conn.execute("SELECT COUNT(*) FROM series").fetchone()[0]
        n_chapters = conn.execute("SELECT COUNT(*) FROM chapters").fetchone()[0]
        n_active_jobs = conn.execute(
            "SELECT COUNT(*) FROM jobs WHERE status IN ('queued', 'running')"
        ).fetchone()[0]
    return {
        "status": "ok",
        "version": __version__,
        "series": n_series,
        "chapters": n_chapters,
        "active_jobs": n_active_jobs,
    }


@router.get("/settings")
def get_settings() -> dict[str, Any]:
    return db.get_settings()


@router.put("/settings")
def put_settings(patch: dict[str, Any]) -> dict[str, Any]:
    return db.update_settings(patch)


@router.post("/settings/test-llm")
def test_llm(body: dict[str, Any]) -> dict[str, Any]:
    base = str(body.get("translate_api_base") or db.get_settings().get("translate_api_base") or "").strip()
    key = str(body.get("translate_api_key") or db.get_settings().get("translate_api_key") or "").strip()
    if not base:
        return {"ok": False, "error": "No API base URL provided"}
    try:
        headers = {"Authorization": f"Bearer {key}"} if key else {}
        r = httpx.get(f"{base.rstrip('/')}/models", headers=headers, timeout=8.0)
        r.raise_for_status()
        data = r.json()
        models = [m.get("id") for m in (data.get("data") or data.get("models") or []) if m.get("id")]
        return {"ok": True, "models": models}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


@router.post("/library/scan")
def trigger_scan() -> dict[str, Any]:
    jid = db.enqueue_job("scan", message="Manual library scan")
    return {"job_id": jid}


@router.get("/jobs")
def list_jobs(limit: int = 80) -> dict[str, Any]:
    with db.connect() as conn:
        rows = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM jobs ORDER BY CASE status WHEN 'running' THEN 0 WHEN 'queued' THEN 1 ELSE 2 END, id DESC LIMIT ?",
                (limit,),
            )
        ]
    return {"jobs": rows}


@router.post("/jobs/{job_id}/cancel")
def cancel_job(job_id: int) -> dict[str, Any]:
    db.update_job(job_id, status="cancelled", message="Cancelled by user")
    return {"ok": True}


@router.delete("/jobs/completed")
def clear_completed_jobs() -> dict[str, Any]:
    with db.connect() as conn:
        conn.execute("DELETE FROM jobs WHERE status IN ('done', 'failed', 'cancelled')")
    return {"ok": True}
