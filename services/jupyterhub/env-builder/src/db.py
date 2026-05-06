"""Supabase REST wrapper for `notebook_environments` writes.

We hit PostgREST directly with the service-role key in the
Authorization header. That bypasses RLS (deny-default for
authenticated; service-role is unrestricted), which is exactly
the right shape — env-builder never speaks on behalf of a user.

Why not supabase-py: pulling in another async-incompatible client
adds dependency weight and a layer of abstraction we don't need.
PostgREST's REST surface for a single-table PATCH is two lines.
"""

from __future__ import annotations

from datetime import datetime, timezone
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
        "Prefer": "return=representation",
    }


async def _patch_environment(
    notebook_id: str,
    workspace_id: str,
    payload: dict[str, Any],
) -> bool:
    """PATCH the env row for (notebook_id, workspace_id). Returns
    True iff exactly one row was updated."""
    cfg = get_config()
    url = f"{cfg.supabase_url}/rest/v1/notebook_environments"
    params = {
        "notebook_id": f"eq.{notebook_id}",
        "workspace_id": f"eq.{workspace_id}",
    }
    payload = {**payload, "updated_at": datetime.now(timezone.utc).isoformat()}

    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.patch(
            url,
            params=params,
            json=payload,
            headers=_client_headers(),
        )

    if resp.status_code >= 400:
        log.error(
            "env_db.patch.failed",
            notebook_id=notebook_id,
            status=resp.status_code,
            body=resp.text[:500],
        )
        return False

    data = resp.json()
    if not isinstance(data, list) or len(data) != 1:
        log.warning(
            "env_db.patch.no_rows",
            notebook_id=notebook_id,
            row_count=len(data) if isinstance(data, list) else "n/a",
        )
        return False
    return True


async def mark_solving(notebook_id: str, workspace_id: str) -> bool:
    """Status: queued → solving. Called when the worker picks up
    the job. build_log + build_error cleared (fresh attempt)."""
    return await _patch_environment(
        notebook_id,
        workspace_id,
        {
            "build_status": "solving",
            "build_log": None,
            "build_error": None,
        },
    )


async def mark_building(notebook_id: str, workspace_id: str) -> bool:
    """Status: solving → building. Phase 3 transition: micromamba
    finished resolving + extracting packages, the env now exists
    at .env.tmp/, and we're entering the atomic-finalize step
    (move .env.tmp → .env, write meta files). Brief — usually
    sub-second — but the state matters for UI honesty."""
    return await _patch_environment(
        notebook_id,
        workspace_id,
        {
            "build_status": "building",
        },
    )


async def mark_ready(
    notebook_id: str,
    workspace_id: str,
    *,
    manifest_yaml: str,
    lock_yaml: str,
    manifest_hash: str,
    lock_hash: str,
    triggered_by: str | None,
    build_log_tail: str,
    duration_ms: int,
    env_size_bytes: int,
) -> bool:
    """Status: building → ready. Updates the parent env row AND
    appends an immutable history row to notebook_environment_versions
    (Phase 6). Two writes, sequential — the parent row is the user-
    visible "current" state, the version row is the audit trail.
    A failure on the version write is logged but doesn't void the
    parent update; the user's env still works, just without the
    history breadcrumb for that build.

    Phase 7.4 — also writes env_size_bytes for workspace disk-quota
    accounting. A zero value (set by the solver on size-measure
    failure) is written through unchanged; the quota check treats
    zero as "unknown" rather than "this env is empty"."""
    parent_ok = await _patch_environment(
        notebook_id,
        workspace_id,
        {
            "build_status": "ready",
            "manifest_yaml": manifest_yaml,
            "lock_yaml": lock_yaml,
            "build_log": build_log_tail,
            "build_error": None,
            "last_build_at": datetime.now(timezone.utc).isoformat(),
            "last_build_ms": duration_ms,
            "env_size_bytes": env_size_bytes,
        },
    )
    # Append history regardless of whether the parent update
    # succeeded — if the parent flipped to ready the row is the
    # truth, if not the operator can still see what was attempted.
    await _append_version_row(
        notebook_id=notebook_id,
        workspace_id=workspace_id,
        manifest_yaml=manifest_yaml,
        lock_yaml=lock_yaml,
        manifest_hash=manifest_hash,
        lock_hash=lock_hash,
        triggered_by=triggered_by,
    )
    return parent_ok


async def _append_version_row(
    *,
    notebook_id: str,
    workspace_id: str,
    manifest_yaml: str,
    lock_yaml: str,
    manifest_hash: str,
    lock_hash: str,
    triggered_by: str | None,
) -> None:
    """Insert into notebook_environment_versions. Best-effort: log
    on failure but never raise. The env-builder's worker keeps
    going even if Supabase rejected the write, so a stuck parent
    row doesn't ripple into a stuck queue."""
    cfg = get_config()
    # Resolve the parent env row's id — versions FKs to environment_id.
    # One extra round-trip on every successful build, but reads are
    # cheap and PostgREST returns the row in 5-15ms.
    async with httpx.AsyncClient(timeout=15.0) as client:
        env_resp = await client.get(
            f"{cfg.supabase_url}/rest/v1/notebook_environments",
            params={
                "notebook_id": f"eq.{notebook_id}",
                "workspace_id": f"eq.{workspace_id}",
                "select": "id",
            },
            headers=_client_headers(),
        )
        if env_resp.status_code >= 400 or not env_resp.json():
            log.error(
                "env_db.version.parent_lookup_failed",
                notebook_id=notebook_id,
                status=env_resp.status_code,
            )
            return
        environment_id = env_resp.json()[0]["id"]

        version_resp = await client.post(
            f"{cfg.supabase_url}/rest/v1/notebook_environment_versions",
            json={
                "environment_id": environment_id,
                "notebook_id": notebook_id,
                "workspace_id": workspace_id,
                "manifest_yaml": manifest_yaml,
                "lock_yaml": lock_yaml,
                "manifest_hash": manifest_hash,
                "lock_hash": lock_hash,
                "locked_by": triggered_by,
            },
            headers=_client_headers(),
        )
        if version_resp.status_code >= 400:
            log.error(
                "env_db.version.insert_failed",
                notebook_id=notebook_id,
                status=version_resp.status_code,
                body=version_resp.text[:500],
            )


async def mark_failed(
    notebook_id: str,
    workspace_id: str,
    *,
    error: str,
    build_log_tail: str,
    duration_ms: int,
) -> bool:
    """Status: solving → failed. The build_log captures whatever
    micromamba printed before crashing; build_error is the short
    reason ('solver_conflict', 'timeout', etc)."""
    return await _patch_environment(
        notebook_id,
        workspace_id,
        {
            "build_status": "failed",
            "build_log": build_log_tail,
            "build_error": error,
            "last_build_at": datetime.now(timezone.utc).isoformat(),
            "last_build_ms": duration_ms,
        },
    )
