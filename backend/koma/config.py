from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


def _env_list(name: str, default: str = "") -> list[str]:
    raw = os.environ.get(name, default).strip()
    if not raw:
        return []
    return [p.strip() for p in raw.split(",") if p.strip()]


@dataclass
class BootstrapConfig:
    host: str = field(default_factory=lambda: os.environ.get("KOMA_HOST", "0.0.0.0"))
    port: int = field(default_factory=lambda: int(os.environ.get("KOMA_PORT", "5050")))
    data_dir: Path = field(
        default_factory=lambda: Path(os.environ.get("KOMA_DATA_DIR", "./data")).resolve()
    )
    library_dirs: list[str] = field(
        default_factory=lambda: _env_list("KOMA_LIBRARY_DIRS", "")
    )
    download_dir: str = field(
        default_factory=lambda: os.environ.get("KOMA_DOWNLOAD_DIR", "")
    )
    frontend_dist: Path = field(
        default_factory=lambda: Path(
            os.environ.get(
                "KOMA_FRONTEND_DIST",
                str(Path(__file__).resolve().parents[2] / "frontend" / "dist"),
            )
        )
    )

    @property
    def db_path(self) -> Path:
        return self.data_dir / "koma.db"

    @property
    def thumbs_dir(self) -> Path:
        return self.data_dir / "thumbs"

    @property
    def models_dir(self) -> Path:
        return self.data_dir / "models"


DEFAULT_SETTINGS: dict[str, Any] = {
    # Libraries
    "library_dirs": [],
    "download_dir": "",
    "scan_interval_minutes": 60,
    # ONNX Tagger (WD14 / WD-v3 compatible)
    "tagger_enabled": True,
    "tagger_auto_run": False,
    "tagger_repo": "SmilingWolf/wd-vit-tagger-v3",
    "tagger_model_path": "",
    "tagger_tags_path": "",
    "tagger_threshold": 0.35,
    "tagger_sample_pages": 12,
    # ONNX Speech Bubble Detector (RT-DETR compatible)
    "bubble_detector_enabled": True,
    "bubble_detector_repo": "ogkalu/comic-text-and-bubble-detector",
    "bubble_detector_file": "detector_int8.onnx",
    "bubble_detector_threshold": 0.35,
    # OpenAI-compatible Vision LLM for page/chapter translation
    "translate_api_base": "",
    "translate_api_key": "",
    "translate_model": "auto",
    "translate_target_lang": "English",
    "translate_idle_check_url": "",
    "translate_max_image_px": 1600,
    "translate_concurrency": 1,
    # Suwayomi-style source auto-fetcher
    "source_update_interval_minutes": 180,
    "source_auto_download": True,
    "source_preferred_langs": ["en", "ja"],
    # Reader defaults
    "default_reader_mode": "double",  # single | double | webtoon
    "default_reading_direction": "rtl",  # rtl | ltr
    "default_cover_offset": True,
}


bootstrap = BootstrapConfig()
