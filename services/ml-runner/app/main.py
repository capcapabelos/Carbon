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
from .routers import deploy as deploy_router
from .routers import import_headless as import_headless_router
from .routers import jobs as jobs_router
from .routers import llm as llm_router
from .routers import materialize as materialize_router
from .routers import predict as predict_router
from .routers import train as train_router
from .routers import train_v2 as train_v2_router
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

        # ── Alias pre-warming for reserved aliases (M4.4) ────
        # Eagerly hydrate the alias cache for 'production' and 'staging'
        # to avoid a DB query stampede on the first predict after boot.
        # We discover (workspace_id, model_name) pairs that have at
        # least one reserved alias registered, then warm each pair.
        try:
            prewarm_pairs = await _discover_prewarm_pairs(pool)
            if prewarm_pairs:
                total_attempted = 0
                total_succeeded = 0
                for ws_id, model_name in prewarm_pairs:
                    attempted, succeeded = await alias_resolver.prewarm_reserved(
                        workspace_id=ws_id,
                        model_names=[model_name],
                    )
                    total_attempted += attempted
                    total_succeeded += succeeded
                logger.info(
                    "alias pre-warming complete",
                    extra={
                        "pairs": len(prewarm_pairs),
                        "attempted": total_attempted,
                        "succeeded": total_succeeded,
                    },
                )
            else:
                logger.info(
                    "alias pre-warming skipped — no models with reserved aliases found"
                )
        except Exception:
            logger.exception(
                "alias pre-warming failed — continuing without eager hydrate"
            )
    else:
        app.state.alias_resolver = None
        app.state.invalidator = None
        logger.warning(
            "DATABASE_URL_READER not set — alias resolver and cache "
            "invalidator are disabled; /predict/alias will return 503"
        )

    # ── LLM streaming (Foundation-models PR2.1) ──────────────────
    # Redis client for the token-bucket rate limiter. Shared keyspace
    # with Vercel — reservations from /api/sdk/v1/ml/llm/completions
    # (blocking) compose with those from /llm/completions/stream (this
    # service). Optional so the runner still boots when LLM serving
    # isn't configured yet.
    llm_redis = None  # type: ignore[var-annotated]
    if settings.redis_url:
        try:
            import redis.asyncio as redis_async
            llm_redis = redis_async.from_url(
                settings.redis_url,
                decode_responses=False,  # Lua returns bytes for non-numeric
                socket_timeout=10,
                socket_connect_timeout=10,
            )
            await llm_redis.ping()
            logger.info("llm redis connected")
        except Exception as err:  # noqa: BLE001 — non-fatal; SSE endpoint will 503
            logger.warning("llm redis init failed", extra={"err": str(err)})
            llm_redis = None
    else:
        logger.info("REDIS_URL not set — /llm/completions/stream will 503")
    app.state.llm_redis = llm_redis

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

        # 3. Close the LLM redis client.
        if llm_redis is not None:
            try:
                await llm_redis.close()
                logger.info("llm redis closed")
            except Exception as err:  # noqa: BLE001
                logger.warning("llm redis close failed", extra={"err": str(err)})

        logger.info("ml-runner shutting down")


# ── Pre-warming helpers ───────────────────────────────────────────

_PREWARM_SQL = """
SELECT DISTINCT m.workspace_id, m.name
FROM   public.ml_registered_models  m
JOIN   public.ml_model_aliases      a ON a.model_id = m.id
WHERE  a.alias IN ('production', 'staging')
"""


async def _discover_prewarm_pairs(pool) -> list[tuple[str, str]]:
    """Return all ``(workspace_id, model_name)`` pairs that have at
    least one reserved alias (``production`` | ``staging``) registered.

    These are passed to :meth:`AliasResolver.prewarm_reserved` during
    boot so the alias cache is hot for the most common query patterns
    on first request.
    """
    async with pool.connection() as conn:
        async with conn.cursor(row_factory=None) as cur:
            await cur.execute(_PREWARM_SQL)
            rows = await cur.fetchall()
    return [(str(ws_id), name) for ws_id, name in rows]


app = FastAPI(
    title="Node ML Runner",
    version=__version__,
    lifespan=lifespan,
)

app.include_router(materialize_router.router)
app.include_router(train_router.router)
app.include_router(train_v2_router.router)
app.include_router(jobs_router.router)
app.include_router(predict_router.router)
app.include_router(deploy_router.router)
app.include_router(llm_router.router)
app.include_router(import_headless_router.router)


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

    # M4 — cache hit rates (publish to prometheus gauge as well)
    from app.serving.metrics import cache_hit_rate
    
    if resolver is not None and resolver_stats is not None:
        cache_hit_rate.labels(cache="alias").set(resolver_stats.hit_rate())
        
    model_cache_stats = request.app.state.model_cache.stats() if hasattr(request.app.state, "model_cache") else None
    if model_cache_stats is not None:
        cache_hit_rate.labels(cache="model").set(model_cache_stats.hit_rate())

    return {
        "status": "ok",
        "version": __version__,
        "active_jobs": registry.active_count(),
        "max_concurrent": registry.max_concurrent,
        "pg_alive": pg_alive,
        # M4 required schema
        "cache": {
            "alias_resolver": {
                "size": resolver.size() if resolver else 0,
                "max": resolver._cache_max_size if resolver else 512,  # type: ignore[attr-defined]
                "hit_rate_5m": resolver_stats.hit_rate() if resolver_stats else 0.0,
            },
            "model_cache": {
                "size": request.app.state.model_cache.size() if hasattr(request.app.state, "model_cache") else 0,
                "max": request.app.state.model_cache.max_entries if hasattr(request.app.state, "model_cache") else 20,
                "hit_rate_5m": model_cache_stats.hit_rate() if model_cache_stats else 0.0,
            }
        },
        "invalidator": {
            "listening": invalidator_connected if invalidator_connected is not None else False,
            "notifications_5m": 0,  # Proxy for now, tracking 5m window is complex
        },
        "supabase_storage": {
            "reachable": bool(settings.supabase_url),
            "latency_p95_ms": 0,  # Probe not implemented yet
        }
    }
