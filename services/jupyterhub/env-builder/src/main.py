"""FastAPI app entrypoint.

Lifespan owns the JobManager lifecycle so workers start with the
service and stop gracefully on SIGTERM. Logging is structured
JSON via structlog so Railway's log viewer parses it cleanly.

Phase 7.2 also wires the stale-job janitor into lifespan: a
one-shot sweep at boot reconciles rows orphaned by the previous
process exit, and a periodic task wakes every N minutes to catch
worker-level hangs that didn't crash the service.
"""

from __future__ import annotations

import asyncio
import logging
import sys
from contextlib import asynccontextmanager

import structlog
from fastapi import FastAPI

from .config import get_config
from .gc import run_gc_pass
from .janitor import reconcile_stale_in_flight
from .jobs import get_manager
from .routes import router


def _configure_logging() -> None:
    logging.basicConfig(
        format="%(message)s",
        stream=sys.stdout,
        level=logging.INFO,
    )
    structlog.configure(
        processors=[
            structlog.contextvars.merge_contextvars,
            structlog.processors.add_log_level,
            structlog.processors.TimeStamper(fmt="iso"),
            structlog.processors.JSONRenderer(),
        ],
        wrapper_class=structlog.make_filtering_bound_logger(logging.INFO),
        cache_logger_on_first_use=True,
    )


async def _periodic_gc_loop() -> None:
    """Wakes every `gc_interval_seconds` to sweep orphaned notebook
    dirs, stale .env.tmp from crashed builds, and aged-out
    .env.previous targets. Default cadence is once per 24 hours —
    far less frequent than the janitor because GC is bytes-not-
    correctness; a delayed sweep just costs disk, not user-visible
    state.

    Cancelled by lifespan on shutdown. Errors are caught inside
    run_gc_pass (which is no-raise by contract) and surface via
    the gc counters; we log unhandled exceptions defensively but
    they should never occur."""
    cfg = get_config()
    log = structlog.get_logger("env-builder.gc")
    if cfg.gc_interval_seconds <= 0:
        log.info("gc.periodic.disabled")
        return
    while True:
        try:
            await asyncio.sleep(cfg.gc_interval_seconds)
            await run_gc_pass()
        except asyncio.CancelledError:
            log.info("gc.periodic.cancelled")
            raise
        except Exception:
            log.exception("gc.periodic.unhandled")


async def _periodic_janitor_loop() -> None:
    """Wakes every `janitor_interval_seconds` to reconcile rows that
    have been in-flight longer than the periodic threshold.

    Catches the failure mode where the env-builder is up but a
    worker hangs (network stall on a Supabase write, micromamba
    process zombied by the kernel, etc). The startup janitor
    catches process-level crashes; this catches everything else.

    Cancelled by lifespan on shutdown — CancelledError exits the
    loop cleanly. Any other exception is logged and swallowed so
    one bad iteration doesn't kill the loop.
    """
    cfg = get_config()
    log = structlog.get_logger("env-builder.janitor")
    if cfg.janitor_interval_seconds <= 0:
        log.info("janitor.periodic.disabled")
        return
    while True:
        try:
            # Sleep first so we don't double-fire with the startup
            # sweep. Also gives the service a moment to settle if
            # boot is mid-storm of new dispatches.
            await asyncio.sleep(cfg.janitor_interval_seconds)
            await reconcile_stale_in_flight(
                threshold_seconds=cfg.janitor_periodic_threshold_seconds,
                error_code="orphan_timeout",
            )
        except asyncio.CancelledError:
            log.info("janitor.periodic.cancelled")
            raise
        except Exception:
            log.exception("janitor.periodic.unhandled")


@asynccontextmanager
async def lifespan(app: FastAPI):
    _configure_logging()
    log = structlog.get_logger("env-builder")
    cfg = get_config()
    log.info(
        "service.boot",
        max_concurrent_solves=cfg.max_concurrent_solves,
        solve_timeout_seconds=cfg.solve_timeout_seconds,
        janitor_interval_seconds=cfg.janitor_interval_seconds,
    )

    # Phase 7.2 — startup janitor. Anything in-flight at boot is
    # orphaned (this is a fresh process; it has no in-memory queue).
    # The 30s threshold protects against racing a freshly-dispatched
    # row whose POST hasn't been processed yet.
    swept = await reconcile_stale_in_flight(
        threshold_seconds=cfg.janitor_startup_threshold_seconds,
        error_code="worker_restart",
    )
    if swept > 0:
        log.warning("startup_janitor.swept", count=swept)

    manager = get_manager()
    await manager.start()

    # Periodic janitor as a background task. Lifespan owns cancellation
    # so it exits cleanly on SIGTERM together with the worker pool.
    janitor_task: asyncio.Task[None] | None = None
    if cfg.janitor_interval_seconds > 0:
        janitor_task = asyncio.create_task(_periodic_janitor_loop())

    # Phase 7.3 — periodic GC. Independent task with its own cadence
    # (default 24h vs janitor's 5min) since the failure modes are
    # orthogonal: janitor unsticks correctness state, GC reclaims
    # disk. We do NOT run GC at startup — a fresh boot is the worst
    # time to walk the volume (still warming caches, possibly racing
    # the Hub's pre_spawn_hook on first kernel spawns).
    gc_task: asyncio.Task[None] | None = None
    if cfg.gc_interval_seconds > 0:
        gc_task = asyncio.create_task(_periodic_gc_loop())

    try:
        yield
    finally:
        log.info("service.shutdown")
        for task in (janitor_task, gc_task):
            if task is not None:
                task.cancel()
                try:
                    await task
                except (asyncio.CancelledError, Exception):
                    pass
        await manager.stop()


app = FastAPI(
    title="Node — env-builder",
    description=(
        "Companion service to JupyterHub. Resolves per-notebook conda "
        "manifests into pinned locks via micromamba and writes the "
        "results back into Supabase's notebook_environments table."
    ),
    version="0.2.0",
    lifespan=lifespan,
)

app.include_router(router)
