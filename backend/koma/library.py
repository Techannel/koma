from __future__ import annotations

import io
import os
import posixpath
import re
import time
import unicodedata
import xml.etree.ElementTree as ET
import zipfile
from functools import lru_cache
from pathlib import Path
from typing import Any
from urllib.parse import unquote

from PIL import Image, ImageOps
import numpy as np

from .config import bootstrap
from .db import db

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif", ".bmp"}
ARCHIVE_EXTS = {".cbz", ".zip", ".epub"}

_NAT_RE = re.compile(r"(\d+)")


def natural_sort_key(text: str) -> str:
    """Sortable string key with NFKC normalization (handles full-width JP digits) and zero-padded numbers."""
    norm = unicodedata.normalize("NFKC", text).lower()
    parts = _NAT_RE.split(norm)
    out = []
    for p in parts:
        if p.isdigit():
            out.append(str(int(p)).zfill(10))
        else:
            out.append(p)
    return "".join(out)


def parse_vol_ch(name: str) -> tuple[float | None, float | None]:
    stem = unicodedata.normalize("NFKC", Path(name).stem)
    vol: float | None = None
    ch: float | None = None
    mv = re.search(r"(?:\bvol\.?\s*|\bv)(\d+(?:\.\d+)?)", stem, re.I)
    if mv:
        try:
            vol = float(mv.group(1))
        except ValueError:
            pass
    mc = re.search(r"(?:\bch(?:apter)?\.?\s*|\bc)(\d+(?:\.\d+)?)", stem, re.I)
    if mc:
        try:
            ch = float(mc.group(1))
        except ValueError:
            pass
    return vol, ch


def clean_chapter_title(filename: str, series_title: str) -> str:
    stem = Path(filename).stem
    # Strip leading series title if duplicated
    if stem.lower().startswith(series_title.lower()):
        rest = stem[len(series_title) :].strip(" -_.")
        if rest:
            return rest
    return stem


_EPUB_IMG_RE = re.compile(
    r"""(?:src|xlink:href|href)\s*=\s*["']([^"']+\.(?:jpe?g|png|webp|avif|gif|bmp))["']""",
    re.I,
)


def _list_epub_pages(zf: zipfile.ZipFile) -> list[str]:
    """Extract ordered page images from fixed-layout manga EPUB via OPF spine."""
    names_set = set(zf.namelist())
    ordered: list[str] = []
    seen: set[str] = set()

    def _add(rel_path: str) -> None:
        norm = posixpath.normpath(unquote(rel_path)).lstrip("/")
        if norm in names_set and norm not in seen and Path(norm).suffix.lower() in IMAGE_EXTS:
            seen.add(norm)
            ordered.append(norm)

    try:
        opf_path = ""
        if "META-INF/container.xml" in names_set:
            cxml = ET.fromstring(zf.read("META-INF/container.xml"))
            for el in cxml.iter():
                if el.tag.endswith("rootfile") and el.attrib.get("full-path"):
                    opf_path = el.attrib["full-path"]
                    break
        if not opf_path:
            opf_path = next((n for n in names_set if n.lower().endswith(".opf")), "")

        if opf_path and opf_path in names_set:
            opf_dir = posixpath.dirname(opf_path)
            opf = ET.fromstring(zf.read(opf_path))
            manifest: dict[str, tuple[str, str]] = {}
            cover_href: str | None = None
            cover_meta_id: str | None = None

            for el in opf.iter():
                tag = el.tag.rsplit("}", 1)[-1]
                if tag == "meta" and el.attrib.get("name") == "cover" and el.attrib.get("content"):
                    cover_meta_id = el.attrib["content"]
                elif tag == "item":
                    iid = el.attrib.get("id", "")
                    href = el.attrib.get("href", "")
                    mtype = el.attrib.get("media-type", "")
                    props = el.attrib.get("properties", "")
                    if iid and href:
                        full = posixpath.join(opf_dir, href) if opf_dir else href
                        manifest[iid] = (full, mtype)
                        if "cover-image" in props:
                            cover_href = full

            if not cover_href and cover_meta_id and cover_meta_id in manifest:
                cover_href = manifest[cover_meta_id][0]

            spine_imgs: list[str] = []
            for el in opf.iter():
                if el.tag.rsplit("}", 1)[-1] == "itemref":
                    idref = el.attrib.get("idref", "")
                    entry = manifest.get(idref)
                    if not entry:
                        continue
                    item_path, mtype = entry
                    norm_item = posixpath.normpath(unquote(item_path)).lstrip("/")
                    if norm_item not in names_set:
                        continue
                    if mtype.startswith("image/") or Path(norm_item).suffix.lower() in IMAGE_EXTS:
                        spine_imgs.append(norm_item)
                    else:
                        try:
                            xhtml = zf.read(norm_item).decode("utf-8", errors="ignore")
                            xdir = posixpath.dirname(norm_item)
                            for m in _EPUB_IMG_RE.finditer(xhtml):
                                img_ref = m.group(1)
                                resolved = posixpath.join(xdir, img_ref) if xdir else img_ref
                                spine_imgs.append(resolved)
                        except Exception:
                            pass

            if cover_href:
                norm_cov = posixpath.normpath(unquote(cover_href)).lstrip("/")
                if norm_cov in names_set and norm_cov not in {
                    posixpath.normpath(unquote(s)).lstrip("/") for s in spine_imgs[:2]
                }:
                    _add(norm_cov)
            for s in spine_imgs:
                _add(s)
    except Exception:
        pass

    if ordered:
        return ordered

    # Fallback: all images inside EPUB sorted naturally
    imgs = [
        n
        for n in names_set
        if not n.endswith("/")
        and not Path(n).name.startswith(".")
        and "__MACOSX" not in n
        and Path(n).suffix.lower() in IMAGE_EXTS
    ]
    imgs.sort(key=natural_sort_key)
    return imgs


