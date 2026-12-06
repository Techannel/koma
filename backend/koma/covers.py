from __future__ import annotations

import difflib
import io
import os
import re
import time
import unicodedata
from pathlib import Path
from typing import Any

import httpx
from PIL import Image, ImageOps

from .config import bootstrap
from .db import db

USER_AGENT = "Koma/0.1 (self-hosted manga reader)"
MANGADEX_API = "https://api.mangadex.org"
ANILIST_API = "https://graphql.anilist.co"

_BRACKET_RE = re.compile(r"(\[[^\]]*\]|\([^)]*\)|\{[^}]*\})")
_VOL_RANGE_RE = re.compile(r"\b(?:vol\.?|v)\s*\d+\s*[-–~]\s*(?:vol\.?|v)?\s*\d+\b", re.I)
_WS_RE = re.compile(r"\s+")


def clean_search_title(title: str) -> str:
    """Strip common release tags/volume ranges so folder titles match online databases cleanly."""
    s = _BRACKET_RE.sub(" ", title)
    s = _VOL_RANGE_RE.sub(" ", s)
    s = s.replace("_", " ")
    s = _WS_RE.sub(" ", s).strip(" -–—._")
    return s or title.strip()


def _norm_key(s: str) -> str:
    return re.sub(r"[\s\-_.:!?！？・'\"「」『』()\[\]~～]+", "", s.lower())


def _title_similarity(query: str, candidates: list[str]) -> float:
    nq = _norm_key(query)
    if not nq:
        return 0.0
    best = 0.0
    for c in candidates:
        nc = _norm_key(c)
        if not nc:
            continue
        if nq == nc:
            return 1.0
        if nq in nc or nc in nq:
            ratio = min(len(nq), len(nc)) / max(len(nq), len(nc))
            best = max(best, 0.72 + 0.25 * ratio)
        else:
            best = max(best, difflib.SequenceMatcher(None, nq, nc).ratio())
    return round(best, 4)


def format_vol_key(val: str | float | int | None) -> str | None:
    if val is None:
        return None
    s = str(val).strip()
    if not s:
        return None
    try:
        f = float(s)
        if f.is_integer():
            return str(int(f))
        return f"{f:g}"
    except ValueError:
        return s.lstrip("0") or "0"


def extract_volume_key(
    filename: str,
    chapter_title: str,
    volume_num: float | None,
    chapter_num: float | None,
) -> str | None:
    """Infer a tankobon volume number from metadata or filename (English & Japanese patterns)."""
    if volume_num is not None:
        return format_vol_key(volume_num)

    stem = unicodedata.normalize("NFKC", Path(filename).stem)
    ctitle = unicodedata.normalize("NFKC", chapter_title or "")
    for text in (stem, ctitle):
        if not text:
            continue
        # Explicit volume markers: Vol. 1, v02, Volume 3, 第1巻, 01巻, 1巻
        m = re.search(
            r"(?:\bvol(?:ume)?\.?\s*|\bv(?=\d)|第\s*)0*(\d+(?:\.\d+)?)\s*(?:巻)?",
            text,
            re.I,
        )
        if m:
            return format_vol_key(m.group(1))
        m_jp = re.search(r"0*(\d+(?:\.\d+)?)\s*巻", text)
        if m_jp:
            return format_vol_key(m_jp.group(1))

    # If it looks like a chapter archive (explicit ch./chapter/話), do not guess volume from trailing digits
    if chapter_num is not None or re.search(r"(?:\bch(?:apter)?\.?\s*|\bep\.?\s*|第\s*\d+\s*話)", stem, re.I):
        return None

    # Explicit Japanese/digital parenthesized volume number: "Title(3)" or "Title（3）"
    m_paren = re.search(r"[(\（]0*(\d{1,3}(?:\.\d+)?)[)\）]", stem)
    if m_paren:
        val = float(m_paren.group(1))
        if 0 < val <= 200:
            return format_vol_key(val)

    # Common volume-named archive pattern: "Series Name 01.cbz", "いとこのお姉ちゃんに甘えちゃう？ 1.cbz"
    cleaned = _BRACKET_RE.sub(" ", stem).strip()
    m_tail = re.search(r"(?:^|[\s_\-#第])0*(\d{1,3}(?:\.\d+)?)\s*$", cleaned)
    if m_tail:
        val = float(m_tail.group(1))
        if 0 < val <= 200:
            return format_vol_key(val)
    return None


def save_webp_cover(image_bytes: bytes, dest: Path, max_size: tuple[int, int] = (540, 800)) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(io.BytesIO(image_bytes)) as im:
        im = ImageOps.exif_transpose(im)
        if im.mode not in ("RGB", "RGBA"):
            im = im.convert("RGB")
        im.thumbnail(max_size, Image.Resampling.LANCZOS)
        tmp = dest.with_suffix(".webp.tmp")
        im.save(tmp, format="WEBP", quality=86, method=4)
        os.replace(tmp, dest)
    return dest


