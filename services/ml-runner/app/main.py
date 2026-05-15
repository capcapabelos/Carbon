"""FastAPI app entry point.

PR4.2.1 — service skeleton + /health + bearer auth scaffolding.
PR4.2.2 — Postgres pool wired through lifespan; /health reports pg_alive.
PR4.2.5 — JobRegistry + storage uploader hookup; /materialize and /jobs
          routers registered.
PR6.4   — ModelCache wired into lifespan; /predict router registered.
M4      — AliasResolver + CacheInvalidator wired; /predict/alias route live.
"""

import asyncio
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
from .serving.alias_resolver import AliasResolver
from fastapi.responses import PlainTextResponse
from .serving.invalidator import CacheInvalidator
from .serving.metrics import alias_invalidations, legacy_registry_hits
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

    model_cache = ModelCache(
        cache_dir=Path(settings.model_cache_dir),
        max_entries=settings.model_cache_max_entries,
        download_fn=_download_adapter,
        load_fn=load_model,
    )
    app.state.model_cache = model_cache
    logger.info(
        "model cache ready",
        extra={
            "max_entries": settings.model_cache_max_entries,
            "cache_dir": settings.model_cache_dir,
        },
    )

    # ── Alias resolver + cache invalidator (M4) ──
    # AliasResolver uses the shared PG pool for cache-miss DB queries.
    # CacheInvalidator opens a *dedicated* persistent connection for
    # LISTEN/NOTIFY — it must not share with the pool.
    alias_resolver: AliasResolver | None = None
    invalidator_task: asyncio.Task | None = None  # type: ignore[type-arg]

    if pg_client is not None:
        pool = pg_client.pool  # psycopg3 AsyncConnectionPool
        alias_resolver = AliasResolver(
            pg_pool=pool,
            max_entries=settings.alias_cache_max_entries,
        )
        app.state.alias_resolver = alias_resolver
        logger.info(
            "alias resolver ready",
            extra={"max_entries": settings.alias_cache_max_entries},
        )

        invalidator = CacheInvalidator(
            dsn=settings.database_url_reader,  # type: ignore[arg-type]
            alias_resolver=alias_resolver,
            model_cache=model_cache,
        )
        app.state.invalidator = invalidator
        invalidator_task = asyncio.create_task(
            invalidator.run(), name="cache-invalidator"
        )
        logger.info("cache invalidator started")
    else:
        app.state.alias_resolver = None
        app.state.invalidator = None
        logger.warning(
            "DATABASE_URL_READER not set — alias resolver and cache "
            "invalidator are disabled; /predict/alias will return 503"
        )

    try:
        yield
    finally:
        # ── Shutdown sequence (order matters) ──
        # 1. Stop invalidator first — it holds its own PG connection.
        if invalidator_task is not None and not invalidator_task.done():
            invalidator.stop()
            try:
                await asyncio.wait_for(invalidator.wait_stopped(), timeout=5.0)
            except asyncio.TimeoutError:
                invalidator_task.cancel()
            logger.info("cache invalidator stopped")

        # 2. Close the pool after the invalidator is gone.
        if pg_client is not None:
            try:
                await pg_client.pool.close()
                logger.info("postgres pool closed")
            except Exception as err:  # noqa: BLE001
                logger.warning("postgres pool close failed", extra={"err": str(err)})
        logger.info("ml-runner shutting down")


app = FastAPI(
    title="Node ML Runner",
    version=__version__,
    lifespan=lifespan,
)

app.include_router(materialize_router.router)
app.include_router(train_router.router)
app.include_router(jobs_router.router)
app.include_router(predict_router.router)


@app.get("/metrics")
async def prometheus_metrics() -> PlainTextResponse:
    """Prometheus /metrics endpoint.

    Exposes all registered ``ml_*`` counters and histograms in
    OpenMetrics text format.  Scraped by Prometheus or consumed
    by any OpenMetrics-compatible collector.
    """
    from prometheus_client import generate_latest

    return PlainTextResponse(
        content=generate_latest().decode("utf-8"),
        media_type="text/plain; version=0.0.4",
    )


@app.get("/health")
async def health(request: Request) -> dict[str, object]:
    """Public liveness/readiness probe.

    Reports the Postgres pool, model cache, alias resolver, and
    invalidator status so orchestrators and operators can distinguish
    degraded states without querying multiple endpoints.

    Always returns HTTP 200 — it's a status report, not a hard gate.
    """
    settings = get_settings()
    pg: AsyncPgClient | None = request.app.state.pg
    pg_alive = await pg.ping() if pg is not None else False
    registry: JobRegistry = request.app.state.jobs

    # M4 — alias resolver stats
    resolver: AliasResolver | None = getattr(request.app.state, "alias_resolver", None)
    resolver_stats = resolver.stats() if resolver is not None else None

    # M4 — invalidator connection status
    invalidator: CacheInvalidator | None = getattr(request.app.state, "invalidator", None)
    invalidator_connected = invalidator.connected if invalidator is not None else None

    return {
        "status": "ok",
        "version": __version__,
        "active_jobs": registry.active_count(),
        "max_concurrent": registry.max_concurrent,
        "pg_alive": pg_alive,
        # M4 additions
        "alias_resolver": {
            "enabled": resolver is not None,
            "size": resolver.size() if resolver is not None else 0,
            "hits": resolver_stats.hits if resolver_stats else 0,
            "misses": resolver_stats.misses if resolver_stats else 0,
            "hit_rate": resolver_stats.hit_rate() if resolver_stats else 0.0,
            "invalidations": resolver_stats.invalidations if resolver_stats else 0,
        },
        "cache_invalidator": {
            "enabled": invalidator is not None,
            "connected": invalidator_connected,
        },
    }