def _list_archive_pages(archive_path: str, mtime: float) -> list[str]:
    return list(_list_archive_pages_cached(archive_path, mtime))


@lru_cache(maxsize=512)
def _list_archive_pages_cached(archive_path: str, mtime: float) -> tuple[str, ...]:
    p = Path(archive_path)
    if p.is_dir():
        imgs = [
            f.name
            for f in p.iterdir()
            if f.is_file() and f.suffix.lower() in IMAGE_EXTS and not f.name.startswith(".")
        ]
        imgs.sort(key=natural_sort_key)
        return tuple(imgs)
    with zipfile.ZipFile(p, "r") as zf:
        if p.suffix.lower() == ".epub":
            return tuple(_list_epub_pages(zf))
        imgs = [
            n
            for n in zf.namelist()
            if not n.endswith("/")
            and not Path(n).name.startswith(".")
            and "__MACOSX" not in n
            and Path(n).suffix.lower() in IMAGE_EXTS
        ]
    imgs.sort(key=natural_sort_key)
    return tuple(imgs)


def get_chapter_pages(chapter_path: str, mtime: float = 0.0) -> list[str]:
    if mtime == 0.0:
        try:
            mtime = os.path.getmtime(chapter_path)
        except OSError:
            return []
    return _list_archive_pages(chapter_path, mtime)


def read_page_bytes(chapter_path: str, page_index: int, mtime: float = 0.0) -> tuple[bytes, str]:
    pages = get_chapter_pages(chapter_path, mtime)
    if page_index < 0 or page_index >= len(pages):
        raise IndexError(f"Page {page_index} out of range (0..{len(pages) - 1})")
    entry = pages[page_index]
    ext = Path(entry).suffix.lower()
    mime = {
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".webp": "image/webp",
        ".avif": "image/avif",
        ".gif": "image/gif",
        ".bmp": "image/bmp",
    }.get(ext, "application/octet-stream")
    p = Path(chapter_path)
    if p.is_dir():
        return (p / entry).read_bytes(), mime
    with zipfile.ZipFile(p, "r") as zf:
        return zf.read(entry), mime