def download_cover_to(url: str, dest: Path, referer: str | None = None) -> Path:
    headers = {"User-Agent": USER_AGENT}
    if referer:
        headers["Referer"] = referer
    r = httpx.get(url, headers=headers, timeout=25.0, follow_redirects=True)
    r.raise_for_status()
    return save_webp_cover(r.content, dest)


def search_mangadex_candidates(query: str, limit: int = 8) -> list[dict[str, Any]]:
    params: list[tuple[str, Any]] = [
        ("title", query),
        ("limit", min(20, max(1, limit))),
        ("includes[]", "cover_art"),
        ("includes[]", "author"),
        ("contentRating[]", "safe"),
        ("contentRating[]", "suggestive"),
        ("contentRating[]", "erotica"),
        ("contentRating[]", "pornographic"),
        ("order[relevance]", "desc"),
    ]
    r = httpx.get(
        f"{MANGADEX_API}/manga",
        params=params,
        headers={"User-Agent": USER_AGENT},
        timeout=15.0,
    )
    r.raise_for_status()
    rows = (r.json() or {}).get("data") or []

    out: list[dict[str, Any]] = []
    for item in rows:
        attrs = item.get("attributes") or {}
        titles_dict = attrs.get("title") or {}
        all_titles: list[str] = [str(v) for v in titles_dict.values() if v]
        for alt in attrs.get("altTitles") or []:
            if isinstance(alt, dict):
                all_titles.extend(str(v) for v in alt.values() if v)

        primary = (
            titles_dict.get("en")
            or titles_dict.get("ja-ro")
            or titles_dict.get("ja")
            or (all_titles[0] if all_titles else item["id"])
        )
        descs = attrs.get("description") or {}
        desc = descs.get("en") or (next(iter(descs.values())) if descs else "")

        cover_file = ""
        author = ""
        for rel in item.get("relationships") or []:
            rtype = rel.get("type")
            rattrs = rel.get("attributes") or {}
            if rtype == "cover_art" and rattrs.get("fileName"):
                cover_file = rattrs["fileName"]
            elif rtype == "author" and rattrs.get("name") and not author:
                author = rattrs["name"]

        mid = item["id"]
        cover_url = f"https://uploads.mangadex.org/covers/{mid}/{cover_file}.512.jpg" if cover_file else ""
        score = _title_similarity(query, all_titles)
        out.append(
            {
                "provider": "mangadex",
                "remote_id": mid,
                "title": str(primary),
                "alt_titles": all_titles[:6],
                "author": str(author),
                "description": str(desc),
                "status": str(attrs.get("status") or ""),
                "year": attrs.get("year"),
                "cover_url": cover_url,
                "score": score,
                "supports_volumes": True,
            }
        )

    out.sort(key=lambda x: x["score"], reverse=True)
    return out


def fetch_mangadex_volume_covers(manga_id: str) -> list[dict[str, Any]]:
    """Fetch all official tankobon volume covers for a MangaDex manga."""
    collected: list[dict[str, Any]] = []
    offset = 0
    while offset < 300:
        params: list[tuple[str, Any]] = [
            ("manga[]", manga_id),
            ("limit", 100),
            ("offset", offset),
            ("order[volume]", "asc"),
        ]
        r = httpx.get(
            f"{MANGADEX_API}/cover",
            params=params,
            headers={"User-Agent": USER_AGENT},
            timeout=15.0,
        )
        r.raise_for_status()
        payload = r.json() or {}
        rows = payload.get("data") or []
        for row in rows:
            attrs = row.get("attributes") or {}
            fn = attrs.get("fileName")
            if not fn:
                continue
            vol = format_vol_key(attrs.get("volume"))
            locale = str(attrs.get("locale") or "")
            collected.append(
                {
                    "id": row["id"],
                    "volume": vol,
                    "locale": locale,
                    "url": f"https://uploads.mangadex.org/covers/{manga_id}/{fn}.512.jpg",
                    "full_url": f"https://uploads.mangadex.org/covers/{manga_id}/{fn}",
                }
            )
        total = int(payload.get("total") or 0)
        offset += len(rows)
        if not rows or offset >= total:
            break
        time.sleep(0.15)

    # Deduplicate per volume: prefer original Japanese tankobon cover, then English, then first
    def _locale_rank(loc: str) -> int:
        if loc == "ja":
            return 0
        if loc == "en":
            return 1
        return 2

    best_by_vol: dict[str, dict[str, Any]] = {}
    unnumbered: list[dict[str, Any]] = []
    for item in collected:
        v = item["volume"]
        if not v:
            unnumbered.append(item)
            continue
        prev = best_by_vol.get(v)
        if not prev or _locale_rank(item["locale"]) < _locale_rank(prev["locale"]):
            best_by_vol[v] = item

    def _vol_sort(v: str) -> tuple[int, float, str]:
        try:
            return (0, float(v), v)
        except ValueError:
            return (1, 0.0, v)

    ordered = [best_by_vol[k] for k in sorted(best_by_vol.keys(), key=_vol_sort)]
    if not ordered and unnumbered:
        ordered = unnumbered[:1]
    return ordered


