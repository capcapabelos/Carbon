"""Phase 7.3 — environment garbage collection.

The workspace volume accumulates state from three sources:

  1. Live envs at `<root>/<workspace_id>/<notebook_id>/.env/` —
     the canonical kernel target. Never reaped while the parent
     notebook_environments row exists.

  2. Stale `.env.tmp/` from crashed builds. Phase 3's solver
     cleans this up on success/failure, but a SIGKILL mid-build
     can leave a half-extracted env behind. These eat tens to
     hundreds of MB each.

  3. `.env.previous/` from the prior atomic swap. Phase 6 keeps
     these for fast rollback, but rollback now flows through the
     env-builder (mode='install_from_lock'), so `.env.previous`
     is dead weight after the next successful build replaces it.

  4. Orphaned notebook dirs — the entire <notebook_id>/ tree
     remains after the notebook is deleted from the DB. Without
     GC these accumulate forever as users delete notebooks.

This module sweeps all four. It runs:

  · Periodically from main.py's lifespan (default once per 24h).
  · On-demand via POST /gc/run (HMAC-gated, same as /jobs).

Safety nets:

  · Bulk-fetch known (workspace_id, notebook_id) pairs from the
    DB ONCE at the start of each pass, then walk the filesystem
    against that snapshot. Avoids per-dir round-trips and the
    associated time-of-check/time-of-use races.

  · Orphan grace period (default 1h): a dir whose modification
    time is younger than the grace is skipped. Protects against
    the narrow window where a notebook is just created and the
    seed-env-row has not yet propagated to the env-builder's view.

  · UUID-shape validation on directory names: anything that
    doesn't look like a UUID is left alone. Defense against
    accidentally drops a wrong-named dir into the volume root.

  · `.mamba-cache/` (and any other dotfile dir at the volume
    root) is explicitly skipped. The shared package cache is
    managed by micromamba's own LRU semantics; reaping it would
    just trigger re-downloads.
"""

from __future__ import annotations

import asyncio
import os
import re
import shutil
import time
from dataclasses import dataclass, field
from typing import Any

import httpx
import structlog

from .config import get_config
from .fsutil import dir_size_bytes

log = structlog.get_logger(__name__)


def _client_headers() -> dict[str, str]:
    cfg = get_config()
    return {
        "apikey": cfg.supabase_service_role_key,
        "Authorization": f"Bearer {cfg.supabase_service_role_key}",
        "Content-Type": "application/json",
    }


# UUID v4 regex. We accept lowercase-only; the env-builder always
# writes lowercase UUIDs. Stricter than necessary but the cost of
# being too strict is "GC skips something it could have cleaned"
# (acceptable) vs "GC deletes something it shouldn't" (catastrophic).
_UUID_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
)


def _looks_like_uuid(s: str) -> bool:
    return bool(_UUID_RE.match(s))


# ── Persistent counters for /metrics ──────────────────────────
# Module-level so jobs.py doesn't need to know about GC. The /metrics
# endpoint pulls a snapshot via get_counters().

@dataclass
class _Counters:
    runs_total: int = 0
    failures_total: int = 0
    bytes_freed_total: int = 0
    orphan_envs_deleted_total: int = 0
    stale_tmp_deleted_total: int = 0
    stale_previous_deleted_total: int = 0
    last_run_iso: str | None = field(default=None)


_counters = _Counters()
_counters_lock = asyncio.Lock()


async def get_counters() -> dict[str, Any]:
    """Snapshot under the lock. Called by /metrics."""
    async with _counters_lock:
        return {
            "runs_total": _counters.runs_total,
            "failures_total": _counters.failures_total,
            "bytes_freed_total": _counters.bytes_freed_total,
            "orphan_envs_deleted_total": _counters.orphan_envs_deleted_total,
            "stale_tmp_deleted_total": _counters.stale_tmp_deleted_total,
            "stale_previous_deleted_total": _counters.stale_previous_deleted_total,
            "last_run_iso": _counters.last_run_iso,
        }


# ── DB snapshot ───────────────────────────────────────────────