def trim_page_margins(data: bytes, mime: str) -> tuple[bytes, str]:
    """Non-destructively trim uniform white/black outer margins from a manga page."""
    try:
        with Image.open(io.BytesIO(data)) as im:
            im = ImageOps.exif_transpose(im)
            w, h = im.size
            if w < 100 or h < 100:
                return data, mime

            gray = np.asarray(im.convert("L"), dtype=np.int16)

            def _scan_edge_1d(is_col: bool, from_start: bool) -> int:
                axis_len = w if is_col else h
                # Sample the outer 3px strip to get the edge's own background shade
                if is_col:
                    strip = gray[:, :3] if from_start else gray[:, -3:]
                else:
                    strip = gray[:3, :] if from_start else gray[-3:, :]
                bg = float(np.median(strip))
                # Only trim uniform near-white or near-black (or very flat solid) margins
                if float(np.std(strip)) > 14.0:
                    return 0 if from_start else axis_len
                if not (bg >= 232.0 or bg <= 24.0):
                    return 0 if from_start else axis_len

                tol = 16
                # Fraction of pixels per row/col that differ from edge bg
                diff = np.abs(gray - bg) > tol
                ratios = diff.mean(axis=0 if is_col else 1)

                max_crop = int(axis_len * (0.45 if is_col else 0.30))
                if from_start:
                    idx = 0
                    while idx < max_crop and ratios[idx] < 0.012:
                        idx += 1
                    return idx
                else:
                    idx = axis_len
                    limit = axis_len - max_crop
                    while idx > limit and ratios[idx - 1] < 0.012:
                        idx -= 1
                    return idx

            left = _scan_edge_1d(True, True)
            right = _scan_edge_1d(True, False)
            top = _scan_edge_1d(False, True)
            bottom = _scan_edge_1d(False, False)

            pad = max(2, int(min(w, h) * 0.004))
            left = max(0, left - pad) if left > 0 else 0
            right = min(w, right + pad) if right < w else w
            top = max(0, top - pad) if top > 0 else 0
            bottom = min(h, bottom + pad) if bottom < h else h

            nw, nh = right - left, bottom - top
            # Skip re-encoding if barely anything was trimmed or crop is unsafe
            if (nw >= w * 0.985 and nh >= h * 0.985) or nw < w * 0.35 or nh < h * 0.40:
                return data, mime

            cropped = im.crop((left, top, right, bottom))
            if cropped.mode not in ("RGB", "RGBA"):
                cropped = cropped.convert("RGB")
            buf = io.BytesIO()
            cropped.save(buf, format="WEBP", quality=90, method=4)
            return buf.getvalue(), "image/webp"
    except Exception:
        return data, mime


def get_page_dimensions(chapter_path: str, mtime: float = 0.0) -> list[dict[str, int]]:
    """Fast header-only dimension probe for auto double-page spread detection."""
    pages = get_chapter_pages(chapter_path, mtime)
    out: list[dict[str, int]] = []
    p = Path(chapter_path)
    if p.is_dir():
        for name in pages:
            try:
                with Image.open(p / name) as im:
                    w, h = im.size
                out.append({"w": w, "h": h})
            except Exception:
                out.append({"w": 1000, "h": 1400})
        return out
    try:
        with zipfile.ZipFile(p, "r") as zf:
            for name in pages:
                try:
                    with zf.open(name) as fh:
                        with Image.open(fh) as im:
                            w, h = im.size
                    out.append({"w": w, "h": h})
                except Exception:
                    out.append({"w": 1000, "h": 1400})
    except Exception:
        return [{"w": 1000, "h": 1400} for _ in pages]
    return out


def ensure_cover_thumb(series_id: int, chapter_path: str, mtime: float = 0.0) -> Path | None:
    thumb_path = bootstrap.thumbs_dir / f"series_{series_id}.webp"
    if thumb_path.exists() and thumb_path.stat().st_size > 100:
        return thumb_path
    try:
        data, _ = read_page_bytes(chapter_path, 0, mtime)
        with Image.open(io.BytesIO(data)) as im:
            im = ImageOps.exif_transpose(im)
            if im.mode not in ("RGB", "RGBA"):
                im = im.convert("RGB")
            im.thumbnail((420, 620), Image.Resampling.LANCZOS)
            tmp = thumb_path.with_suffix(".webp.tmp")
            im.save(tmp, format="WEBP", quality=82, method=4)
            os.replace(tmp, thumb_path)
        return thumb_path
    except Exception:
        return None


