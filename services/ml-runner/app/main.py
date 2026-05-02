"""FastAPI app entry point.

PR4.2.1 — service skeleton + /health + bearer auth scaffolding.
PR4.2.2 — Postgres pool wired through lifespan; /health reports pg_alive.
PR4.2.5 — JobRegistry + storage uploader hookup; /materialize and /jobs
          routers registered.
PR6.4   — ModelCache wired into lifespan; /predict router registered.
"""

import logging
from contextlib import asynccontextmanager
from pathlib import Path
from typing import AsyncIterator

from fastapi import FastAPI, Request

from . import __version__
from .config import get_settings
from .jobs import JobRegistry
from .logging_setup import setup_logging
from .pg import AsyncPgClient, create_pg_pool
from .routers import jobs as jobs_router
from .routers import materialize as materialize_router
from .routers import predict as predict_router
from .routers import train as train_router
from .serving.model_cache import ModelCache, _DownloadInfo
from .storage import download_file_from_signed_url, upload_file_to_signed_url
from .training.persist import load_model

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    setup_logging(settings.log_level)
    logger.info(
        "ml-runner starting",
        extra={
            "version": __version__,
            "port": settings.port,
            "max_concurrent": settings.max_concurrent_jobs,
            "has_db": settings.database_url_reader is not None,
        },
    )

    if settings.sentry_dsn:
        try:
            import sentry_sdk

            sentry_sdk.init(dsn=settings.sentry_dsn, traces_sample_rate=0.1)
            logger.info("sentry initialized")
        except Exception as err:  # noqa: BLE001 — third-party init shouldn't crash boot
            logger.warning("sentry init failed", extra={"err": str(err)})

    # ── Postgres pool (PR4.2.2) ──
    pg_client: AsyncPgClient | None = None
    if settings.database_url_reader:
        try:
            pool = await create_pg_pool(settings.database_url_reader)
            pg_client = AsyncPgClient(pool)
            logger.info("postgres pool ready")
        except Exception as err:  # noqa: BLE001 — surface the err but keep serving
            logger.error(
                "postgres pool init failed — /health will report pg_alive=false",
                extra={"err": str(err)},
            )
    else:
        logger.warning(
            "DATABASE_URL_READER not set — pg-dependent endpoints will be unreachable",
        )

    app.state.pg = pg_client

    # ── JobRegistry + storage uploader (PR4.2.5) ──
    # Tests override .storage_uploader to inject a fake; production uses
    # the real signed-URL PUT helper from app/storage.py.
    app.state.jobs = JobRegistry(max_concurrent=settings.max_concurrent_jobs)
    app.state.storage_uploader = upload_file_to_signed_url

    # ── Model cache (PR6.3) ──
    # The cache is async-safe; we pass DI hooks that wrap the storage
    # download helper into the minimal _DownloadInfo shape and the
    # algorithm-agnostic load_model from PR6.2.
    async def _download_adapter(
        signed_url: str, target_path, *, expected_sha256=None,
    ) -> _DownloadInfo:
        result = await download_file_from_signed_url(
            signed_url, target_path, expected_sha256=expected_sha256,
        )
        return _DownloadInfo(
            sha256=result.sha256,
            bytes_downloaded=result.bytes_downloaded,
        )

    app.state.model_cache = ModelCache(
        cache_dir=Path(settings.model_cache_dir),
        max_entries=settings.model_cache_max_entries,
        download_fn=_download_adapter,
        load_fn=load_model,
    )
    logger.info(
        "model cache ready",
        extra={
            "max_entries": settings.model_cache_max_entries,
            "cache_dir": settings.model_cache_dir,
        },
    )

    try:
        yield
    finally:
        if pg_client is not None:
            try:
                await pg_client.pool.close()
                logger.info("postgres pool closed")
            except Exception as err:  # noqa: BLE001
                logger.warning("postgres pool close failed", extra={"err": str(err)})
        logger.info("ml-runner shutting down")


app = FastAPI(
    title="Storely ML Runner",
    version=__version__,
    lifespan=lifespan,
)

app.include_router(materialize_router.router)
app.include_router(train_router.router)
app.include_router(jobs_router.router)
app.include_router(predict_router.router)


@app.get("/health")
async def health(request: Request) -> dict[str, object]:
    """Public liveness/readiness probe.

    Reports the Postgres pool status so orchestrators can distinguish
    "service alive but DB unreachable" (pg_alive=false → degraded) from
    "fully ready" (pg_alive=true). Always returns 200 — it's a status
    report, not a gate. Use /health for readiness probes that should
    fail when ``pg_alive`` is false.
    """
    settings = get_settings()
    pg: AsyncPgClient | None = request.app.state.pg
    pg_alive = await pg.ping() if pg is not None else False
    registry: JobRegistry = request.app.state.jobs

    return {
        "status": "ok",
        "version": __version__,
        "active_jobs": registry.active_count(),
        "max_concurrent": registry.max_concurrent,
        "pg_alive": pg_alive,
    }