async def _fetch_known_envs() -> set[tuple[str, str]]:
    """Returns the set of (workspace_id, notebook_id) tuples that
    have a notebook_environments row. Anything on disk not in this
    set is a candidate for orphan reaping.

    Pagination: PostgREST defaults to 1000-row pages. We follow the
    Range/Content-Range pattern by issuing limit/offset queries
    until a short page is returned. At realistic scale this is one
    request; the loop is defensive.
    """
    cfg = get_config()
    out: set[tuple[str, str]] = set()
    offset = 0
    page_size = 1000
    while True:
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.get(
                f"{cfg.supabase_url}/rest/v1/notebook_environments",
                params={
                    "select": "workspace_id,notebook_id",
                    "limit": str(page_size),
                    "offset": str(offset),
                },
                headers=_client_headers(),
            )
        if resp.status_code >= 400:
            raise RuntimeError(
                f"GC: failed to fetch known envs: HTTP {resp.status_code} "
                f"{resp.text[:200]}"
            )
        rows = resp.json() if resp.content else []
        if not isinstance(rows, list):
            break
        for r in rows:
            ws = r.get("workspace_id")
            nb = r.get("notebook_id")
            if isinstance(ws, str) and isinstance(nb, str):
                out.add((ws, nb))
        if len(rows) < page_size:
            break
        offset += page_size
    return out


# ── Filesystem helpers ────────────────────────────────────────

def _safe_mtime(path: str) -> float | None:
    try:
        return os.path.getmtime(path)
    except OSError:
        return None


# ── Pass orchestration ────────────────────────────────────────

