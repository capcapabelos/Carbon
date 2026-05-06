"""Phase 7.2 — stale-job reconciliation.

The env-builder's queue lives in process memory. If the service
crashes (OOM, SIGKILL, Railway redeploy), every in-flight row in
`notebook_environments` gets stranded:

  · 'queued'   — Hub PATCHed it but env-builder never picked it up.
  · 'solving'  — micromamba was running but the worker is gone.
  · 'building' — atomic swap may or may not have completed; we
                 can't safely auto-promote either way.

The user's UI shows a forever-spinning Build button. This module
detects those rows and marks them failed with a structured
`build_error` so the user knows the build needs a manual retry,
the kernel can spawn against the previous-good env, and the
events table aggregates pick up the failure correctly.

Two trigger points:

  1. **Startup janitor** — runs in lifespan before workers start.
     Threshold is short (default 30s): at boot, anything in-flight
     is by definition orphaned, the threshold only protects
     against a racing dispatch whose POST hasn't been processed.

  2. **Periodic janitor** — wakes every N minutes during normal
     operation (default 5min). Threshold is long (default 2× the
     solve timeout): catches workers that hung mid-job without
     crashing the service. Without this, a hung Supabase write
     in the worker could leave a row stuck forever.

Implementation choice: a single PostgREST PATCH with row-level
filters does the work in one round-trip. We use Prefer: return=
representation to get the affected rows back for logging.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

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
        "Prefer": "return=representation",
    }


async def reconcile_stale_in_flight(
    *,
    threshold_seconds: int,
    error_code: str,
) -> int:
    """PATCH every in-flight env row whose `updated_at` is older
    than `threshold_seconds` to status='failed' with the given
    error_code. Returns the count of rows reconciled.

    Best-effort: a transient Supabase failure logs and returns 0.
    The next janitor pass will catch the same rows again.

    We do NOT emit notebook_environment_build_events rows here. The
    events table is for actual build lifecycle transitions (with a
    real job_id correlating the queued/solving/building/terminal
    sequence). Janitor reconciliations don't have a job_id — they're
    cleaning up state that lost its job_id when the process died.
    Counting them would inflate the failure rate and pollute the
    timeline; instead, the parent row's build_error tells the user
    why their build "failed" with no log output.
    """
    cfg = get_config()
    cutoff = (
        datetime.now(timezone.utc) - timedelta(seconds=threshold_seconds)
    ).isoformat()
    now_iso = datetime.now(timezone.utc).isoformat()

    payload = {
        "build_status": "failed",
        "build_error": error_code,
        "build_log": (
            f"[janitor] reconciled stale in-flight row at {now_iso} "
            f"(threshold={threshold_seconds}s, error_code={error_code}). "
            f"The env-builder process likely restarted or stalled. "
            f"Click Build to retry."
        ),
        "last_build_at": now_iso,
        "updated_at": now_iso,
    }

    url = f"{cfg.supabase_url}/rest/v1/notebook_environments"
    params = {
        "build_status": "in.(queued,solving,building)",
        "updated_at": f"lt.{cutoff}",
    }

    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.patch(
                url, params=params, json=payload, headers=_client_headers()
            )
    except Exception as e:
        log.error("janitor.reconcile.exception", error=str(e))
        return 0

    if resp.status_code >= 400:
        log.error(
            "janitor.reconcile.http_error",
            status=resp.status_code,
            body=resp.text[:500],
        )
        return 0

    rows = resp.json() if resp.content else []
    count = len(rows) if isinstance(rows, list) else 0
    if count > 0:
        log.warning(
            "janitor.reconcile.swept",
            count=count,
            threshold_seconds=threshold_seconds,
            error_code=error_code,
            # First 10 IDs for diagnostic readability — the rest are
            # in Supabase if an operator needs to dig deeper.
            sample_notebook_ids=[
                r.get("notebook_id") for r in rows[:10] if isinstance(r, dict)
            ],
        )
    return count
