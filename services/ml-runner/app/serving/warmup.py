"""H2 — Warm-on-boot loader for pinned (alias-bound) deployments.

When the ml-runner process starts (Railway redeploy, container restart,
OOM-kill recovery), the :class:`ModelCache` is empty. Without warmup the
**first** ``/predict`` for any live alias pays the full cold-load cost:
mint signed URL → download model.joblib → ``joblib.load`` → predict.
For AutoGluon tarballs that can run into the multiple-second range.

The warmup loader closes that window:

  1. Query the registry for every alias whose ``deployment_state`` is
     ``ready`` or ``degraded`` (the two states that admit traffic).
  2. For each one, pin the cache key + ``get_or_load`` the artifact
     under a bounded concurrency budget.
  3. Report a structured :class:`WarmupReport` to the lifespan caller so
     the ``/health`` endpoint can flip from ``warming`` to ``ok`` only
     after the loader finishes.

Failures on individual models are isolated — a broken adapter or
missing artifact must not block the service from booting. The failure
is logged + counted; the alias stays in whatever DB state it was in
(the H3 health loop will pick up the divergence on the next sweep).

Design choices
--------------
* **Pin before load.** The warmup path pins the key first, then triggers
  ``get_or_load``. This guarantees the new entry is exempt from eviction
  during the warmup sweep itself (a sibling load can not knock out a
  freshly-warmed deployment).
* **Bounded concurrency.** A semaphore caps in-flight loads so we don't
  saturate Supabase Storage on boot for a tenant with dozens of live
  deployments. Default 4; Railway 8GB tier handles that comfortably.
* **Skip on capacity exceeded.** If ``model_cache_max_pinned`` is lower
  than the live alias count, surplus aliases are logged + counted but
  do not raise. Operators must raise the cap to fully warm.
* **User adapters are skipped.** Their cache lives inside
  ``routers/predict`` keyed on the same triple but storing a different
  object shape. Pinning them needs the same surface there; deferred
  until the user-adapter cache adopts pin/unpin.

DB role
-------
Reads use the shared :class:`AsyncPgClient.pool` (``ml_runner_reader``
role). The SQL touches three tables — ``ml_model_aliases``,
``ml_model_versions``, ``ml_registered_models`` — all of which the
runner reader already has SELECT on.
"""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Awaitable, Callable

from psycopg_pool import AsyncConnectionPool

from .model_cache import (
    DeploymentCapacityExceeded,
    ModelCache,
    ModelCacheKey,
    ProbeMeta,
)
from .signed_url import SignedUrlError, mint_signed_download_url

logger = logging.getLogger(__name__)


# ──────────────────────────────────────────────────────────────────
# SQL
# ──────────────────────────────────────────────────────────────────
#
# Pulls every alias-bound, serveable version in the entire DB. We do
# this once at boot so the warmup cost is amortised across N requests
# rather than paid per-request.
#
# Filters:
#   * deployment_state IN ('ready','degraded') — only states that admit
#     /predict traffic (see /predict gate in routers/predict.py).
#   * v.artifact_uri IS NOT NULL — external-source versions don't have
#     a runner-managed artifact and don't need warming.
#   * v.algorithm IS NOT NULL OR v.adapter_class_name IS NOT NULL —
#     same gate the API list uses to consider a version serveable.
#
# adapter_class_name is selected so we can skip user-adapter versions
# (whose cache lives in routers/predict). H1.4 will warm those too.

_WARM_QUERY_SQL = """
SELECT
    m.workspace_id::text     AS workspace_id,
    m.id::text               AS model_id,
    m.name                   AS model_name,
    a.alias                  AS alias,
    a.deployment_state       AS deployment_state,
    v.id::text               AS version_id,
    v.version                AS version_number,
    v.artifact_uri           AS artifact_uri,
    v.artifact_hash          AS artifact_hash,
    v.adapter_class_name     AS adapter_class_name,
    -- H3: fetched so the warmup pin can carry ProbeMeta. Both columns
    -- are nullable in the schema (Approach A versions have algorithm,
    -- legacy run-derived rows may not), so the warmup loader skips
    -- health-loop tracking when algorithm is null even though the load
    -- still succeeds.
    v.algorithm              AS algorithm,
    v.signature              AS signature
FROM   public.ml_registered_models  m
JOIN   public.ml_model_aliases      a ON a.model_id   = m.id
JOIN   public.ml_model_versions     v ON v.id         = a.version_id
WHERE  a.deployment_state IN ('ready', 'degraded')
  AND  v.artifact_uri IS NOT NULL
  AND  (v.algorithm IS NOT NULL OR v.adapter_class_name IS NOT NULL)
"""


