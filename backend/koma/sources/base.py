from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field


@dataclass
class RemoteSeries:
    source_id: str
    remote_id: str
    title: str
    cover_url: str = ""
    description: str = ""
    author: str = ""
    status: str = ""
    tags: list[str] = field(default_factory=list)
    year: int | None = None
    content_rating: str = ""


@dataclass
class RemoteChapter:
    remote_id: str
    title: str
    chapter: str = ""
    volume: str = ""
    lang: str = "en"
    scanlator: str = ""
    published_at: str = ""
    pages: int = 0


class MangaSource(ABC):
    """Suwayomi-style extensible source adapter interface."""

    id: str = ""
    name: str = ""
    langs: list[str] = ["en", "ja"]
    base_url: str = ""

    @abstractmethod
    def search(
        self,
        query: str,
        limit: int = 24,
        offset: int = 0,
        *,
        included_tags: list[str] | None = None,
        excluded_tags: list[str] | None = None,
        content_ratings: list[str] | None = None,
        status: str | None = None,
        sort: str | None = None,
    ) -> list[RemoteSeries]:
        ...

    @abstractmethod
    def get_popular(self, limit: int = 24, offset: int = 0) -> list[RemoteSeries]:
        ...

    def get_tags(self) -> list[dict[str, str]]:
        """Optional list of filterable tags: [{id, name, group}]."""
        return []

    @abstractmethod
    def get_series(self, remote_id: str) -> RemoteSeries:
        ...

    @abstractmethod
    def get_chapters(self, remote_id: str, lang: str = "en") -> list[RemoteChapter]:
        ...

    @abstractmethod
    def get_page_urls(self, remote_chapter_id: str) -> list[str]:
        ...

    def image_headers(self) -> dict[str, str]:
        return {"User-Agent": "Koma/0.1 (self-hosted manga reader)"}
