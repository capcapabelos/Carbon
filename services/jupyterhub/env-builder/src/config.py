"""Environment + secrets for the env-builder service.

All knobs live here so the rest of the service is pure logic.
Reads from process env vars at import time. Failing fast on
missing secrets is intentional — we never want this service
running half-configured.
"""

from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Config:
    # ── Supabase (write-back of build status + lock) ──
    supabase_url: str
    supabase_service_role_key: str

    # ── HMAC shared secret with the Hub ──
    # Hub signs every POST /jobs request with this; env-builder
    # rejects anything without a valid signature. Same value lives
    # on the Hub side as ENV_BUILDER_SHARED_SECRET.
    hub_shared_secret: str

    # ── Solver behavior ──
    # Hard cap on a single solve. micromamba is fast (most solves
    # complete in 10-60s) but a pathological dependency graph can
    # stall — kill it before it eats the worker.
    solve_timeout_seconds: int

    # How much of the build log to persist in the DB column. Disk
    # gets the full log; the DB tail keeps the UI cheap.
    log_tail_bytes: int

    # ── Service behavior ──
    # Workers polling concurrency. Phase 2 ships single-worker;
    # Phase 7 raises this to 3. Configurable so we can tune in
    # production without redeploying code.
    max_concurrent_solves: int

    # In-flight job state retained in memory for GET /jobs/{id}
    # introspection. Beyond this many records the oldest is
    # evicted. Keep modest — the DB is the source of truth.
    job_history_size: int

    # ── Phase 3: shared volume + package cache ──
    # Path inside the container where the Railway volume shared
    # with JupyterHub is mounted. Per-notebook envs land at
    # <workspace_volume_root>/<workspace_id>/<notebook_id>/.env/
    # mirroring the Hub's pre_spawn_hook artifact-dir layout.
    workspace_volume_root: str

    # micromamba shared package cache. Hardlinks every downloaded
    # .conda into the per-notebook env, so 100 notebooks sharing
    # pandas only store ONE copy on disk. Keep this on the same
    # volume as the envs so hardlinks work (same-filesystem
    # invariant). The env-builder sets MAMBA_PKGS_DIRS to this
    # path before invoking micromamba.
    mamba_cache_dir: str

    # ── Phase 7.2: stale-job recovery ──
    # How often the periodic janitor wakes up to reconcile orphaned
    # in-flight rows (build_status IN queued/solving/building whose
    # updated_at is older than the periodic threshold). Default 5 min.
    # Set to 0 to disable the periodic loop (startup janitor still runs).
    janitor_interval_seconds: int

    # Periodic janitor's "this is hung" threshold. Rows older than
    # this in IN_FLIGHT statuses are marked failed. Default = 2× the
    # solve timeout, which gives a generous buffer for legitimate
    # long solves but catches anything truly stuck.
    janitor_periodic_threshold_seconds: int

    # Startup janitor uses a much shorter threshold — at boot the
    # service has no in-memory queue, so any in-flight row IS
    # orphaned. The threshold only protects against racing a freshly-
    # dispatched row whose POST hasn't arrived yet.
    janitor_startup_threshold_seconds: int

    # Idempotency dedup window for /jobs. A re-submission with the
    # same (notebook_id, mode, manifest_hash) tuple within this
    # window returns the existing job_id instead of enqueuing a new
    # one. Defense-in-depth against Hub retries / direct API misuse.
    dedup_ttl_seconds: int

    # ── Phase 7.3: env garbage collection ──
    # How often the periodic GC wakes up to sweep the workspace
    # volume. Default 24h. Set to 0 to disable (manual POST /gc/run
    # still works).
    gc_interval_seconds: int

    # Age threshold for `.env.tmp` reaping. Anything older than this
    # is by definition from a crashed build (a normal solve completes
    # well under the solve_timeout). Default 1h.
    gc_tmp_age_seconds: int

    # Age threshold for `.env.previous` reaping. Phase 6 keeps these
    # for a free fast-rollback target (`.env.previous` survives the
    # next build's atomic swap), but rollback now goes through the
    # env-builder with mode='install_from_lock', so `.env.previous`
    # is dead weight after the first successful re-build. Default 7d.
    gc_previous_age_seconds: int

    # Safety grace period before reaping a notebook dir whose row
    # is missing from the DB. Protects against:
    #   · Replication lag between PostgREST and the env-builder's
    #     view of the truth (very small in practice but real).
    #   · A notebook just created where the seed-env-row write
    #     hasn't replicated yet.
    # A dir younger than this grace is skipped; the next GC pass
    # will catch it if it really is orphan. Default 1h.
    gc_orphan_grace_seconds: int


