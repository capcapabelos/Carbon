"""Slim ml-runner entrypoint — SOLO el router de lakehouse + /health.

Para el E2E de dataspaces (Fase 4) sin instalar el stack ML (AutoGluon, sklearn,
xgboost…). `app.main:app` importa todos los routers (train/predict → ML), así que
aquí montamos únicamente el router de lakehouse y su estado mínimo.

Build:  docker build -f services/ml-runner/Dockerfile.lakehouse -t ml-runner-lakehouse services/ml-runner
Run:    con LAKEHOUSE_* + ML_RUNNER_TOKEN + (opcional) DATABASE_URL_READER en el entorno.
"""
import asyncio
import logging
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from typing import AsyncIterator

from fastapi import FastAPI

from .config import get_settings
from .logging_setup import setup_logging
from .routers import lakehouse as lakehouse_router

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    setup_logging(settings.log_level)
    # Los endpoints de lakehouse no dependen de PG (el catálogo se resuelve por
    # LAKEHOUSE_CATALOG_URI), pero sí del executor + semáforo de admisión de ingest.
    app.state.pg = None
    app.state.ingest_executor = ThreadPoolExecutor(
        max_workers=settings.max_concurrent_ingest,
        thread_name_prefix="lakehouse-ingest",
    )
    app.state.ingest_semaphore = asyncio.Semaphore(settings.max_concurrent_ingest)
    logger.info(
        "ml-runner (lakehouse-slim) ready",
        extra={"max_concurrent_ingest": settings.max_concurrent_ingest},
    )
    try:
        yield
    finally:
        app.state.ingest_executor.shutdown(wait=True)
        logger.info("ml-runner (lakehouse-slim) shutting down")


app = FastAPI(title="Node ML Runner (lakehouse-slim)", lifespan=lifespan)
app.include_router(lakehouse_router.router)


@app.get("/health")
async def health() -> dict:
    return {"status": "ok", "mode": "lakehouse-slim"}
