# Koma (コマ)

A lightweight, self-hosted **Manga & Webtoon Server** built in Python (FastAPI) + React (PWA) with:

- **Zero-BS Folder Scanner:** One folder = one series. Natural sorting of `.cbz` / `.zip` / image folders. No broken filename splits or ghost `"Unavailable"` entries.
- **Fast Manga & Webtoon Reader:**
  - **RTL / LTR 2-Page Spreads** with automatic wide-spread detection and 1-click cover offset
  - **Single Page** mode and seamless **Webtoon** vertical long-strip scrolling
  - Per-series reader preferences, instant next-6-page preloading, keyboard shortcuts (`←/→`, `Space`, `D`, `S`, `W`, `C`, `T`, `F`), and touch/PWA support
- **Built-In ONNX Visual Tag Classifier:** Auto-tags series (including untagged raws) using WD14 / WD-v3 ONNX models (`SmilingWolf/wd-vit-tagger-v3` or any custom `.onnx`), unlocking booru-style include/exclude tag search, rating filters, and cosine-similarity *"Similar Series"* recommendations.
- **Interactive & Background AI Manga Translation:** Combines an ONNX RT-DETR speech-bubble detector (`ogkalu/comic-text-and-bubble-detector`) with **any OpenAI-compatible Vision LLM** (Ollama, vLLM, llama.cpp, Basalt/Lapilli, OpenRouter, OpenAI). Translate a single page on demand (`T`) or queue entire chapters/series in the background with optional LLM idle-checking. Renders non-destructive interactive speech-bubble overlays (hover/click to see original text) while keeping source `.cbz` files untouched.
- **Extensible Suwayomi-Style Auto-Fetcher:** Clean `MangaSource` plugin interface (with MangaDex v5 built in) + scheduled background update checker and `.cbz` download queue.

---

## Quick Start (Docker)

```bash
git clone https://github.com/Techannel/koma.git
cd koma
cp .env.example .env
# Edit docker-compose.yml volume mount to point to your manga folder
docker compose up -d --build
```

Open **http://localhost:5050**, open **Settings** to verify your library directory and optional Vision LLM endpoint, and start reading.

---

## Manual Setup (Linux / macOS)

### 1. Build the Frontend
```bash
cd frontend
npm install
npm run build
```

### 2. Run the Backend
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

KOMA_LIBRARY_DIRS=/path/to/manga \
KOMA_DATA_DIR=./data \
KOMA_PORT=5050 \
python -m koma.main
```

---

## Configuration

All runtime settings can be edited directly in the **Settings** web UI (persisted in SQLite). Bootstrap environment variables (see `.env.example`):

| Variable | Default | Description |
| :--- | :--- | :--- |
| `KOMA_HOST` | `0.0.0.0` | Bind address |
| `KOMA_PORT` | `5050` | HTTP port |
| `KOMA_DATA_DIR` | `./data` | SQLite DB, cover thumbnail cache, ONNX model cache |
| `KOMA_LIBRARY_DIRS` | *(empty)* | Comma-separated initial library paths |
| `KOMA_DOWNLOAD_DIR` | *(first library)* | Where auto-fetched `.cbz` chapters are saved |

### Adding Custom Sources
Drop a new subclass of `MangaSource` in `backend/koma/sources/` implementing `search`, `get_popular`, `get_series`, `get_chapters`, and `get_page_urls`, then register it with `register_source(...)`.

---

## License
MIT
