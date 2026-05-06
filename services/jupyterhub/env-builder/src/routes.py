"""HTTP route handlers for the env-builder service."""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import PlainTextResponse

from .auth import verify_request_signature
from . import gc
from .jobs import get_manager
from .models import (
    CreateJobRequest,
    CreateJobResponse,
    HealthResponse,
    JobStatusResponse,
)


router = APIRouter()


def _iso(epoch: float | None) -> str | None:
    if epoch is None:
        return None
    return datetime.fromtimestamp(epoch, tz=timezone.utc).isoformat()


@router.get("/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    mgr = get_manager()
    return HealthResponse(
        status="ok",
        workers_busy=await mgr.workers_busy(),
        queue_depth=await mgr.queue_depth(),
    )


@router.post("/jobs", response_model=CreateJobResponse)
async def create_job(
    body: CreateJobRequest,
    raw: bytes = Depends(verify_request_signature),
) -> CreateJobResponse:
    """Hub posts here when the user clicks Build. We enqueue and
    return immediately; the actual solve runs async on a worker.
    The DB state machine is the source of truth; this response is
    just the immediate ack."""
    # The dependency already verified the HMAC over the raw body;
    # at this point we can trust `body` came from the Hub.
    _ = raw  # explicit to silence "unused" linters; kept for clarity

    mgr = get_manager()
    record = await mgr.submit(
        notebook_id=body.notebook_id,
        workspace_id=body.workspace_id,
        manifest_yaml=body.manifest_yaml,
        triggered_by=body.triggered_by,
        mode=body.mode,
        lock_yaml=body.lock_yaml,
    )
    return CreateJobResponse(
        job_id=record.job_id,
        status=record.status,
        queue_depth=await mgr.queue_depth(),
    )


@router.get("/metrics", response_class=PlainTextResponse)
async def metrics() -> str:
    """Prometheus-compatible text exposition. Counters reset to zero
    at process boot — this is the standard Prometheus contract for
    process-local counters; the scrape interval handles aggregation
    across restarts via `rate()` queries.

    The DB events table (notebook_environment_build_events) is the
    durable telemetry source; this endpoint is for live monitoring
    (Railway, Grafana scrape) where freshness beats persistence.

    Surface (Phase 7.1 + 7.2 + 7.3):
      · queue_depth, workers_busy gauges — pipeline saturation
      · jobs_submitted/completed counters — throughput + success
      · dedup_hits — idempotency short-circuits
      · gc_* — disk reclamation activity"""
    mgr = get_manager()
    snap = await mgr.metrics_snapshot()
    gc_snap = await gc.get_counters()
    lines = [
        "# HELP env_builder_queue_depth Jobs waiting in the queue",
        "# TYPE env_builder_queue_depth gauge",
        f"env_builder_queue_depth {snap['queue_depth']}",
        "# HELP env_builder_workers_busy Workers currently processing a job",
        "# TYPE env_builder_workers_busy gauge",
        f"env_builder_workers_busy {snap['workers_busy']}",
        "# HELP env_builder_max_workers Configured worker pool size",
        "# TYPE env_builder_max_workers gauge",
        f"env_builder_max_workers {snap['max_workers']}",
        "# HELP env_builder_jobs_submitted_total Jobs accepted since boot",
        "# TYPE env_builder_jobs_submitted_total counter",
        f"env_builder_jobs_submitted_total {snap['submitted_total']}",
        "# HELP env_builder_jobs_completed_total Terminal jobs since boot, labeled by status",
        "# TYPE env_builder_jobs_completed_total counter",
        f'env_builder_jobs_completed_total{{status="ready"}} {snap["ready_total"]}',
        f'env_builder_jobs_completed_total{{status="failed"}} {snap["failed_total"]}',
        "# HELP env_builder_dedup_hits_total Idempotency dedup short-circuits since boot",
        "# TYPE env_builder_dedup_hits_total counter",
        f"env_builder_dedup_hits_total {snap['dedup_hits_total']}",
        "# HELP env_builder_gc_runs_total GC passes attempted since boot",
        "# TYPE env_builder_gc_runs_total counter",
        f"env_builder_gc_runs_total {gc_snap['runs_total']}",
        "# HELP env_builder_gc_failures_total GC passes that errored before completing",
        "# TYPE env_builder_gc_failures_total counter",
        f"env_builder_gc_failures_total {gc_snap['failures_total']}",
        "# HELP env_builder_gc_bytes_freed_total Bytes reclaimed across all GC passes",
        "# TYPE env_builder_gc_bytes_freed_total counter",
        f"env_builder_gc_bytes_freed_total {gc_snap['bytes_freed_total']}",
        "# HELP env_builder_gc_deletions_total Items reaped by GC, labeled by category",
        "# TYPE env_builder_gc_deletions_total counter",
        f'env_builder_gc_deletions_total{{kind="orphan_env"}} {gc_snap["orphan_envs_deleted_total"]}',
        f'env_builder_gc_deletions_total{{kind="stale_tmp"}} {gc_snap["stale_tmp_deleted_total"]}',
        f'env_builder_gc_deletions_total{{kind="stale_previous"}} {gc_snap["stale_previous_deleted_total"]}',
        "",  # trailing newline; Prometheus parsers are tolerant but cleaner
    ]
    return "\n".join(lines)


@router.post("/gc/run")
async def gc_run(raw: bytes = Depends(verify_request_signature)) -> dict[str, int | str | None]:
    """On-demand GC trigger. HMAC-gated like /jobs — only the Hub
    (or an operator with the shared secret) can fire this. Useful
    for "I just bulk-deleted 50 notebooks, free their envs now"
    workflows without waiting for the daily cycle.

    Returns the per-pass summary (bytes freed, deletions by kind,
    duration, ok/error). The persistent counters at /metrics also
    reflect this run."""
    _ = raw
    summary = await gc.run_gc_pass()
    return summary


@router.get("/jobs/{job_id}", response_model=JobStatusResponse)
async def get_job(job_id: str) -> JobStatusResponse:
    mgr = get_manager()
    record = await mgr.get(job_id)
    if record is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="job not found (may have been evicted from in-memory history)",
        )
    return JobStatusResponse(
        job_id=record.job_id,
        notebook_id=record.notebook_id,
        status=record.status,
        error=record.error,
        queue_position=None,  # Phase 7 nicety — surface position in queue
        started_at=_iso(record.started_at),
        finished_at=_iso(record.finished_at),
    )
