"""Telemetry event emitter — Phase 7.1.

The env-builder writes one row to `notebook_environment_build_events`
on every state transition, turning the pipeline's lifecycle into a
queryable timeline:

    queued (queue_depth=N) ─┐
    solving               ─┼─ same job_id, different phase rows
    building              ─┤
    ready (duration_ms=…) ─┘   <- terminal events carry duration

Design constraints:

  · Best-effort. A failed event write must NEVER stall the build
    pipeline. The actual env still installs; telemetry just gets a
    gap. We log the failure at WARN and move on.

  · Decoupled from db.py. db.py owns the load-bearing parent-row
    transitions and the version-history append. Events are pure
    observability — keeping them out of the critical path means a
    PostgREST hiccup on telemetry can't cascade into a stuck
    notebook_environments row.

  · Stateless. Every event is self-contained: the worker passes
    notebook_id, workspace_id, job_id, phase, and any extras. We
    don't keep an in-process state machine — the DB is the timeline.
"""

from __future__ import annotations

from typing import Any

import httpx
import structlog

from .config import get_config

log = structlog.get_logger(__name__)


def _client_headers() -> dict[str, str]:
    cfg = get_config()
    return {
        "apikey": cfg.supabase_service_role_key,
        "Authorization": f"Bearer {cfg.supabase_service_role_key}",
        "Content-Type": "application/json",
        "Prefer": "return=minimal",
    }


async def emit(
    *,
    notebook_id: str,
    workspace_id: str,
    job_id: str,
    phase: str,
    duration_ms: int | None = None,
    error_code: str | None = None,
    extra: dict[str, Any] | None = None,
) -> None:
    """POST one event row. Never raises — telemetry is observability,
    not orchestration. If PostgREST is unreachable we lose this
    breadcrumb but the build keeps moving."""
    cfg = get_config()
    payload: dict[str, Any] = {
        "notebook_id": notebook_id,
        "workspace_id": workspace_id,
        "job_id": job_id,
        "phase": phase,
    }
    if duration_ms is not None:
        payload["duration_ms"] = int(duration_ms)
    if error_code is not None:
        payload["error_code"] = error_code
    if extra:
        # Strip None values — PostgREST coerces NULL but the timeline
        # reader expects clean keys-or-absent semantics.
        clean = {k: v for k, v in extra.items() if v is not None}
        if clean:
            payload["extra"] = clean

    url = f"{cfg.supabase_url}/rest/v1/notebook_environment_build_events"
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(url, json=payload, headers=_client_headers())
        if resp.status_code >= 400:
            log.warning(
                "events.emit.http_error",
                phase=phase,
                notebook_id=notebook_id,
                job_id=job_id,
                status=resp.status_code,
                body=resp.text[:200],
            )
    except Exception as e:
        log.warning(
            "events.emit.exception",
            phase=phase,
            notebook_id=notebook_id,
            job_id=job_id,
            error=str(e),
        )
