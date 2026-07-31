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
import os
from concurrent.futures import ThreadPoolExecutor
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
from .routers import lakehouse as lakehouse_router
from .routers import llm as llm_router
from .routers import materialize as materialize_router
from .routers import predict as predict_router
from .routers import train as train_router
from .routers import train_v2 as train_v2_router
from .serving.alias_resolver import AliasResolver
from fastapi.responses import JSONResponse, PlainTextResponse
from .serving.health_loop import HealthLoop, HealthState
from .serving.invalidator import CacheInvalidator
from .serving.metrics import alias_invalidations, legacy_registry_hits
from .serving.model_cache import ModelCache, _DownloadInfo
from .serving.signed_url import mint_signed_download_url
from .serving.warmup import warm_pinned_aliases
from .storage import download_file_from_signed_url, upload_file_to_signed_url
from .training.algorithms import get_algorithm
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

    # ── Lakehouse ingest admission control (Fase 4 · G2) ──
    # A dedicated ThreadPoolExecutor isolates the blocking chunk-flush / catalog
    # work of /lakehouse/ingest from the default executor shared by reads,
    # checksums and health. The semaphore bounds concurrent ingests → bounds peak
    # RAM (one chunk buffer per in-flight ingest). Both are per-process; if the
    # service is ever scaled to replicas the bound is per-replica.
    ingest_executor = ThreadPoolExecutor(
        max_workers=settings.max_concurrent_ingest,
        thread_name_prefix="lakehouse-ingest",
    )
    app.state.ingest_executor = ingest_executor
    app.state.ingest_semaphore = asyncio.Semaphore(settings.max_concurrent_ingest)
    logger.info(
        "lakehouse ingest admission ready",
        extra={
            "max_concurrent_ingest": settings.max_concurrent_ingest,
            "acquire_timeout_s": settings.ingest_acquire_timeout_s,
        },
    )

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
        max_pinned=settings.model_cache_max_pinned,
        download_fn=_download_adapter,
        load_fn=load_model,
    )
    app.state.model_cache = model_cache
    logger.info(
        "model cache ready",
        extra={
            "max_entries": settings.model_cache_max_entries,
            "max_pinned": settings.model_cache_max_pinned,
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

    # ── H2 — Warm-on-boot for pinned (live) deployments ───────────
    # Readiness contract:
    #   warmup_complete=False  ⇒  /health returns 503 ("warming") so
    #                             Railway / load-balancers don't route
    #                             /predict traffic at us yet.
    #   warmup_complete=True   ⇒  /health returns 200 and pinned models
    #                             are resident; cold-load window closed.
    #
    # Conditions under which we skip warmup (defaults to True so the
    # service still boots):
    #   * No PG pool (DATABASE_URL_READER unset) — nothing to query.
    #   * No Supabase credentials — can't mint signed URLs anyway.
    #
    # Any failure during warmup is logged but does NOT prevent the
    # service from coming up — a broken deployment can be fixed via
    # a fresh /deploy probe once traffic resumes.
    app.state.warmup_complete = True
    app.state.warmup_report = None

    have_pg = pg_client is not None
    have_supabase = bool(
        settings.supabase_url and settings.supabase_service_role_key,
    )
    if have_pg and have_supabase:
        app.state.warmup_complete = False
        logger.info("starting warm-on-boot sweep")

        async def _bound_mint(*, bucket: str, object_path: str, ttl_seconds: int) -> str:
            return await mint_signed_download_url(
                supabase_url=settings.supabase_url,  # type: ignore[arg-type]
                service_key=settings.supabase_service_role_key,  # type: ignore[arg-type]
                bucket=bucket,
                object_path=object_path,
                ttl_seconds=ttl_seconds,
            )

        try:
            report = await warm_pinned_aliases(
                pool=pg_client.pool,  # type: ignore[union-attr]
                cache=model_cache,
                mint_signed_url=_bound_mint,
                bucket=settings.ml_models_bucket,
                # Long-lived URL: warmup mints once per artifact and may
                # take seconds for large tarballs; 1h gives generous slack
                # without meaningfully widening revocation exposure.
                ttl_seconds=3600,
                concurrency=4,
            )
            app.state.warmup_report = report
            logger.info(
                "warm-on-boot complete",
                extra=report.summary(),
            )
        except Exception as err:  # noqa: BLE001 — never let warmup fail boot
            logger.exception("warm-on-boot raised — continuing without warmup")
            app.state.warmup_report = None
        finally:
            app.state.warmup_complete = True
    elif have_pg and not have_supabase:
        logger.warning(
            "SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set — "
            "warm-on-boot skipped; first /predict will pay cold-load cost",
        )
    else:
        logger.info(
            "warm-on-boot skipped — DATABASE_URL_READER not configured",
        )

    # ── H3 — Background health loop ─────────────────────────────
    # Re-runs synth-row predict against every pinned cache entry on
    # ``health_loop_interval_seconds`` so the observability endpoint
    # reflects current health, not the deploy-time snapshot. In-memory
    # only — Node reads results via /serving/observability and joins
    # with the DB-persisted last_health_* columns.
    #
    # Skip when interval <= 0 (test override) or when there's no model
    # cache (defensive — shouldn't happen since we always wire one).
    health_state = HealthState()
    health_loop: HealthLoop | None = None
    app.state.health_state = health_state

    if settings.health_loop_interval_seconds > 0:
        health_loop = HealthLoop(
            cache=model_cache,
            state=health_state,
            adapter_resolver=get_algorithm,
            interval_seconds=settings.health_loop_interval_seconds,
        )
        health_loop.start()
        logger.info(
            "health loop ready",
            extra={"interval_seconds": settings.health_loop_interval_seconds},
        )
    else:
        logger.info(
            "health loop disabled — health_loop_interval_seconds <= 0",
        )
    app.state.health_loop = health_loop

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
        # 0. Stop the health loop first — it doesn't hold DB conns but
        #    we want it to settle before we tear down the cache.
        if health_loop is not None:
            try:
                await health_loop.stop(timeout=5.0)
                logger.info("health loop stopped")
            except Exception as err:  # noqa: BLE001
                logger.warning("health loop stop failed", extra={"err": str(err)})

        # 1. Stop invalidator next — it holds its own PG connection.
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

        # 4. Drain the lakehouse ingest executor (waits for in-flight chunk
        #    flushes so we don't orphan a half-written snapshot on shutdown).
        try:
            ingest_executor.shutdown(wait=True)
            logger.info("lakehouse ingest executor drained")
        except Exception as err:  # noqa: BLE001
            logger.warning("ingest executor shutdown failed", extra={"err": str(err)})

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

# ═══════════════════════════════════════════════════════════════════════════
# ⭐ B6 · EL PERFIL DEL SERVICIO — el mismo código, dos despliegues distintos.
#
# `ml-runner` nacio como un solo proceso con todo dentro: entrenar modelos, hablar
# con LLMs externos, ejecutar jobs, importar datos de terceros… y escribir el
# warehouse. Eso pone la credencial que puede REESCRIBIR TODO EL WAREHOUSE en el
# mismo proceso que ejecuta codigo de usuario — que es exactamente la linea que
# Databricks y Snowflake no cruzan: el proceso que commitea no es el que corre el
# notebook.
#
# `SERVICE_PROFILE` parte el proceso sin partir el repo:
#
#   full       (defecto)  todos los routers — el comportamiento de siempre
#   warehouse             SOLO el lakehouse. Este despliegue lleva las credenciales
#                         de R2; no lleva ninguna clave de LLM
#   compute               todo MENOS el lakehouse. Este NO lleva credenciales de R2
#
# El cutover es asi de barato a proposito: no hay refactor, no hay riesgo de
# regresion, y `full` sigue siendo el defecto — un despliegue que no configure nada
# se comporta como antes. Ver docs/architecture/warehouse-writer-extraction.md
# ═══════════════════════════════════════════════════════════════════════════
SERVICE_PROFILE = os.environ.get("SERVICE_PROFILE", "full").strip().lower()
if SERVICE_PROFILE not in ("full", "warehouse", "compute"):
    raise RuntimeError(
        f"SERVICE_PROFILE desconocido: {SERVICE_PROFILE!r} (esperado 'full' | 'warehouse' | 'compute')"
    )

_WANTS_COMPUTE = SERVICE_PROFILE in ("full", "compute")
_WANTS_WAREHOUSE = SERVICE_PROFILE in ("full", "warehouse")

if _WANTS_COMPUTE:
    app.include_router(materialize_router.router)
    app.include_router(train_router.router)
    app.include_router(train_v2_router.router)
    app.include_router(jobs_router.router)
    app.include_router(predict_router.router)
    app.include_router(deploy_router.router)
    app.include_router(llm_router.router)
    app.include_router(import_headless_router.router)

if _WANTS_WAREHOUSE:
    app.include_router(lakehouse_router.router)

logger.info(
    "SERVICE_PROFILE=%s (compute=%s, warehouse=%s)",
    SERVICE_PROFILE,
    _WANTS_COMPUTE,
    _WANTS_WAREHOUSE,
)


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
async def health(request: Request):
    """Public liveness/readiness probe.

    Returns HTTP 503 with ``status='warming'`` while the warm-on-boot
    sweep (H2) is in flight so Railway / load-balancers don't route
    /predict traffic at us before pinned deployments are resident.
    Returns HTTP 200 once warmup is complete with the full status body
    (PG, model cache, alias resolver, invalidator).
    """
    # H2 — Readiness gate: warmup_complete is set True once the
    # warm-on-boot sweep finishes (or immediately when there's nothing
    # to warm — no PG, no Supabase). Default True so older test fixtures
    # that don't run the lifespan still see a healthy response.
    if not getattr(request.app.state, "warmup_complete", True):
        return JSONResponse(
            status_code=503,
            content={
                "status": "warming",
                "version": __version__,
                "message": (
                    "warm-on-boot sweep in flight — pinned models are "
                    "still loading; predict traffic will resume on ok"
                ),
            },
        )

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

    # H2 — Warmup observability: surface the boot-time report so
    # operators can see how many aliases were warmed and how many
    # failed without grepping logs.
    warmup_report = getattr(request.app.state, "warmup_report", None)
    warmup_payload = warmup_report.summary() if warmup_report is not None else None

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
                "max": resolver.max_entries if resolver else 512,
                "hit_rate_5m": resolver_stats.hit_rate() if resolver_stats else 0.0,
            },
            "model_cache": {
                "size": request.app.state.model_cache.size() if hasattr(request.app.state, "model_cache") else 0,
                "max": request.app.state.model_cache.max_entries if hasattr(request.app.state, "model_cache") else 20,
                "max_pinned": request.app.state.model_cache.max_pinned if hasattr(request.app.state, "model_cache") else 0,
                "pinned": len(request.app.state.model_cache.pinned_keys()) if hasattr(request.app.state, "model_cache") else 0,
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
        },
        # H2 — Optional; null when warmup was skipped (no PG / no Supabase).
        "warmup": warmup_payload,
    }