def search_anilist_candidates(query: str, limit: int = 6) -> list[dict[str, Any]]:
    gql = """
    query ($search: String, $perPage: Int) {
      Page(page: 1, perPage: $perPage) {
        media(search: $search, type: MANGA) {
          id
          title { romaji english native }
          coverImage { extraLarge large }
          description(asHtml: false)
          status
          startDate { year }
          staff(perPage: 2) {
            nodes { name { full } }
          }
        }
      }
    }
    """
    r = httpx.post(
        ANILIST_API,
        json={"query": gql, "variables": {"search": query, "perPage": limit}},
        headers={"User-Agent": USER_AGENT, "Content-Type": "application/json"},
        timeout=15.0,
    )
    r.raise_for_status()
    media = (((r.json() or {}).get("data") or {}).get("Page") or {}).get("media") or []

    out: list[dict[str, Any]] = []
    for m in media:
        t = m.get("title") or {}
        all_titles = [str(v) for v in (t.get("english"), t.get("romaji"), t.get("native")) if v]
        primary = t.get("english") or t.get("romaji") or t.get("native") or f"AniList #{m['id']}"
        img = m.get("coverImage") or {}
        cover_url = img.get("extraLarge") or img.get("large") or ""
        desc = re.sub(r"<[^>]+>", "", str(m.get("description") or "")).strip()
        staff_nodes = ((m.get("staff") or {}).get("nodes") or [])
        author = ((staff_nodes[0].get("name") or {}).get("full") or "") if staff_nodes else ""
        score = _title_similarity(query, all_titles)
        out.append(
            {
                "provider": "anilist",
                "remote_id": str(m["id"]),
                "title": str(primary),
                "alt_titles": all_titles,
                "author": str(author),
                "description": desc,
                "status": str(m.get("status") or "").lower(),
                "year": (m.get("startDate") or {}).get("year"),
                "cover_url": cover_url,
                "score": score,
                "supports_volumes": False,
            }
        )
    out.sort(key=lambda x: x["score"], reverse=True)
    return out


def search_cover_candidates(query: str, include_volumes_for_top: bool = True) -> list[dict[str, Any]]:
    cleaned = clean_search_title(query)
    results: list[dict[str, Any]] = []

    try:
        md = search_mangadex_candidates(cleaned, limit=6)
        results.extend(md)
    except Exception:
        md = []

    try:
        al = search_anilist_candidates(cleaned, limit=5)
        results.extend(al)
    except Exception:
        pass

    # Prefer MangaDex slightly when similarity is close because MangaDex gives full per-volume covers
    results.sort(
        key=lambda x: (x["score"] + (0.05 if x["provider"] == "mangadex" else 0.0)),
        reverse=True,
    )

    if include_volumes_for_top:
        for cand in results[:3]:
            if cand["provider"] == "mangadex":
                try:
                    cand["volumes"] = fetch_mangadex_volume_covers(cand["remote_id"])
                except Exception:
                    cand["volumes"] = []
    return results