async def run_gc_pass() -> dict[str, int | str | None]:
    """One full sweep. Returns a per-pass summary AND updates the
    persistent counters. Never raises — failures are logged and
    reflected in the `failures_total` counter so the lifespan task
    keeps running."""
    cfg = get_config()
    started = time.time()
    summary: dict[str, int | str | None] = {
        "bytes_freed": 0,
        "orphan_envs_deleted": 0,
        "stale_tmp_deleted": 0,
        "stale_previous_deleted": 0,
        "duration_ms": 0,
        "ok": True,
        "error": None,
    }

    try:
        known = await _fetch_known_envs()
    except Exception as e:
        log.error("gc.snapshot.failed", error=str(e))
        async with _counters_lock:
            _counters.runs_total += 1
            _counters.failures_total += 1
            _counters.last_run_iso = _iso_now()
        summary["ok"] = False
        summary["error"] = str(e)
        summary["duration_ms"] = int((time.time() - started) * 1000)
        return summary

    bytes_freed = 0
    orphan_envs_deleted = 0
    stale_tmp_deleted = 0
    stale_previous_deleted = 0

    workspace_root = cfg.workspace_volume_root
    if not os.path.isdir(workspace_root):
        log.warning("gc.root_missing", path=workspace_root)
        async with _counters_lock:
            _counters.runs_total += 1
            _counters.last_run_iso = _iso_now()
        summary["duration_ms"] = int((time.time() - started) * 1000)
        return summary

    now = time.time()

    try:
        ws_entries = await asyncio.to_thread(os.listdir, workspace_root)
    except OSError as e:
        log.error("gc.list_root_failed", error=str(e))
        async with _counters_lock:
            _counters.runs_total += 1
            _counters.failures_total += 1
            _counters.last_run_iso = _iso_now()
        summary["ok"] = False
        summary["error"] = str(e)
        summary["duration_ms"] = int((time.time() - started) * 1000)
        return summary

    for ws_dir in ws_entries:
        # Skip dotfile dirs (`.mamba-cache`, future siblings) and any
        # entry whose name doesn't look like a workspace UUID.
        if ws_dir.startswith("."):
            continue
        if not _looks_like_uuid(ws_dir):
            continue

        ws_path = os.path.join(workspace_root, ws_dir)
        try:
            if not await asyncio.to_thread(os.path.isdir, ws_path):
                continue
            nb_entries = await asyncio.to_thread(os.listdir, ws_path)
        except OSError:
            continue

        for nb_dir in nb_entries:
            if nb_dir.startswith("."):
                continue
            if not _looks_like_uuid(nb_dir):
                continue

            nb_path = os.path.join(ws_path, nb_dir)
            if not await asyncio.to_thread(os.path.isdir, nb_path):
                continue

            key = (ws_dir, nb_dir)

            # ── Orphan check ──
            if key not in known:
                # Grace period guards against races with notebook
                # creation; only sweep dirs older than the grace.
                mtime = await asyncio.to_thread(_safe_mtime, nb_path)
                if mtime is None or (now - mtime) < cfg.gc_orphan_grace_seconds:
                    continue
                size = await asyncio.to_thread(dir_size_bytes, nb_path)
                try:
                    await asyncio.to_thread(
                        shutil.rmtree, nb_path, ignore_errors=False
                    )
                except OSError as e:
                    log.error("gc.orphan_delete_failed", path=nb_path, error=str(e))
                    continue
                bytes_freed += size
                orphan_envs_deleted += 1
                log.info(
                    "gc.orphan.deleted",
                    workspace_id=ws_dir,
                    notebook_id=nb_dir,
                    bytes=size,
                )
                continue

            # ── Stale .env.tmp ──
            tmp_path = os.path.join(nb_path, ".env.tmp")
            if await asyncio.to_thread(os.path.isdir, tmp_path):
                mtime = await asyncio.to_thread(_safe_mtime, tmp_path)
                if mtime is not None and (now - mtime) > cfg.gc_tmp_age_seconds:
                    size = await asyncio.to_thread(dir_size_bytes, tmp_path)
                    try:
                        await asyncio.to_thread(
                            shutil.rmtree, tmp_path, ignore_errors=False
                        )
                        bytes_freed += size
                        stale_tmp_deleted += 1
                        log.info(
                            "gc.stale_tmp.deleted",
                            workspace_id=ws_dir,
                            notebook_id=nb_dir,
                            bytes=size,
                            age_seconds=int(now - mtime),
                        )
                    except OSError as e:
                        log.error(
                            "gc.tmp_delete_failed", path=tmp_path, error=str(e)
                        )

            # ── Stale .env.previous ──
            prev_path = os.path.join(nb_path, ".env.previous")
            if await asyncio.to_thread(os.path.isdir, prev_path):
                mtime = await asyncio.to_thread(_safe_mtime, prev_path)
                if mtime is not None and (now - mtime) > cfg.gc_previous_age_seconds:
                    size = await asyncio.to_thread(dir_size_bytes, prev_path)
                    try:
                        await asyncio.to_thread(
                            shutil.rmtree, prev_path, ignore_errors=False
                        )
                        bytes_freed += size
                        stale_previous_deleted += 1
                        log.info(
                            "gc.stale_previous.deleted",
                            workspace_id=ws_dir,
                            notebook_id=nb_dir,
                            bytes=size,
                            age_seconds=int(now - mtime),
                        )
                    except OSError as e:
                        log.error(
                            "gc.previous_delete_failed",
                            path=prev_path,
                            error=str(e),
                        )

    duration_ms = int((time.time() - started) * 1000)

    summary["bytes_freed"] = bytes_freed
    summary["orphan_envs_deleted"] = orphan_envs_deleted
    summary["stale_tmp_deleted"] = stale_tmp_deleted
    summary["stale_previous_deleted"] = stale_previous_deleted
    summary["duration_ms"] = duration_ms

    async with _counters_lock:
        _counters.runs_total += 1
        _counters.bytes_freed_total += bytes_freed
        _counters.orphan_envs_deleted_total += orphan_envs_deleted
        _counters.stale_tmp_deleted_total += stale_tmp_deleted
        _counters.stale_previous_deleted_total += stale_previous_deleted
        _counters.last_run_iso = _iso_now()

    log.info(
        "gc.pass.complete",
        bytes_freed=bytes_freed,
        orphan_envs_deleted=orphan_envs_deleted,
        stale_tmp_deleted=stale_tmp_deleted,
        stale_previous_deleted=stale_previous_deleted,
        duration_ms=duration_ms,
    )
    return summary


def _iso_now() -> str:
    from datetime import datetime, timezone
    return datetime.now(timezone.utc).isoformat()
