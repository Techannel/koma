from __future__ import annotations

import base64
import io
import json
import os
import re
import threading
import time
from pathlib import Path
from typing import Any

import httpx
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

from .config import bootstrap
from .db import db
from .library import get_chapter_pages, read_page_bytes


def _sigmoid(x: np.ndarray) -> np.ndarray:
    return 1.0 / (1.0 + np.exp(-np.clip(x, -40.0, 40.0)))


def _iou(a: tuple[float, float, float, float], b: tuple[float, float, float, float]) -> float:
    ax1, ay1, ax2, ay2 = a
    bx1, by1, bx2, by2 = b
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    if inter <= 0:
        return 0.0
    area_a = max(0.0, ax2 - ax1) * max(0.0, ay2 - ay1)
    area_b = max(0.0, bx2 - bx1) * max(0.0, by2 - by1)
    return inter / max(1e-6, area_a + area_b - inter)


def _nms(boxes: list[dict[str, Any]], iou_thresh: float = 0.45) -> list[dict[str, Any]]:
    boxes = sorted(boxes, key=lambda b: b["score"], reverse=True)
    kept: list[dict[str, Any]] = []
    for cand in boxes:
        cbox = (cand["x"], cand["y"], cand["x"] + cand["w"], cand["y"] + cand["h"])
        if any(
            _iou(cbox, (k["x"], k["y"], k["x"] + k["w"], k["y"] + k["h"])) > iou_thresh
            for k in kept
        ):
            continue
        kept.append(cand)
    return kept


def _sort_manga_reading_order(boxes: list[dict[str, Any]], rtl: bool = True) -> list[dict[str, Any]]:
    """Sort bubbles into natural manga reading order (RTL: top-right -> bottom-left)."""
    if not boxes:
        return []
    # Cluster into rough vertical bands (rows) by center Y
    items = sorted(boxes, key=lambda b: b["y"] + b["h"] * 0.5)
    bands: list[list[dict[str, Any]]] = []
    for b in items:
        cy = b["y"] + b["h"] * 0.5
        if not bands:
            bands.append([b])
            continue
        last_band = bands[-1]
        band_y = sum(x["y"] + x["h"] * 0.5 for x in last_band) / len(last_band)
        band_h = max(x["h"] for x in last_band)
        if abs(cy - band_y) <= max(0.09, band_h * 0.65):
            last_band.append(b)
        else:
            bands.append([b])
    ordered: list[dict[str, Any]] = []
    for band in bands:
        band.sort(key=lambda b: b["x"] + b["w"] * 0.5, reverse=rtl)
        ordered.extend(band)
    return ordered


