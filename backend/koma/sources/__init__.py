from __future__ import annotations

from .base import MangaSource, RemoteChapter, RemoteSeries
from .mangadex import MangaDexSource

_SOURCES: dict[str, MangaSource] = {}


def register_source(src: MangaSource) -> None:
    _SOURCES[src.id] = src


def get_source(source_id: str) -> MangaSource:
    if source_id not in _SOURCES:
        raise KeyError(f"Unknown source: {source_id}")
    return _SOURCES[source_id]


def list_sources() -> list[dict]:
    return [
        {
            "id": s.id,
            "name": s.name,
            "langs": s.langs,
            "base_url": s.base_url,
        }
        for s in _SOURCES.values()
    ]


# Built-in sources
register_source(MangaDexSource())

__all__ = [
    "MangaSource",
    "RemoteSeries",
    "RemoteChapter",
    "register_source",
    "get_source",
    "list_sources",
]
