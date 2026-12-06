from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from . import __version__
from .config import bootstrap
from .db import db
from .routes import library, sources, system, translate
from .worker import worker


@asynccontextmanager
async def lifespan(_app: FastAPI):
    db.init()
    worker.start()
    try:
        yield
    finally:
        worker.stop()


app = FastAPI(
    title="Koma",
    version=__version__,
    description="Self-hosted Manga & Webtoon Server with ONNX Tagging, AI Translation & Auto-Fetching",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(library.router)
app.include_router(translate.router)
app.include_router(sources.router)
app.include_router(system.router)

# Serve built React SPA if present
dist = bootstrap.frontend_dist
if dist.exists() and (dist / "index.html").exists():
    assets_dir = dist / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        candidate = dist / full_path
        if full_path and candidate.exists() and candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(dist / "index.html")


def run() -> None:
    import uvicorn

    uvicorn.run(
        "koma.main:app",
        host=bootstrap.host,
        port=bootstrap.port,
        log_level="info",
    )


if __name__ == "__main__":
    run()
