from __future__ import annotations

import csv
import io
import math
import threading
import time
from collections import defaultdict
from pathlib import Path
from typing import Any

import httpx
import numpy as np
from PIL import Image, ImageOps

from .config import bootstrap
from .db import db
from .library import get_chapter_pages, read_page_bytes

RATING_NAMES = {"general", "sensitive", "questionable", "explicit"}
CATEGORY_MAP = {"0": "general", "4": "character", "9": "rating"}


class OnnxTagger:
    """Universal WD14 / WD-v3 ONNX manga & anime tag classifier."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._session: Any = None
        self._input_name: str = ""
        self._input_size: int = 448
        self._tags: list[tuple[str, str]] = []  # (name, category)
        self._loaded_key: tuple[str, str, str] | None = None
        self._last_used: float = 0.0

    def unload_if_idle(self, idle_seconds: float = 300.0) -> bool:
        with self._lock:
            if self._session is not None and (time.time() - self._last_used) >= idle_seconds:
                self._session = None
                self._loaded_key = None
                return True
        return False

    def _download_hf_file(self, repo: str, filename: str, dest: Path) -> Path:
        if dest.exists() and dest.stat().st_size > 1000:
            return dest
        dest.parent.mkdir(parents=True, exist_ok=True)
        url = f"https://huggingface.co/{repo}/resolve/main/{filename}"
        tmp = dest.with_suffix(dest.suffix + ".part")
        with httpx.stream("GET", url, follow_redirects=True, timeout=300.0) as r:
            r.raise_for_status()
            with open(tmp, "wb") as fp:
                for chunk in r.iter_bytes(chunk_size=1024 * 1024):
                    fp.write(chunk)
        tmp.replace(dest)
        return dest

    def _ensure_loaded(self, settings: dict[str, Any], job_id: int | None = None) -> None:
        repo = (settings.get("tagger_repo") or "SmilingWolf/wd-vit-tagger-v3").strip()
        custom_model = (settings.get("tagger_model_path") or "").strip()
        custom_tags = (settings.get("tagger_tags_path") or "").strip()
        key = (repo, custom_model, custom_tags)

        with self._lock:
            if self._session is not None and self._loaded_key == key:
                return

            if custom_model and custom_tags:
                model_path = Path(custom_model)
                tags_path = Path(custom_tags)
            else:
                slug = repo.replace("/", "__")
                mdir = bootstrap.models_dir / slug
                model_path = mdir / "model.onnx"
                tags_path = mdir / "selected_tags.csv"
                if not model_path.exists() or not tags_path.exists():
                    if job_id:
                        db.update_job(job_id, message=f"Downloading ONNX tagger ({repo})...")
                    self._download_hf_file(repo, "selected_tags.csv", tags_path)
                    self._download_hf_file(repo, "model.onnx", model_path)

            tags: list[tuple[str, str]] = []
            with open(tags_path, "r", encoding="utf-8") as fp:
                reader = csv.DictReader(fp)
                for row in reader:
                    name = (row.get("name") or "").strip().replace("_", " ")
                    cat = CATEGORY_MAP.get(str(row.get("category", "0")).strip(), "general")
                    tags.append((name, cat))

            import onnxruntime as ort

            avail = ort.get_available_providers()
            providers = [p for p in ("CUDAExecutionProvider", "CPUExecutionProvider") if p in avail]
            if not providers:
                providers = ["CPUExecutionProvider"]

            opts = ort.SessionOptions()
            opts.intra_op_num_threads = max(1, min(4, (os.cpu_count() or 2)))
            opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL

            self._session = ort.InferenceSession(str(model_path), sess_options=opts, providers=providers)
            inp = self._session.get_inputs()[0]
            self._input_name = inp.name
            # WD-v3 input is NHWC [batch, 448, 448, 3] (BGR float32)
            shape = inp.shape
            if len(shape) == 4 and isinstance(shape[1], int) and shape[1] > 16:
                self._input_size = int(shape[1])
            elif len(shape) == 4 and isinstance(shape[2], int) and shape[2] > 16:
                self._input_size = int(shape[2])
            else:
                self._input_size = 448
            self._tags = tags
            self._loaded_key = key

    def _preprocess(self, img_bytes: bytes) -> np.ndarray:
        size = self._input_size
        with Image.open(io.BytesIO(img_bytes)) as im:
            im = ImageOps.exif_transpose(im)
            if im.mode != "RGBA":
                im = im.convert("RGBA")
            canvas = Image.new("RGBA", im.size, (255, 255, 255, 255))
            canvas.alpha_composite(im)
            im = canvas.convert("RGB")
            # Pad to square (WD14 / WD-v3 standard)
            w, h = im.size
            m = max(w, h)
            sq = Image.new("RGB", (m, m), (255, 255, 255))
            sq.paste(im, ((m - w) // 2, (m - h) // 2))
            if m != size:
                sq = sq.resize((size, size), Image.Resampling.BICUBIC)
            arr = np.asarray(sq, dtype=np.float32)
            # RGB -> BGR (WD-v3 expects BGR 0..255 float32 NHWC)
            arr = arr[:, :, ::-1]
            return np.expand_dims(arr, axis=0)

    def predict_image(self, img_bytes: bytes, settings: dict[str, Any], job_id: int | None = None) -> tuple[dict[str, float], dict[str, tuple[float, str]]]:
        self._ensure_loaded(settings, job_id=job_id)
        x = self._preprocess(img_bytes)
        with self._lock:
            self._last_used = time.time()
            out = self._session.run(None, {self._input_name: x})[0][0]
        ratings: dict[str, float] = {}
        tags: dict[str, tuple[float, str]] = {}
        for idx, score in enumerate(out):
            if idx >= len(self._tags):
                break
            name, cat = self._tags[idx]
            sc = float(score)
            if cat == "rating" or name in RATING_NAMES:
                ratings[name] = sc
            else:
                tags[name] = (sc, cat)
        return ratings, tags

    def tag_series(self, series_id: int, job_id: int | None = None) -> dict[str, Any]:
        settings = db.get_settings()
        if not settings.get("tagger_enabled", True):
            raise RuntimeError("ONNX tagger is disabled in Settings")

        threshold = float(settings.get("tagger_threshold", 0.35))
        sample_pages = max(1, min(40, int(settings.get("tagger_sample_pages", 12))))

        if job_id:
            db.update_job(job_id, status="running", progress=0.05, message="Loading ONNX tagger...")
        self._ensure_loaded(settings, job_id=job_id)

        with db.connect() as conn:
            srow = conn.execute("SELECT id, title FROM series WHERE id = ?", (series_id,)).fetchone()
            if not srow:
                raise RuntimeError(f"Series {series_id} not found")
            stitle = srow["title"]
            chapters = list(
                conn.execute(
                    "SELECT id, path, mtime, page_count FROM chapters WHERE series_id = ? ORDER BY sort_key",
                    (series_id,),
                )
            )

        if not chapters:
            raise RuntimeError("Series has no chapters")

        # Build stratified multi-volume sample spanning Volume 1 -> Last Volume
        # so later-volume developments & explicit/ecchi scenes are caught too.
        valid_chapters: list[tuple[str, float, int]] = []
        for ch in chapters:
            cpath = ch["path"]
            cmtime = float(ch["mtime"])
            pc = int(ch["page_count"]) or len(get_chapter_pages(cpath, cmtime))
            if pc > 0:
                valid_chapters.append((cpath, cmtime, pc))

        if not valid_chapters:
            raise RuntimeError("Series has no readable pages")

        targets: list[tuple[str, float, int]] = []
        seen_targets: set[tuple[str, int]] = set()

        def _add_target(cpath: str, cmtime: float, pidx: int) -> None:
            key = (cpath, pidx)
            if key not in seen_targets:
                seen_targets.add(key)
                targets.append((cpath, cmtime, pidx))

        # Always anchor with Volume 1 cover (page 0)
        _add_target(valid_chapters[0][0], valid_chapters[0][1], 0)
        remaining = max(0, sample_pages - 1)

        if remaining > 0:
            n_ch = len(valid_chapters)
            # Pick up to min(n_ch, max(2, remaining // 2)) evenly spaced volumes across the entire series
            if n_ch == 1:
                chosen_vols = valid_chapters
            else:
                vol_slots = min(n_ch, max(2, min(remaining, max(2, (remaining + 1) // 2))))
                if vol_slots >= n_ch:
                    chosen_vols = valid_chapters
                else:
                    vol_idxs = sorted(
                        {int(round(k * (n_ch - 1) / (vol_slots - 1))) for k in range(vol_slots)}
                    )
                    chosen_vols = [valid_chapters[vi] for vi in vol_idxs]

            # Distribute remaining page budget evenly across all chosen volumes
            n_vols = len(chosen_vols)
            base_per_vol = remaining // n_vols
            extra = remaining % n_vols

            for vi, (cpath, cmtime, pc) in enumerate(chosen_vols):
                quota = base_per_vol + (1 if vi < extra else 0)
                if quota <= 0:
                    continue
                if pc <= 2:
                    for pi in range(pc):
                        if quota <= 0:
                            break
                        _add_target(cpath, cmtime, pi)
                        quota -= 1
                    continue
                # Sample interior story pages (~15%..88%) to avoid blank title pages / colophons
                start_p = 1 if pc <= 12 else max(2, int(pc * 0.14))
                end_p = pc - 1 if pc <= 12 else max(start_p, int(pc * 0.88))
                span = max(1, end_p - start_p)
                if quota == 1:
                    _add_target(cpath, cmtime, start_p + span // 2)
                else:
                    for k in range(quota):
                        pi = start_p + int(round(k * span / max(1, quota - 1)))
                        pi = max(0, min(pc - 1, pi))
                        _add_target(cpath, cmtime, pi)

        rating_acc: dict[str, list[float]] = defaultdict(list)
        tag_scores: dict[str, list[float]] = defaultdict(list)
        tag_cats: dict[str, str] = {}

        for i, (cpath, mtime, pidx) in enumerate(targets, 1):
            if db.is_job_cancelled(job_id):
                return {"series_id": series_id, "cancelled": True}
            if job_id:
                db.update_job(
                    job_id,
                    progress=round(0.1 + 0.85 * (i / max(1, len(targets))), 3),
                    message=f"Tagging {stitle} ({i}/{len(targets)} pages)...",
                )
            try:
                raw, _ = read_page_bytes(cpath, pidx, mtime)
                ratings, tags = self.predict_image(raw, settings)
                for rk, rv in ratings.items():
                    rating_acc[rk].append(rv)
                for tk, (tv, tcat) in tags.items():
                    if tv >= threshold * 0.7:
                        tag_scores[tk].append(tv)
                        tag_cats[tk] = tcat
            except Exception:
                continue

        # Aggregate: keep tags that either score high on cover or appear consistently across pages
        n_samples = max(1, len(targets))
        final_tags: list[tuple[str, str, float]] = []
        for tname, scores in tag_scores.items():
            # Blend mean across all samples and max score so cover/genre tags & recurring motifs both surface
            avg_all = sum(scores) / n_samples
            mx = max(scores)
            blended = 0.65 * avg_all + 0.35 * mx
            if blended >= threshold or (len(scores) >= 2 and avg_all >= threshold * 0.7):
                final_tags.append((tname, tag_cats.get(tname, "general"), round(min(1.0, blended), 4)))

        final_tags.sort(key=lambda x: x[2], reverse=True)
        final_tags = final_tags[:40]

        # Determine series rating (use 75th percentile / max for explicit/questionable sensitivity)
        rating = "general"
        if rating_acc:
            def _rscore(k: str) -> float:
                vals = rating_acc.get(k, [])
                return max(vals) if vals else 0.0

            if _rscore("explicit") >= 0.45:
                rating = "explicit"
            elif _rscore("questionable") >= 0.45:
                rating = "questionable"
            elif _rscore("sensitive") >= 0.50:
                rating = "sensitive"
            else:
                rating = "general"

        now = time.time()
        with db.connect() as conn:
            conn.execute(
                "DELETE FROM series_tags WHERE series_id = ? AND source = 'onnx'",
                (series_id,),
            )
            for tname, tcat, sc in final_tags:
                conn.execute(
                    "INSERT INTO tags(name, category) VALUES(?, ?) "
                    "ON CONFLICT(name) DO UPDATE SET category=excluded.category",
                    (tname, tcat),
                )
                tid = conn.execute("SELECT id FROM tags WHERE name = ?", (tname,)).fetchone()[0]
                conn.execute(
                    "INSERT INTO series_tags(series_id, tag_id, score, source) VALUES(?, ?, ?, 'onnx') "
                    "ON CONFLICT(series_id, tag_id) DO UPDATE SET score=excluded.score, source='onnx'",
                    (series_id, tid, sc),
                )
            conn.execute(
                "UPDATE series SET rating = ?, tagged_at = ? WHERE id = ?",
                (rating, now, series_id),
            )

        if job_id:
            db.update_job(
                job_id,
                status="done",
                progress=1.0,
                message=f"Tagged {stitle}: {len(final_tags)} tags ({rating})",
            )
        return {"series_id": series_id, "rating": rating, "tag_count": len(final_tags)}


def find_similar_series(series_id: int, limit: int = 8) -> list[dict[str, Any]]:
    """Cosine similarity on ONNX tag vectors across the library."""
    with db.connect() as conn:
        base_rows = list(
            conn.execute(
                "SELECT tag_id, score FROM series_tags WHERE series_id = ?", (series_id,)
            )
        )
        if not base_rows:
            return []
        base = {int(r["tag_id"]): float(r["score"]) for r in base_rows}
        base_norm = math.sqrt(sum(v * v for v in base.values())) or 1.0

        other_vecs: dict[int, dict[int, float]] = defaultdict(dict)
        for r in conn.execute(
            "SELECT series_id, tag_id, score FROM series_tags WHERE series_id != ?",
            (series_id,),
        ):
            other_vecs[int(r["series_id"])][int(r["tag_id"])] = float(r["score"])

        scored: list[tuple[int, float]] = []
        for sid, vec in other_vecs.items():
            dot = sum(base[tid] * sc for tid, sc in vec.items() if tid in base)
            if dot <= 0:
                continue
            onorm = math.sqrt(sum(v * v for v in vec.values())) or 1.0
            scored.append((sid, dot / (base_norm * onorm)))

        scored.sort(key=lambda x: x[1], reverse=True)
        top_ids = [sid for sid, _ in scored[:limit]]
        sim_map = dict(scored[:limit])
        if not top_ids:
            return []

        placeholders = ",".join("?" for _ in top_ids)
        rows = {
            int(r["id"]): dict(r)
            for r in conn.execute(
                f"SELECT id, title, chapter_count, rating FROM series WHERE id IN ({placeholders})",
                top_ids,
            )
        }
        return [
            {**rows[sid], "similarity": round(sim_map[sid], 3)}
            for sid in top_ids
            if sid in rows
        ]


import os  # noqa: E402

tagger = OnnxTagger()