def autofetch_series_covers(
    series_id: int,
    *,
    query: str | None = None,
    provider: str | None = None,
    remote_id: str | None = None,
    cover_url: str | None = None,
    job_id: int | None = None,
) -> dict[str, Any]:
    """Fetch & save official series cover + matching per-volume covers (MangaDex + AniList)."""
    with db.connect() as conn:
        srow = conn.execute("SELECT * FROM series WHERE id = ?", (series_id,)).fetchone()
        if not srow:
            raise ValueError(f"Series #{series_id} not found")
        series = dict(srow)
        chapters = [
            dict(r)
            for r in conn.execute(
                "SELECT id, filename, title, volume_num, chapter_num FROM chapters WHERE series_id = ? ORDER BY sort_key",
                (series_id,),
            )
        ]

    search_q = clean_search_title(query or series["title"])
    if job_id:
        db.update_job(job_id, progress=0.1, message=f"Searching covers for {series['title']}...")

    chosen: dict[str, Any] | None = None
    volume_covers: list[dict[str, Any]] = []

    if provider == "mangadex" and remote_id:
        chosen = {
            "provider": "mangadex",
            "remote_id": remote_id,
            "title": series["title"],
            "cover_url": cover_url or "",
            "description": "",
            "author": "",
            "status": "",
        }
        volume_covers = fetch_mangadex_volume_covers(remote_id)
    elif cover_url:
        chosen = {
            "provider": provider or "custom",
            "remote_id": remote_id or "",
            "title": series["title"],
            "cover_url": cover_url,
            "description": "",
            "author": "",
            "status": "",
        }
    else:
        candidates = search_cover_candidates(search_q, include_volumes_for_top=False)
        if not candidates or candidates[0]["score"] < 0.42:
            if job_id:
                db.update_job(job_id, status="done", progress=1.0, message=f"No online match for {series['title']}")
            return {
                "matched": False,
                "series_id": series_id,
                "query": search_q,
                "volume_covers_applied": 0,
            }
        chosen = candidates[0]
        if chosen["provider"] == "mangadex":
            try:
                volume_covers = fetch_mangadex_volume_covers(chosen["remote_id"])
            except Exception:
                volume_covers = []

    referer = "https://mangadex.org/" if chosen["provider"] == "mangadex" else None

    # 1. Series primary cover (prefer Vol. 1 official cover if available, else candidate main cover)
    vol_map = {vc["volume"]: vc["url"] for vc in volume_covers if vc.get("volume")}
    series_cover_url = vol_map.get("1") or (volume_covers[0]["url"] if volume_covers else "") or chosen.get("cover_url") or ""

    series_cover_saved = False
    if series_cover_url:
        if job_id:
            db.update_job(job_id, progress=0.35, message=f"Downloading series cover ({chosen['provider']})...")
        try:
            download_cover_to(series_cover_url, bootstrap.thumbs_dir / f"series_{series_id}.webp", referer=referer)
            series_cover_saved = True
        except Exception:
            series_cover_saved = False

    # 2. Match & download per-volume covers for chapters/volumes
    applied_vols = 0
    if vol_map and chapters:
        total_ch = len(chapters)
        for idx, ch in enumerate(chapters, 1):
            vkey = extract_volume_key(
                ch["filename"],
                ch["title"],
                ch.get("volume_num"),
                ch.get("chapter_num"),
            )
            if not vkey and total_ch == 1:
                vkey = "1"
            vurl = vol_map.get(vkey) if vkey else None
            if not vurl:
                continue
            try:
                download_cover_to(vurl, bootstrap.thumbs_dir / f"chapter_{ch['id']}.webp", referer=referer)
                applied_vols += 1
            except Exception:
                pass
            if job_id and (idx % 3 == 0 or idx == total_ch):
                db.update_job(
                    job_id,
                    progress=round(0.4 + 0.55 * (idx / total_ch), 3),
                    message=f"Applied {applied_vols} volume covers for {series['title']}...",
                )
            time.sleep(0.08)

    # 3. Enrich empty series metadata + bump updated_at for browser cache busting
    now = time.time()
    with db.connect() as conn:
        desc = series.get("description") or chosen.get("description") or ""
        author = series.get("author") or chosen.get("author") or ""
        status = series.get("status") or chosen.get("status") or ""
        conn.execute(
            "UPDATE series SET description=?, author=?, status=?, updated_at=? WHERE id=?",
            (desc, author, status, now, series_id),
        )

    res = {
        "matched": True,
        "series_id": series_id,
        "provider": chosen["provider"],
        "matched_title": chosen.get("title") or series["title"],
        "series_cover_saved": series_cover_saved,
        "volume_covers_applied": applied_vols,
        "total_remote_volumes": len(volume_covers),
    }
    if job_id:
        db.update_job(
            job_id,
            status="done",
            progress=1.0,
            message=(
                f"Covers updated ({chosen['provider']}): "
                f"{'series cover + ' if series_cover_saved else ''}{applied_vols} volume cover(s)"
            ),
        )
    return res


def reset_series_covers(series_id: int) -> dict[str, Any]:
    """Delete fetched covers so Koma falls back cleanly to local page-0 covers from CBZ archives."""
    removed = 0
    sthumb = bootstrap.thumbs_dir / f"series_{series_id}.webp"
    if sthumb.exists():
        sthumb.unlink(missing_ok=True)
        removed += 1
    with db.connect() as conn:
        ch_ids = [int(r["id"]) for r in conn.execute("SELECT id FROM chapters WHERE series_id = ?", (series_id,))]
        conn.execute("UPDATE series SET updated_at = ? WHERE id = ?", (time.time(), series_id))
    for cid in ch_ids:
        cthumb = bootstrap.thumbs_dir / f"chapter_{cid}.webp"
        if cthumb.exists():
            cthumb.unlink(missing_ok=True)
            removed += 1
    return {"ok": True, "removed": removed}