def ensure_chapter_cover_thumb(chapter_id: int, chapter_path: str, mtime: float = 0.0) -> Path | None:
    """Return autofetched volume cover if present, else generate/serve cached page-0 thumbnail."""
    custom_path = bootstrap.thumbs_dir / f"chapter_{chapter_id}.webp"
    if custom_path.exists() and custom_path.stat().st_size > 100:
        return custom_path
    local_path = bootstrap.thumbs_dir / f"chapter_{chapter_id}_local.webp"
    if local_path.exists() and local_path.stat().st_size > 100:
        return local_path
    try:
        data, _ = read_page_bytes(chapter_path, 0, mtime)
        with Image.open(io.BytesIO(data)) as im:
            im = ImageOps.exif_transpose(im)
            if im.mode not in ("RGB", "RGBA"):
                im = im.convert("RGB")
            im.thumbnail((360, 540), Image.Resampling.LANCZOS)
            tmp = local_path.with_suffix(".webp.tmp")
            im.save(tmp, format="WEBP", quality=80, method=4)
            os.replace(tmp, local_path)
        return local_path
    except Exception:
        return None


def scan_libraries(job_id: int | None = None) -> dict[str, Any]:
    """Zero-BS folder = series scanner. Never splits series; cleans removed entries cleanly."""
    settings = db.get_settings()
    lib_dirs: list[str] = settings.get("library_dirs") or []
    now = time.time()
    if job_id:
        db.update_job(job_id, status="running", progress=0.05, message="Discovering library folders...")

    discovered_series_dirs: list[Path] = []
    for raw_dir in lib_dirs:
        root = Path(raw_dir)
        if not root.exists() or not root.is_dir():
            continue
        for entry in sorted(root.iterdir(), key=lambda x: natural_sort_key(x.name)):
            if entry.is_dir() and not entry.name.startswith(".") and not entry.name.startswith("_"):
                discovered_series_dirs.append(entry)

    seen_series_paths: set[str] = set()
    seen_chapter_paths: set[str] = set()
    added_series = 0
    added_chapters = 0
    total = max(1, len(discovered_series_dirs))

    for idx, sdir in enumerate(discovered_series_dirs, 1):
        # Collect archive files (and loose image chapter subfolders if any)
        chapter_entries: list[Path] = []
        direct_imgs = [
            f
            for f in sdir.iterdir()
            if f.is_file() and f.suffix.lower() in IMAGE_EXTS and not f.name.startswith(".")
        ]
        for f in sorted(sdir.rglob("*"), key=lambda x: natural_sort_key(x.name)):
            if f.is_file() and f.suffix.lower() in ARCHIVE_EXTS and not f.name.startswith("."):
                chapter_entries.append(f)
        if not chapter_entries and direct_imgs:
            chapter_entries.append(sdir)
        elif not chapter_entries:
            # Check immediate subdirs containing images
            for sub in sorted(sdir.iterdir(), key=lambda x: natural_sort_key(x.name)):
                if sub.is_dir() and any(
                    x.is_file() and x.suffix.lower() in IMAGE_EXTS for x in sub.iterdir()
                ):
                    chapter_entries.append(sub)

        if not chapter_entries:
            continue

        spath = str(sdir.resolve())
        seen_series_paths.add(spath)
        title = sdir.name
        sort_title = natural_sort_key(title)

        with db.connect() as conn:
            row = conn.execute("SELECT id FROM series WHERE path = ?", (spath,)).fetchone()
            if row:
                series_id = int(row["id"])
            else:
                cur = conn.execute(
                    "INSERT INTO series(path, title, sort_title, added_at, updated_at) "
                    "VALUES(?, ?, ?, ?, ?)",
                    (spath, title, sort_title, now, now),
                )
                series_id = int(cur.lastrowid)
                added_series += 1

            existing_ch = {
                r["path"]: (int(r["id"]), float(r["mtime"]), int(r["page_count"]))
                for r in conn.execute(
                    "SELECT id, path, mtime, page_count FROM chapters WHERE series_id = ?",
                    (series_id,),
                )
            }

            first_ch_id: int | None = None
            first_ch_path: str | None = None
            first_ch_mtime: float = 0.0

            sorted_entries = sorted(chapter_entries, key=lambda p: natural_sort_key(p.name))
            for ch_path in sorted_entries:
                cpath = str(ch_path.resolve())
                seen_chapter_paths.add(cpath)
                try:
                    st = ch_path.stat()
                    mtime = float(st.st_mtime)
                    fsize = int(st.st_size) if ch_path.is_file() else 0
                except OSError:
                    continue

                prev = existing_ch.get(cpath)
                if prev and abs(prev[1] - mtime) < 0.01 and prev[2] > 0:
                    ch_id = prev[0]
                else:
                    try:
                        pages = get_chapter_pages(cpath, mtime)
                        pcount = len(pages)
                    except Exception:
                        pcount = 0
                    if pcount == 0:
                        continue
                    vol, ch = parse_vol_ch(ch_path.name)
                    ctitle = clean_chapter_title(ch_path.name, title)
                    skey = natural_sort_key(ch_path.name)
                    if prev:
                        ch_id = prev[0]
                        conn.execute(
                            "UPDATE chapters SET filename=?, title=?, sort_key=?, volume_num=?, "
                            "chapter_num=?, page_count=?, file_size=?, mtime=? WHERE id=?",
                            (ch_path.name, ctitle, skey, vol, ch, pcount, fsize, mtime, ch_id),
                        )
                    else:
                        cur = conn.execute(
                            "INSERT INTO chapters(series_id, path, filename, title, sort_key, "
                            "volume_num, chapter_num, page_count, file_size, mtime) "
                            "VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                            (series_id, cpath, ch_path.name, ctitle, skey, vol, ch, pcount, fsize, mtime),
                        )
                        ch_id = int(cur.lastrowid)
                        added_chapters += 1

                if first_ch_id is None:
                    first_ch_id = ch_id
                    first_ch_path = cpath
                    first_ch_mtime = mtime

            # Prune removed chapters in this series
            for old_path, (old_id, _, _) in existing_ch.items():
                if old_path not in seen_chapter_paths:
                    conn.execute("DELETE FROM chapters WHERE id = ?", (old_id,))

            ch_count = conn.execute(
                "SELECT COUNT(*) FROM chapters WHERE series_id = ?", (series_id,)
            ).fetchone()[0]
            conn.execute(
                "UPDATE series SET cover_chapter_id=?, chapter_count=?, updated_at=? WHERE id=?",
                (first_ch_id, ch_count, now, series_id),
            )

        if first_ch_path:
            ensure_cover_thumb(series_id, first_ch_path, first_ch_mtime)

        if job_id and (idx % 5 == 0 or idx == total):
            db.update_job(
                job_id,
                progress=round(0.05 + 0.90 * (idx / total), 3),
                message=f"Scanning {idx}/{total}: {title}",
            )

    # Prune deleted series cleanly (no red "Unavailable" ghosts!)
    removed_series = 0
    if lib_dirs:
        with db.connect() as conn:
            for row in list(conn.execute("SELECT id, path FROM series")):
                if row["path"] not in seen_series_paths:
                    conn.execute("DELETE FROM series WHERE id = ?", (row["id"],))
                    thumb = bootstrap.thumbs_dir / f"series_{row['id']}.webp"
                    if thumb.exists():
                        thumb.unlink(missing_ok=True)
                    removed_series += 1

    # Optionally enqueue ONNX tagging for untagged series
    if settings.get("tagger_enabled") and settings.get("tagger_auto_run"):
        with db.connect() as conn:
            untagged = [
                int(r["id"])
                for r in conn.execute(
                    "SELECT id FROM series WHERE tagged_at IS NULL AND chapter_count > 0"
                )
            ]
        for sid in untagged:
            db.enqueue_job("tag", target_id=sid, message=f"Auto-tag series #{sid}")

    result = {
        "series_total": len(seen_series_paths),
        "added_series": added_series,
        "added_chapters": added_chapters,
        "removed_series": removed_series,
    }
    if job_id:
        db.update_job(
            job_id,
            status="done",
            progress=1.0,
            message=f"Scanned {result['series_total']} series (+{added_series} new, +{added_chapters} chapters)",
        )
    return result
