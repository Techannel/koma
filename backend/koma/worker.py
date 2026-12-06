from __future__ import annotations

import gc
import json
import threading
import time

from .covers import autofetch_series_covers
from .db import db
from .downloader import check_tracked_updates, download_remote_chapter
from .library import scan_libraries
from .tagger import tagger
from .translator import translator


class BackgroundWorker:
    """Single clean background worker + periodic scheduler for scans, tagging, downloads & AI translation."""

    def __init__(self) -> None:
        self._stop = threading.Event()
        self._threads: list[threading.Thread] = []

    def start(self) -> None:
        self._stop.clear()
        # Separate lanes so scans/downloads, ONNX tagging, and AI translation never block each other
        lanes = [
            ("koma-io-worker", ("scan", "download", "fetch_covers")),
            ("koma-tag-worker", ("tag",)),
            ("koma-translate-worker", ("translate_page", "translate_chapter", "translate_series")),
        ]
        for name, kinds in lanes:
            t = threading.Thread(target=self._run_lane, args=(kinds,), name=name, daemon=True)
            t.start()
            self._threads.append(t)

        sched = threading.Thread(target=self._run_scheduler, name="koma-scheduler", daemon=True)
        sched.start()
        self._threads.append(sched)

    def stop(self) -> None:
        self._stop.set()

    def _claim_next(self, kinds: tuple[str, ...]) -> dict | None:
        placeholders = ",".join("?" for _ in kinds)
        with db.connect() as conn:
            row = conn.execute(
                f"SELECT * FROM jobs WHERE status='queued' AND kind IN ({placeholders}) "
                "ORDER BY id ASC LIMIT 1",
                kinds,
            ).fetchone()
            if not row:
                return None
            conn.execute(
                "UPDATE jobs SET status='running', updated_at=? WHERE id=?",
                (time.time(), row["id"]),
            )
            return dict(row)

    def _run_lane(self, kinds: tuple[str, ...]) -> None:
        while not self._stop.is_set():
            job = self._claim_next(kinds)
            if not job:
                self._stop.wait(1.0)
                continue
            jid = int(job["id"])
            kind = job["kind"]
            payload = json.loads(job.get("payload_json") or "{}")
            try:
                if kind == "scan":
                    scan_libraries(job_id=jid)
                elif kind == "fetch_covers":
                    autofetch_series_covers(
                        int(job["target_id"]),
                        query=payload.get("query"),
                        provider=payload.get("provider"),
                        remote_id=payload.get("remote_id"),
                        cover_url=payload.get("cover_url"),
                        job_id=jid,
                    )
                elif kind == "tag":
                    tagger.tag_series(int(job["target_id"]), job_id=jid)
                elif kind == "download":
                    download_remote_chapter(
                        int(payload["tracked_id"]),
                        str(payload["remote_chapter_id"]),
                        payload,
                        job_id=jid,
                    )
                elif kind == "translate_page":
                    translator.translate_page(
                        int(payload["chapter_id"]),
                        int(payload["page_index"]),
                        force=bool(payload.get("force", False)),
                        target_lang=payload.get("target_lang"),
                        job_id=jid,
                        wait_idle=False,
                    )
                    db.update_job(jid, status="done", progress=1.0, message="Page translated")
                elif kind == "translate_chapter":
                    translator.translate_chapter(
                        int(job["target_id"]),
                        target_lang=payload.get("target_lang"),
                        force=bool(payload.get("force", False)),
                        job_id=jid,
                    )
                elif kind == "translate_series":
                    sid = int(job["target_id"])
                    with db.connect() as conn:
                        ch_ids = [
                            int(r["id"])
                            for r in conn.execute(
                                "SELECT id FROM chapters WHERE series_id = ? ORDER BY sort_key",
                                (sid,),
                            )
                        ]
                    for i, cid in enumerate(ch_ids, 1):
                        if db.is_job_cancelled(jid):
                            break
                        db.update_job(
                            jid,
                            progress=round((i - 1) / max(1, len(ch_ids)), 3),
                            message=f"Translating chapter {i}/{len(ch_ids)}...",
                        )
                        res = translator.translate_chapter(
                            cid,
                            target_lang=payload.get("target_lang"),
                            force=bool(payload.get("force", False)),
                            job_id=jid,
                            update_job_status=False,
                        )
                        if res.get("cancelled"):
                            break
                    if not db.is_job_cancelled(jid):
                        db.update_job(jid, status="done", progress=1.0, message=f"Translated {len(ch_ids)} chapters")
            except Exception as exc:
                db.update_job(jid, status="failed", error=str(exc), message=f"Failed: {exc}")

    def _run_scheduler(self) -> None:
        last_scan = 0.0
        last_source_check = 0.0
        # Initial startup scan after 2 seconds
        self._stop.wait(2.0)
        while not self._stop.is_set():
            now = time.time()
            settings = db.get_settings()
            scan_every = max(5, int(settings.get("scan_interval_minutes", 60))) * 60
            src_every = max(15, int(settings.get("source_update_interval_minutes", 180))) * 60

            if settings.get("library_dirs") and (now - last_scan >= scan_every):
                db.enqueue_job("scan", message="Scheduled library scan")
                last_scan = now

            if settings.get("source_auto_download") and (now - last_source_check >= src_every):
                if last_source_check > 0:  # avoid hammering sources right on boot
                    try:
                        check_tracked_updates()
                    except Exception:
                        pass
                last_source_check = now

            # Free idle ONNX sessions after 5 minutes to keep RAM low on small servers
            freed_t = tagger.unload_if_idle(300.0)
            freed_d = translator.detector.unload_if_idle(300.0)
            if freed_t or freed_d:
                gc.collect()

            self._stop.wait(30.0)


worker = BackgroundWorker()