def _required(name: str) -> str:
    val = os.environ.get(name)
    if not val:
        raise RuntimeError(f"env-builder: required env var {name!r} is missing")
    return val


def _int(name: str, default: int) -> int:
    raw = os.environ.get(name)
    if raw is None or raw == "":
        return default
    try:
        return int(raw)
    except ValueError as e:
        raise RuntimeError(f"env-builder: env var {name!r} must be int, got {raw!r}") from e


def load_config() -> Config:
    workspace_root = (
        os.environ.get("ENV_BUILDER_WORKSPACE_VOLUME_ROOT") or "/workspace"
    ).rstrip("/")
    cache_dir = (
        os.environ.get("ENV_BUILDER_MAMBA_CACHE_DIR")
        or f"{workspace_root}/.mamba-cache"
    ).rstrip("/")
    solve_timeout = _int("ENV_BUILDER_SOLVE_TIMEOUT_SECONDS", 600)
    return Config(
        supabase_url=_required("SUPABASE_URL").rstrip("/"),
        supabase_service_role_key=_required("SUPABASE_SERVICE_ROLE_KEY"),
        hub_shared_secret=_required("ENV_BUILDER_SHARED_SECRET"),
        solve_timeout_seconds=solve_timeout,
        log_tail_bytes=_int("ENV_BUILDER_LOG_TAIL_BYTES", 100_000),
        max_concurrent_solves=_int("ENV_BUILDER_MAX_CONCURRENT_SOLVES", 1),
        job_history_size=_int("ENV_BUILDER_JOB_HISTORY_SIZE", 256),
        workspace_volume_root=workspace_root,
        mamba_cache_dir=cache_dir,
        janitor_interval_seconds=_int("ENV_BUILDER_JANITOR_INTERVAL_SECONDS", 300),
        janitor_periodic_threshold_seconds=_int(
            "ENV_BUILDER_JANITOR_PERIODIC_THRESHOLD_SECONDS",
            solve_timeout * 2,
        ),
        janitor_startup_threshold_seconds=_int(
            "ENV_BUILDER_JANITOR_STARTUP_THRESHOLD_SECONDS",
            30,
        ),
        dedup_ttl_seconds=_int("ENV_BUILDER_DEDUP_TTL_SECONDS", 60),
        gc_interval_seconds=_int("ENV_BUILDER_GC_INTERVAL_SECONDS", 24 * 3600),
        gc_tmp_age_seconds=_int("ENV_BUILDER_GC_TMP_AGE_SECONDS", 3600),
        gc_previous_age_seconds=_int(
            "ENV_BUILDER_GC_PREVIOUS_AGE_SECONDS", 7 * 24 * 3600
        ),
        gc_orphan_grace_seconds=_int(
            "ENV_BUILDER_GC_ORPHAN_GRACE_SECONDS", 3600
        ),
    )


# Lazy singleton — first access loads, subsequent reuse. Tests can
# monkeypatch `_config_singleton` for isolation.
_config_singleton: Config | None = None


def get_config() -> Config:
    global _config_singleton
    if _config_singleton is None:
        _config_singleton = load_config()
    return _config_singleton