# ──────────────────────────────────────────────────────────────────
# Public types
# ──────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class WarmupTarget:
    """One alias-bound version that the loader should warm."""
    workspace_id: str
    model_id: str
    model_name: str
    alias: str
    deployment_state: str
    version_id: str
    version_number: int
    artifact_uri: str
    artifact_hash: str | None
    adapter_class_name: str | None  # set => user-adapter; skip in S1
    # H3 — Populated for built-in adapter targets so the warmup pin can
    # carry ProbeMeta to the background health loop. Null for legacy
    # rows that don't have algorithm stamped; those still warm but the
    # health loop will skip them (no ProbeMeta → no probe).
    algorithm: str | None = None
    signature_inputs: list[dict[str, Any]] = field(default_factory=list)

    @property
    def cache_key(self) -> ModelCacheKey:
        return ModelCacheKey(
            workspace_id=self.workspace_id,
            model_id=self.model_id,
            version=self.version_number,
        )

    @property
    def is_user_adapter(self) -> bool:
        return self.adapter_class_name is not None

    def probe_meta(self) -> ProbeMeta | None:
        """Build a ProbeMeta for the health loop. Returns None when the
        version row didn't stamp ``algorithm`` (legacy / pre-PR6 row)."""
        if self.algorithm is None:
            return None
        return ProbeMeta(
            algorithm=self.algorithm,
            signature_inputs=list(self.signature_inputs),
            version_id=self.version_id,
        )


@dataclass
class WarmupReport:
    """Outcome of a warmup sweep — surfaced via /health and logged.

    ``loaded`` + ``failed`` + ``skipped_user_adapter`` +
    ``skipped_capacity`` must equal ``discovered`` (every target falls
    into exactly one bucket). The lifespan caller relies on this to
    decide whether the service is ready to accept traffic.
    """
    discovered: int = 0
    loaded: int = 0
    failed: int = 0
    skipped_user_adapter: int = 0
    skipped_capacity: int = 0
    duration_seconds: float = 0.0
    errors: list[str] = field(default_factory=list)

    def summary(self) -> dict[str, Any]:
        return {
            "discovered": self.discovered,
            "loaded": self.loaded,
            "failed": self.failed,
            "skipped_user_adapter": self.skipped_user_adapter,
            "skipped_capacity": self.skipped_capacity,
            "duration_seconds": round(self.duration_seconds, 3),
        }


# Type alias for the signed-URL minter so tests can inject a fake
# without touching real Supabase Storage.
MintSignedUrlFn = Callable[..., Awaitable[str]]
"""``async (bucket, object_path, *, ttl_seconds) -> str``."""


# ──────────────────────────────────────────────────────────────────
# Discovery
# ──────────────────────────────────────────────────────────────────


async def discover_warmup_targets(
    pool: AsyncConnectionPool,
) -> list[WarmupTarget]:
    """Query the registry for every alias whose ``deployment_state``
    admits traffic. Returns an empty list when the DB has no live
    deployments (still a valid boot path — service comes up cold).
    """
    async with pool.connection() as conn:
        async with conn.cursor(row_factory=None) as cur:
            await cur.execute(_WARM_QUERY_SQL)
            rows = await cur.fetchall()

    targets: list[WarmupTarget] = []
    for row in rows:
        (
            workspace_id,
            model_id,
            model_name,
            alias,
            deployment_state,
            version_id,
            version_number,
            artifact_uri,
            artifact_hash,
            adapter_class_name,
            algorithm,
            signature_raw,
        ) = row
        # signature is stored as JSONB { inputs: [...], outputs: [...] }
        # for current rows, or a bare list for legacy ones. Normalise to
        # the list-of-fields shape the ProbeMeta expects.
        if isinstance(signature_raw, dict):
            sig_list = signature_raw.get("inputs", []) or []
        elif isinstance(signature_raw, list):
            sig_list = signature_raw
        else:
            sig_list = []
        targets.append(
            WarmupTarget(
                workspace_id=str(workspace_id),
                model_id=str(model_id),
                model_name=str(model_name),
                alias=str(alias),
                deployment_state=str(deployment_state),
                version_id=str(version_id),
                version_number=int(version_number),
                artifact_uri=str(artifact_uri),
                artifact_hash=artifact_hash,
                adapter_class_name=adapter_class_name,
                algorithm=algorithm,
                signature_inputs=list(sig_list),
            )
        )
    return targets


# ──────────────────────────────────────────────────────────────────
# Per-target load
# ──────────────────────────────────────────────────────────────────


