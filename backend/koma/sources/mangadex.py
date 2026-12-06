from __future__ import annotations

import time
from typing import Any

import httpx

from .base import MangaSource, RemoteChapter, RemoteSeries


class MangaDexSource(MangaSource):
    """Official MangaDex API v5 source adapter."""

    id = "mangadex"
    name = "MangaDex"
    langs = ["en", "ja", "it", "es", "fr", "de", "pt-br"]
    base_url = "https://api.mangadex.org"

    def __init__(self) -> None:
        self._headers = {"User-Agent": "Koma/0.1 (self-hosted manga reader)"}

    def _get(self, path: str, params: list[tuple[str, Any]] | dict[str, Any] | None = None) -> dict[str, Any]:
        r = httpx.get(
            f"{self.base_url}{path}",
            params=params,
            headers=self._headers,
            timeout=20.0,
        )
        r.raise_for_status()
        return r.json()

    def _parse_series(self, item: dict[str, Any]) -> RemoteSeries:
        attrs = item.get("attributes") or {}
        titles = attrs.get("title") or {}
        title = (
            titles.get("en")
            or titles.get("ja-ro")
            or titles.get("ja")
            or (next(iter(titles.values())) if titles else item.get("id", "Untitled"))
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
        cover_url = (
            f"https://uploads.mangadex.org/covers/{mid}/{cover_file}.256.jpg"
            if cover_file
            else ""
        )
        tags = []
        for t in attrs.get("tags") or []:
            tname = (t.get("attributes") or {}).get("name", {}).get("en")
            if tname:
                tags.append(tname)

        return RemoteSeries(
            source_id=self.id,
            remote_id=mid,
            title=str(title),
            cover_url=cover_url,
            description=str(desc),
            author=str(author),
            status=str(attrs.get("status") or ""),
            tags=tags,
            year=attrs.get("year"),
            content_rating=str(attrs.get("contentRating") or ""),
        )

    def search(self, query: str, limit: int = 24, offset: int = 0) -> list[RemoteSeries]:
        params: list[tuple[str, Any]] = [
            ("title", query),
            ("limit", min(50, limit)),
            ("offset", offset),
            ("includes[]", "cover_art"),
            ("includes[]", "author"),
            ("contentRating[]", "safe"),
            ("contentRating[]", "suggestive"),
            ("contentRating[]", "erotica"),
            ("order[relevance]", "desc"),
        ]
        data = self._get("/manga", params=params)
        return [self._parse_series(it) for it in data.get("data") or []]

    def get_popular(self, limit: int = 24, offset: int = 0) -> list[RemoteSeries]:
        params: list[tuple[str, Any]] = [
            ("limit", min(50, limit)),
            ("offset", offset),
            ("includes[]", "cover_art"),
            ("includes[]", "author"),
            ("contentRating[]", "safe"),
            ("contentRating[]", "suggestive"),
            ("contentRating[]", "erotica"),
            ("order[followedCount]", "desc"),
        ]
        data = self._get("/manga", params=params)
        return [self._parse_series(it) for it in data.get("data") or []]

    def get_series(self, remote_id: str) -> RemoteSeries:
        params: list[tuple[str, Any]] = [
            ("includes[]", "cover_art"),
            ("includes[]", "author"),
        ]
        data = self._get(f"/manga/{remote_id}", params=params)
        return self._parse_series(data["data"])

    def get_chapters(self, remote_id: str, lang: str = "en") -> list[RemoteChapter]:
        out: list[RemoteChapter] = []
        offset = 0
        while offset < 1500:
            params: list[tuple[str, Any]] = [
                ("translatedLanguage[]", lang),
                ("limit", 100),
                ("offset", offset),
                ("includes[]", "scanlation_group"),
                ("order[chapter]", "asc"),
                ("contentRating[]", "safe"),
                ("contentRating[]", "suggestive"),
                ("contentRating[]", "erotica"),
                ("contentRating[]", "pornographic"),
            ]
            data = self._get(f"/manga/{remote_id}/feed", params=params)
            rows = data.get("data") or []
            for r in rows:
                attrs = r.get("attributes") or {}
                # Skip external-only chapters (e.g. MangaPlus external links with 0 hosted pages)
                if attrs.get("externalUrl") or not attrs.get("pages"):
                    continue
                group = ""
                for rel in r.get("relationships") or []:
                    if rel.get("type") == "scanlation_group":
                        group = (rel.get("attributes") or {}).get("name") or ""
                        break
                ch_num = str(attrs.get("chapter") or "")
                vol_num = str(attrs.get("volume") or "")
                ctitle = str(attrs.get("title") or "").strip()
                out.append(
                    RemoteChapter(
                        remote_id=r["id"],
                        title=ctitle,
                        chapter=ch_num,
                        volume=vol_num,
                        lang=lang,
                        scanlator=group,
                        published_at=str(attrs.get("publishAt") or ""),
                        pages=int(attrs.get("pages") or 0),
                    )
                )
            total = int(data.get("total") or 0)
            offset += len(rows)
            if not rows or offset >= total:
                break
            time.sleep(0.25)

        # Deduplicate duplicate chapter numbers (prefer highest page count / newest)
        dedup: dict[str, RemoteChapter] = {}
        for ch in out:
            key = ch.chapter or ch.remote_id
            prev = dedup.get(key)
            if not prev or ch.pages > prev.pages:
                dedup[key] = ch
        return list(dedup.values())

    def get_page_urls(self, remote_chapter_id: str) -> list[str]:
        data = self._get(f"/at-home/server/{remote_chapter_id}")
        base = data["baseUrl"]
        ch = data["chapter"]
        ch_hash = ch["hash"]
        files = ch.get("data") or ch.get("dataSaver") or []
        mode = "data" if ch.get("data") else "data-saver"
        return [f"{base}/{mode}/{ch_hash}/{fn}" for fn in files]

    def image_headers(self) -> dict[str, str]:
        return {
            "User-Agent": "Koma/0.1 (self-hosted manga reader)",
            "Referer": "https://mangadex.org/",
        }