class BubbleDetector:
    """Universal ONNX RT-DETR manga speech-bubble & text detector (CPU/CUDA)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._session: Any = None
        self._input_name: str = ""
        self._loaded_key: tuple[str, str] | None = None
        self._last_used: float = 0.0

    def unload_if_idle(self, idle_seconds: float = 300.0) -> bool:
        with self._lock:
            if self._session is not None and (time.time() - self._last_used) >= idle_seconds:
                self._session = None
                self._loaded_key = None
                return True
        return False

    def _download(self, repo: str, filename: str, dest: Path) -> Path:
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
        repo = (settings.get("bubble_detector_repo") or "ogkalu/comic-text-and-bubble-detector").strip()
        fname = (settings.get("bubble_detector_file") or "detector_int8.onnx").strip()
        key = (repo, fname)
        with self._lock:
            if self._session is not None and self._loaded_key == key:
                return
            slug = repo.replace("/", "__")
            dest = bootstrap.models_dir / slug / fname
            if not dest.exists():
                if job_id:
                    db.update_job(job_id, message=f"Downloading ONNX bubble detector ({repo})...")
                self._download(repo, fname, dest)

            import onnxruntime as ort

            avail = ort.get_available_providers()
            providers = [p for p in ("CUDAExecutionProvider", "CPUExecutionProvider") if p in avail]
            if not providers:
                providers = ["CPUExecutionProvider"]
            opts = ort.SessionOptions()
            opts.intra_op_num_threads = max(1, min(4, (os.cpu_count() or 2)))
            opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
            self._session = ort.InferenceSession(str(dest), sess_options=opts, providers=providers)
            self._input_name = self._session.get_inputs()[0].name
            self._loaded_key = key

    def detect(
        self, img: Image.Image, settings: dict[str, Any], job_id: int | None = None
    ) -> list[dict[str, Any]]:
        self._ensure_loaded(settings, job_id=job_id)
        thresh = float(settings.get("bubble_detector_threshold", 0.35))
        resized = img.convert("RGB").resize((640, 640), Image.Resampling.BILINEAR)
        arr = np.asarray(resized, dtype=np.float32) / 255.0
        arr = np.transpose(arr, (2, 0, 1))[None, ...]  # [1, 3, 640, 640]

        with self._lock:
            self._last_used = time.time()
            inputs = {self._input_name: arr}
            # Some RT-DETR ONNX exports take a second input orig_target_sizes
            for inp in self._session.get_inputs()[1:]:
                if "size" in inp.name.lower():
                    inputs[inp.name] = np.array([[640, 640]], dtype=np.int64)

            outputs = self._session.run(None, inputs)
            out_names = [o.name.lower() for o in self._session.get_outputs()]

        raw_boxes: list[dict[str, Any]] = []
        id2label = {0: "bubble", 1: "text_bubble", 2: "text_free"}

        if len(outputs) >= 2 and outputs[0].ndim == 3 and outputs[1].ndim == 3:
            # Standard HuggingFace RTDetrV2 export: logits [1, N, C] + pred_boxes [1, N, 4] (cx, cy, w, h)
            logits_idx = 0 if outputs[0].shape[-1] != 4 else 1
            boxes_idx = 1 - logits_idx
            logits = outputs[logits_idx][0]
            pboxes = outputs[boxes_idx][0]
            probs = _sigmoid(logits)
            scores = probs.max(axis=-1)
            labels = probs.argmax(axis=-1)
            for sc, lb, (cx, cy, bw, bh) in zip(scores, labels, pboxes):
                if float(sc) < thresh:
                    continue
                x1 = max(0.0, min(1.0, float(cx - bw * 0.5)))
                y1 = max(0.0, min(1.0, float(cy - bh * 0.5)))
                x2 = max(0.0, min(1.0, float(cx + bw * 0.5)))
                y2 = max(0.0, min(1.0, float(cy + bh * 0.5)))
                w, h = x2 - x1, y2 - y1
                if w < 0.015 or h < 0.015:
                    continue
                raw_boxes.append(
                    {
                        "x": round(x1, 4),
                        "y": round(y1, 4),
                        "w": round(w, 4),
                        "h": round(h, 4),
                        "score": round(float(sc), 3),
                        "kind": id2label.get(int(lb), "bubble"),
                    }
                )
        elif len(outputs) >= 3:
            # Post-processed export: labels, boxes, scores
            labels = outputs[0][0]
            pboxes = outputs[1][0]
            scores = outputs[2][0]
            scale = 640.0 if float(np.max(pboxes)) > 2.0 else 1.0
            for sc, lb, (x1, y1, x2, y2) in zip(scores, labels, pboxes):
                if float(sc) < thresh:
                    continue
                nx1, ny1 = max(0.0, float(x1) / scale), max(0.0, float(y1) / scale)
                nx2, ny2 = min(1.0, float(x2) / scale), min(1.0, float(y2) / scale)
                w, h = nx2 - nx1, ny2 - ny1
                if w < 0.015 or h < 0.015:
                    continue
                raw_boxes.append(
                    {
                        "x": round(nx1, 4),
                        "y": round(ny1, 4),
                        "w": round(w, 4),
                        "h": round(h, 4),
                        "score": round(float(sc), 3),
                        "kind": id2label.get(int(lb), "bubble"),
                    }
                )

        # Prefer text_bubble/bubble; deduplicate overlapping bubble vs text_bubble
        # Keep text_bubble (tighter text box) if it overlaps strongly with bubble, else keep bubble/text_free
        text_bubbles = [b for b in raw_boxes if b["kind"] == "text_bubble"]
        bubbles = [b for b in raw_boxes if b["kind"] == "bubble"]
        text_free = [b for b in raw_boxes if b["kind"] == "text_free"]

        # Use bubbles where available, plus text_bubbles not inside any bubble, plus text_free
        merged = list(bubbles)
        for tb in text_bubbles:
            tbox = (tb["x"], tb["y"], tb["x"] + tb["w"], tb["y"] + tb["h"])
            if not any(
                _iou(tbox, (b["x"], b["y"], b["x"] + b["w"], b["y"] + b["h"])) > 0.25
                for b in merged
            ):
                merged.append(tb)
        for tf in text_free:
            tbox = (tf["x"], tf["y"], tf["x"] + tf["w"], tf["y"] + tf["h"])
            if not any(
                _iou(tbox, (b["x"], b["y"], b["x"] + b["w"], b["y"] + b["h"])) > 0.25
                for b in merged
            ):
                merged.append(tf)

        return _nms(merged, iou_thresh=0.4)


class MangaTranslator:
    """Universal OpenAI-compatible Vision LLM manga translator with ONNX bubble boxes."""

    def __init__(self) -> None:
        self.detector = BubbleDetector()

    def _wait_for_idle_if_configured(self, settings: dict[str, Any], job_id: int | None = None) -> None:
        idle_url = (settings.get("translate_idle_check_url") or "").strip()
        if not idle_url:
            return
        for attempt in range(30):
            if db.is_job_cancelled(job_id):
                return
            try:
                r = httpx.get(idle_url, timeout=3.0)
                if r.status_code == 200:
                    data = r.json()
                    # Supports Basalt/Lapilli /metrics JSON (live.slots.active == 0) or generic {"active": 0}
                    active = (
                        data.get("live", {}).get("slots", {}).get("active")
                        if isinstance(data.get("live"), dict)
                        else data.get("active", 0)
                    )
                    if not active:
                        return
                    if job_id and attempt == 0:
                        db.update_job(job_id, message="Waiting for LLM server to be idle...")
            except Exception:
                return
            time.sleep(2.0)

    def _resolve_model(self, api_base: str, api_key: str, configured_model: str) -> str:
        if configured_model and configured_model.lower() != "auto":
            return configured_model
        headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
        r = httpx.get(f"{api_base.rstrip('/')}/models", headers=headers, timeout=10.0)
        r.raise_for_status()
        data = r.json()
        models = data.get("data") or data.get("models") or []
        if not models:
            raise RuntimeError("No models returned by /v1/models")
        return str(models[0]["id"])

    def _annotate_numbered_boxes(self, img: Image.Image, boxes: list[dict[str, Any]]) -> Image.Image:
        """Draw crisp numbered red boxes on a copy of the page so the VLM translates all bubbles in 1 call."""
        vis = img.convert("RGB").copy()
        w, h = vis.size
        draw = ImageDraw.Draw(vis)
        line_w = max(2, int(min(w, h) * 0.004))
        for idx, b in enumerate(boxes, 1):
            x1, y1 = int(b["x"] * w), int(b["y"] * h)
            x2, y2 = int((b["x"] + b["w"]) * w), int((b["y"] + b["h"]) * h)
            draw.rectangle([x1, y1, x2, y2], outline=(235, 45, 65), width=line_w)
            tag = str(idx)
            badge_w = max(22, 12 * len(tag) + 10)
            badge_h = 22
            bx1 = max(0, x1)
            by1 = max(0, y1 - badge_h if y1 >= badge_h else y1)
            draw.rectangle([bx1, by1, bx1 + badge_w, by1 + badge_h], fill=(235, 45, 65))
            draw.text((bx1 + 5, by1 + 4), tag, fill=(255, 255, 255))
        return vis

    def _encode_jpeg_b64(self, img: Image.Image, max_px: int) -> str:
        im = img.convert("RGB")
        if max(im.size) > max_px:
            im.thumbnail((max_px, max_px), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, format="JPEG", quality=88)
        return base64.b64encode(buf.getvalue()).decode("ascii")

    def _parse_json_response(self, text: str) -> Any:
        text = text.strip()
        # Strip markdown fences or <think>...</think> blocks
        text = re.sub(r"<think>.*?</think>", "", text, flags=re.S).strip()
        m = re.search(r"```(?:json)?\s*(.*?)```", text, flags=re.S)
        if m:
            text = m.group(1).strip()
        start = min((i for i in (text.find("{"), text.find("[")) if i != -1), default=-1)
        if start != -1:
            text = text[start:]
        return json.loads(text)

    def translate_page(
        self,
        chapter_id: int,
        page_index: int,
        *,
        force: bool = False,
        target_lang: str | None = None,
        job_id: int | None = None,
        wait_idle: bool = False,
    ) -> dict[str, Any]:
        settings = db.get_settings()
        lang = (target_lang or settings.get("translate_target_lang") or "English").strip()

        if not force:
            with db.connect() as conn:
                cached = conn.execute(
                    "SELECT model, bubbles_json, created_at FROM page_translations "
                    "WHERE chapter_id=? AND page_index=? AND target_lang=?",
                    (chapter_id, page_index, lang),
                ).fetchone()
                if cached:
                    return {
                        "chapter_id": chapter_id,
                        "page_index": page_index,
                        "target_lang": lang,
                        "model": cached["model"],
                        "bubbles": json.loads(cached["bubbles_json"]),
                        "cached": True,
                    }

        api_base = (settings.get("translate_api_base") or "").strip()
        if not api_base:
            raise RuntimeError(
                "Translation LLM API base URL is not configured (set it in Settings -> AI Translation)"
            )
        api_key = (settings.get("translate_api_key") or "").strip()
        max_px = int(settings.get("translate_max_image_px", 1600))

        with db.connect() as conn:
            ch = conn.execute(
                "SELECT c.path, c.mtime, s.reading_direction FROM chapters c "
                "JOIN series s ON s.id = c.series_id WHERE c.id = ?",
                (chapter_id,),
            ).fetchone()
            if not ch:
                raise RuntimeError(f"Chapter {chapter_id} not found")

        raw_bytes, _ = read_page_bytes(ch["path"], page_index, float(ch["mtime"]))
        with Image.open(io.BytesIO(raw_bytes)) as im0:
            img = ImageOps.exif_transpose(im0).convert("RGB")

        rtl = (ch["reading_direction"] or settings.get("default_reading_direction") or "rtl") == "rtl"

        # 1. Detect speech bubbles via ONNX RT-DETR
        boxes: list[dict[str, Any]] = []
        if settings.get("bubble_detector_enabled", True):
            try:
                boxes = self.detector.detect(img, settings, job_id=job_id)
                boxes = _sort_manga_reading_order(boxes, rtl=rtl)
            except Exception:
                boxes = []

        if wait_idle:
            self._wait_for_idle_if_configured(settings, job_id=job_id)

        model_id = self._resolve_model(api_base, api_key, str(settings.get("translate_model") or "auto"))

        # 2. Call OpenAI-compatible Vision LLM in a single annotated-page call (fast & preserves full page context!)
        if boxes:
            annotated = self._annotate_numbered_boxes(img, boxes)
            b64 = self._encode_jpeg_b64(annotated, max_px=max_px)
            prompt = (
                f"This manga page has {len(boxes)} numbered red boxes (1 to {len(boxes)}) around speech bubbles and text.\n"
                f"Read the text inside each numbered box and translate it naturally into {lang} (keep manga dialogue concise and idiomatic).\n"
                f"Return ONLY valid JSON as an object with a \"bubbles\" array: "
                f"{{\"bubbles\": [{{\"id\": 1, \"original\": \"...\", \"translation\": \"...\"}}, ...]}}.\n"
                f"If a numbered box contains no readable text or only meaningless background, set \"translation\": \"\"."
            )
        else:
            b64 = self._encode_jpeg_b64(img, max_px=max_px)
            prompt = (
                f"Read all speech bubbles and captions on this manga page in reading order and translate them naturally into {lang}.\n"
                f"Return ONLY valid JSON: {{\"bubbles\": [{{\"id\": 1, \"x\": 0.1, \"y\": 0.1, \"w\": 0.2, \"h\": 0.2, \"original\": \"...\", \"translation\": \"...\"}}]}} "
                f"using normalized coordinates (0.0 to 1.0). If there is no text on the page, return {{\"bubbles\": []}}."
            )

        headers = {"Content-Type": "application/json"}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"

        payload: dict[str, Any] = {
            "model": model_id,
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}"}},
                        {"type": "text", "text": prompt},
                    ],
                }
            ],
            "temperature": 0.1,
            "max_tokens": 2048,
        }
        # Disable reasoning tokens if server supports OpenAI/Basalt reasoning_effort
        payload["reasoning_effort"] = "off"

        r = httpx.post(
            f"{api_base.rstrip('/')}/chat/completions",
            json=payload,
            headers=headers,
            timeout=180.0,
        )
        if r.status_code == 400:
            # Retry without reasoning_effort for strict OpenAI-compat servers that reject unknown fields
            payload.pop("reasoning_effort", None)
            r = httpx.post(
                f"{api_base.rstrip('/')}/chat/completions",
                json=payload,
                headers=headers,
                timeout=180.0,
            )
        r.raise_for_status()
        content = r.json()["choices"][0]["message"].get("content") or ""

        parsed = self._parse_json_response(content)
        raw_items = parsed.get("bubbles", []) if isinstance(parsed, dict) else (parsed if isinstance(parsed, list) else [])

        final_bubbles: list[dict[str, Any]] = []
        if boxes:
            by_id = {}
            for item in raw_items:
                if isinstance(item, dict) and "id" in item:
                    try:
                        by_id[int(item["id"])] = item
                    except Exception:
                        pass
            for idx, b in enumerate(boxes, 1):
                tr = by_id.get(idx, {})
                txt = str(tr.get("translation") or "").strip()
                orig = str(tr.get("original") or "").strip()
                if not txt:
                    continue
                final_bubbles.append(
                    {
                        "id": idx,
                        "x": b["x"],
                        "y": b["y"],
                        "w": b["w"],
                        "h": b["h"],
                        "kind": b["kind"],
                        "original": orig,
                        "translation": txt,
                    }
                )
        else:
            for idx, item in enumerate(raw_items, 1):
                if not isinstance(item, dict):
                    continue
                txt = str(item.get("translation") or "").strip()
                if not txt:
                    continue
                final_bubbles.append(
                    {
                        "id": idx,
                        "x": float(item.get("x", 0.1)),
                        "y": float(item.get("y", 0.1)),
                        "w": float(item.get("w", 0.25)),
                        "h": float(item.get("h", 0.12)),
                        "kind": "bubble",
                        "original": str(item.get("original") or "").strip(),
                        "translation": txt,
                    }
                )

        now = time.time()
        with db.connect() as conn:
            conn.execute(
                "INSERT INTO page_translations(chapter_id, page_index, target_lang, model, bubbles_json, created_at) "
                "VALUES(?, ?, ?, ?, ?, ?) "
                "ON CONFLICT(chapter_id, page_index, target_lang) DO UPDATE "
                "SET model=excluded.model, bubbles_json=excluded.bubbles_json, created_at=excluded.created_at",
                (chapter_id, page_index, lang, model_id, json.dumps(final_bubbles, ensure_ascii=False), now),
            )

        return {
            "chapter_id": chapter_id,
            "page_index": page_index,
            "target_lang": lang,
            "model": model_id,
            "bubbles": final_bubbles,
            "cached": False,
        }

    def translate_chapter(
        self,
        chapter_id: int,
        target_lang: str | None = None,
        force: bool = False,
        job_id: int | None = None,
        update_job_status: bool = True,
    ) -> dict[str, Any]:
        with db.connect() as conn:
            ch = conn.execute(
                "SELECT c.id, c.title, c.path, c.mtime, c.page_count, s.title AS series_title "
                "FROM chapters c JOIN series s ON s.id = c.series_id WHERE c.id = ?",
                (chapter_id,),
            ).fetchone()
            if not ch:
                raise RuntimeError(f"Chapter {chapter_id} not found")
        total = int(ch["page_count"]) or len(get_chapter_pages(ch["path"], float(ch["mtime"])))
        label = f"{ch['series_title']} — {ch['title']}"
        translated = 0
        errors = 0
        for p in range(total):
            # Allow job cancellation (including if row was deleted via Clear Completed)
            if db.is_job_cancelled(job_id):
                return {"chapter_id": chapter_id, "cancelled": True, "translated": translated}
            if job_id and update_job_status:
                db.update_job(
                    job_id,
                    status="running",
                    progress=round(p / max(1, total), 3),
                    message=f"Translating {label} (page {p + 1}/{total})...",
                )
            try:
                self.translate_page(
                    chapter_id, p, force=force, target_lang=target_lang, job_id=job_id, wait_idle=True
                )
                translated += 1
            except Exception:
                errors += 1
        if job_id and update_job_status and not db.is_job_cancelled(job_id):
            db.update_job(
                job_id,
                status="done",
                progress=1.0,
                message=f"Translated {label}: {translated}/{total} pages ({errors} skipped/err)",
            )
        return {"chapter_id": chapter_id, "translated": translated, "total": total, "errors": errors}


translator = MangaTranslator()