async def _warm_one(
    target: WarmupTarget,
    *,
    cache: ModelCache,
    mint_signed_url: MintSignedUrlFn,
    bucket: str,
    ttl_seconds: int,
    report: WarmupReport,
) -> None:
    """Pin + load a single target. Mutates ``report`` in place. Never
    raises — all failures are captured into the report so one bad
    deployment cannot derail the sweep."""

    if target.is_user_adapter:
        # User adapters live in a separate cache (routers/predict);
        # pinning them needs that surface. Tracked for H1.4.
        report.skipped_user_adapter += 1
        return

    # Pin first so the entry is LRU-immune the moment ``get_or_load``
    # populates it (closes the warmup-race window where a sibling load
    # could evict a freshly-warmed deployment). H3: stamp ProbeMeta so
    # the background health loop can re-probe this entry.
    try:
        cache.pin(target.cache_key, probe_meta=target.probe_meta())
    except DeploymentCapacityExceeded as err:
        report.skipped_capacity += 1
        msg = (
            f"capacity exceeded: workspace={target.workspace_id} "
            f"model={target.model_name} alias={target.alias} "
            f"pinned={err.pinned} max={err.max_pinned}"
        )
        report.errors.append(msg)
        logger.warning("warmup capacity exceeded", extra={
            "workspace_id": target.workspace_id,
            "model_name": target.model_name,
            "alias": target.alias,
            "pinned": err.pinned,
            "max_pinned": err.max_pinned,
        })
        return

    # Mint signed URL + trigger load. On failure we unpin so capacity
    # is freed for the next attempt; the entry was never populated.
    try:
        signed_url = await mint_signed_url(
            bucket=bucket,
            object_path=target.artifact_uri,
            ttl_seconds=ttl_seconds,
        )
        await cache.get_or_load(
            target.cache_key,
            signed_url=signed_url,
            expected_sha256=target.artifact_hash,
            version_id=target.version_id,
        )
    except (SignedUrlError, Exception) as err:  # noqa: BLE001 — see below
        # We want every failure path bucketed into ``failed`` regardless
        # of cause: Storage-side (SignedUrlError, network), runner-side
        # (joblib corruption, missing dependency), or DB-side races. The
        # report carries the diagnostic; logs carry the stack.
        cache.unpin(target.cache_key)
        report.failed += 1
        msg = (
            f"load failed: workspace={target.workspace_id} "
            f"model={target.model_name} alias={target.alias} v={target.version_number} "
            f"err={type(err).__name__}: {str(err)[:200]}"
        )
        report.errors.append(msg)
        logger.warning("warmup load failed", extra={
            "workspace_id": target.workspace_id,
            "model_name": target.model_name,
            "alias": target.alias,
            "version_number": target.version_number,
            "err": str(err)[:500],
        })
        return

    report.loaded += 1
    logger.info("warmup loaded", extra={
        "workspace_id": target.workspace_id,
        "model_name": target.model_name,
        "alias": target.alias,
        "version_number": target.version_number,
    })


# ──────────────────────────────────────────────────────────────────
# Public entry — orchestrate the sweep
# ──────────────────────────────────────────────────────────────────


async def warm_pinned_aliases(
    *,
    pool: AsyncConnectionPool,
    cache: ModelCache,
    mint_signed_url: MintSignedUrlFn,
    bucket: str,
    ttl_seconds: int,
    concurrency: int = 4,
) -> WarmupReport:
    """Discover live aliases + pin-and-load each one under a bounded
    semaphore. Returns a :class:`WarmupReport` summarising the sweep.

    Never raises: a DB error during discovery aborts the sweep but
    still returns a report with ``discovered=0`` so the caller can
    distinguish "no live aliases" from "DB unreachable" via the logs.
    """

    started = time.monotonic()
    report = WarmupReport()

    try:
        targets = await discover_warmup_targets(pool)
    except Exception as err:  # noqa: BLE001 — DB unreachable / RLS denied / etc.
        report.duration_seconds = time.monotonic() - started
        report.errors.append(f"discover failed: {type(err).__name__}: {err}")
        logger.exception("warmup discovery failed")
        return report

    report.discovered = len(targets)
    if not targets:
        report.duration_seconds = time.monotonic() - started
        return report

    sem = asyncio.Semaphore(max(1, concurrency))

    async def _bounded(t: WarmupTarget) -> None:
        async with sem:
            await _warm_one(
                t,
                cache=cache,
                mint_signed_url=mint_signed_url,
                bucket=bucket,
                ttl_seconds=ttl_seconds,
                report=report,
            )

    await asyncio.gather(*(_bounded(t) for t in targets))
    report.duration_seconds = time.monotonic() - started
    return report


__all__ = [
    "WarmupTarget",
    "WarmupReport",
    "discover_warmup_targets",
    "warm_pinned_aliases",
]
