"""Alias resolver for the serving layer.

Maps ``(workspace_id, model_name, alias)`` to a fully-materialised
:class:`ResolvedAlias` that contains everything the predict path needs
without any further DB round-trips:

* ``model_id`` / ``version_id`` / ``version_number``  — stable identifiers
* ``algorithm`` + ``task``  — required by the adapter dispatch table
* ``artifact_uri``  — storage path used to mint a signed download URL
* ``artifact_hash``  — SHA-256 expected by :class:`ModelCache`
* ``signature_inputs``  — column schema for input validation

Concurrency model
-----------------
Cache hits are lock-free (optimistic read via a plain dict lookup).
Cache misses acquire a per-key :class:`asyncio.Lock` so that N
concurrent requests for the same uncached alias result in exactly one
DB query; the rest wait and pick up the populated entry after the lock
is released.  Lock-map mutations are guarded by a single
``_lock_creation_lock`` — the same pattern used by
:class:`app.serving.model_cache.ModelCache`.

LRU eviction
------------
Implemented via :class:`collections.OrderedDict`.  Every cache hit
re-inserts the entry at the tail (most-recently-used end); every
insert past ``max_entries`` pops from the head (least-recently-used).

Invalidation
------------
:meth:`invalidate` is called by :class:`app.serving.invalidator.CacheInvalidator`
when it receives a ``ml_alias_changed`` notification from Postgres.
:meth:`invalidate_version` is called on ``ml_version_archived`` to
evict any alias that was pointing to an archived version.

Database query
--------------
A single JOIN across four tables — intentionally denormalised at read
time to eliminate chained round-trips at serve time:

    SELECT v.id, v.version, v.artifact_uri, v.artifact_hash,
           v.signature, r.config ->> 'algorithm'
    FROM   ml_registered_models  m
    JOIN   ml_model_aliases      a ON a.model_id   = m.id
    JOIN   ml_model_versions     v ON v.id          = a.version_id
    LEFT JOIN ml_training_runs   r ON r.id          = v.run_id
    WHERE  m.workspace_id = %(workspace_id)s
      AND  m.name         = %(model_name)s
      AND  a.alias        = %(alias)s

The role used (``ml_runner_reader``) has BYPASSRLS and SELECT on all
four tables after migration 20260703.
"""

from __future__ import annotations

import asyncio
import logging
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Any

from psycopg_pool import AsyncConnectionPool  # psycopg3

logger = logging.getLogger(__name__)


# ──────────────────────────────────────────────────────────────────
# Algorithm → task mapping
# ──────────────────────────────────────────────────────────────────
# Mirror of lib/ml/runner/python/predict-helpers.ts so we can derive
# the SupportedTask without an extra DB column (the spec column
# `adapter_class` does not exist in the current schema).

_ALGORITHM_TO_TASK: dict[str, str] = {
    "xgboost_classifier":                 "binary_classification",
    "lightgbm_classifier":                "binary_classification",
    "catboost_classifier":                "binary_classification",
    "sklearn_logistic":                   "binary_classification",
    "sklearn_random_forest_classifier":   "binary_classification",
    "xgboost_regressor":                  "regression",
    "lightgbm_regressor":                 "regression",
    "catboost_regressor":                 "regression",
    "sklearn_linear_regression":          "regression",
    "sklearn_random_forest_regressor":    "regression",
    "kmeans":                             "clustering",
    "isolation_forest":                   "anomaly_detection",
}


def _task_for(algorithm: str) -> str:
    """Return the SupportedTask string for *algorithm*.

    Falls back to ``"binary_classification"`` rather than raising so a
    previously-unknown algorithm doesn't crash the resolver on upgrade.
    The mismatch will be surfaced later by the adapter dispatch table.
    """
    return _ALGORITHM_TO_TASK.get(algorithm, "binary_classification")


# ──────────────────────────────────────────────────────────────────
# SQL
# ──────────────────────────────────────────────────────────────────

_RESOLVE_SQL = """
SELECT
    v.id                            AS version_id,
    v.version                       AS version_number,
    v.artifact_uri                  AS artifact_uri,
    v.artifact_hash                 AS artifact_hash,
    v.signature                     AS signature,
    r.config ->> 'algorithm'        AS algorithm,
    m.id                            AS model_id
FROM  public.ml_registered_models  m
JOIN  public.ml_model_aliases      a ON a.model_id   = m.id
JOIN  public.ml_model_versions     v ON v.id          = a.version_id
LEFT JOIN public.ml_training_runs  r ON r.id          = v.run_id
WHERE m.workspace_id = %(workspace_id)s
  AND m.name         = %(model_name)s
  AND a.alias        = %(alias)s
LIMIT 1
"""


# ──────────────────────────────────────────────────────────────────
# Public types
# ──────────────────────────────────────────────────────────────────

@dataclass(frozen=True)
class AliasCacheKey:
    """Triple that uniquely identifies one alias within a workspace."""
    workspace_id: str
    model_name: str
    alias: str


@dataclass(frozen=True)
class ResolvedAlias:
    """Fully-resolved alias — everything /predict/alias needs downstream.

    Kept immutable (``frozen=True``) so entries in the LRU can't be
    accidentally mutated by caller code.
    """
    model_id: str
    version_id: str
    version_number: int
    algorithm: str
    task: str
    artifact_uri: str
    artifact_hash: str | None
    signature_inputs: list[dict[str, Any]] = field(default_factory=list)


@dataclass
class ResolverStats:
    """Mutable hit/miss counters — read via :meth:`AliasResolver.stats`."""
    hits: int = 0
    misses: int = 0
    evictions: int = 0
    invalidations: int = 0

    def hit_rate(self) -> float:
        total = self.hits + self.misses
        return self.hits / total if total > 0 else 0.0


# ──────────────────────────────────────────────────────────────────
# AliasResolver
# ──────────────────────────────────────────────────────────────────

class AliasResolver:
    """LRU cache mapping alias triples to :class:`ResolvedAlias` objects.

    Parameters
    ----------
    pg_pool:
        ``psycopg3`` :class:`AsyncConnectionPool` shared with the rest of
        the application.  The resolver borrows a connection for each cache
        miss and returns it immediately.
    max_entries:
        Maximum number of entries in the LRU.  Defaults to 512 — well
        above the typical alias count per deployment but cheap enough in
        memory (each entry is a few hundred bytes).
    """

    def __init__(
        self,
        pg_pool: AsyncConnectionPool,
        max_entries: int = 512,
    ) -> None:
        self._pool = pg_pool
        self.max_entries = max_entries

        self._cache: OrderedDict[AliasCacheKey, ResolvedAlias] = OrderedDict()
        self._locks: dict[AliasCacheKey, asyncio.Lock] = {}
        self._lock_creation_lock = asyncio.Lock()
        self._stats = ResolverStats()

    # ── Public API ────────────────────────────────────────────────

    async def resolve(
        self,
        workspace_id: str,
        model_name: str,
        alias: str,
    ) -> ResolvedAlias | None:
        """Return the :class:`ResolvedAlias` for the given triple.

        Returns ``None`` if the alias does not exist in the registry.
        Raises :class:`psycopg.Error` on DB failure (caller should map to
        a 502 response).

        Hot path (cache hit) is lock-free and typically <1 µs.
        """
        key = AliasCacheKey(workspace_id, model_name, alias)

        # Fast path — no lock for a cache hit.
        entry = self._cache_lookup(key)
        if entry is not None:
            self._stats.hits += 1
            return entry

        # Slow path — acquire per-key lock to dedup concurrent misses.
        lock = await self._get_or_create_lock(key)
        async with lock:
            # Re-check after acquiring; another waiter may have populated.
            entry = self._cache_lookup(key)
            if entry is not None:
                self._stats.hits += 1
                return entry

            self._stats.misses += 1
            resolved = await self._query_db(workspace_id, model_name, alias)
            if resolved is None:
                return None

            self._cache[key] = resolved
            self._cache.move_to_end(key)
            self._evict_if_needed()
            logger.info(
                "alias resolver cache miss — populated",
                extra={
                    "workspace_id": workspace_id,
                    "model_name": model_name,
                    "alias": alias,
                    "version_number": resolved.version_number,
                },
            )
            return resolved

    def invalidate(self, model_id: str, alias: str) -> None:
        """Evict all cache entries whose model_id and alias match.

        Called by :class:`CacheInvalidator` on ``ml_alias_changed``.
        We scan the entire cache because the key includes
        ``(workspace_id, model_name)`` which we don't have from the
        notification payload — model_id is enough to uniquely identify
        the model, but the alias string lets us scope the eviction more
        precisely.
        """
        to_remove = [
            k for k, v in self._cache.items()
            if v.model_id == model_id and k.alias == alias
        ]
        for k in to_remove:
            del self._cache[k]
            self._locks.pop(k, None)
            self._stats.invalidations += 1

        if to_remove:
            logger.info(
                "alias cache invalidated",
                extra={"model_id": model_id, "alias": alias, "count": len(to_remove)},
            )

    def invalidate_version(self, version_id: str) -> None:
        """Evict all entries pointing to *version_id*.

        Called by :class:`CacheInvalidator` on ``ml_version_archived``.
        Any alias pointing to an archived version must be resolved fresh
        (the registry should now point it elsewhere, or return None).
        """
        to_remove = [
            k for k, v in self._cache.items()
            if v.version_id == version_id
        ]
        for k in to_remove:
            del self._cache[k]
            self._locks.pop(k, None)
            self._stats.invalidations += 1

        if to_remove:
            logger.info(
                "alias cache evicted by version archival",
                extra={"version_id": version_id, "count": len(to_remove)},
            )

    def stats(self) -> ResolverStats:
        """Snapshot copy of hit/miss/eviction counters."""
        return ResolverStats(
            hits=self._stats.hits,
            misses=self._stats.misses,
            evictions=self._stats.evictions,
            invalidations=self._stats.invalidations,
        )

    def size(self) -> int:
        """Current number of entries in the LRU."""
        return len(self._cache)

    # ── Internals ─────────────────────────────────────────────────

    def _cache_lookup(self, key: AliasCacheKey) -> ResolvedAlias | None:
        """Promote-on-hit LRU lookup. Not thread-safe — caller must hold
        the per-key lock (or accept the risk on the hot path fast-check)."""
        entry = self._cache.get(key)
        if entry is not None:
            self._cache.move_to_end(key)
        return entry

    async def _get_or_create_lock(self, key: AliasCacheKey) -> asyncio.Lock:
        async with self._lock_creation_lock:
            if key not in self._locks:
                self._locks[key] = asyncio.Lock()
            return self._locks[key]

    async def _query_db(
        self,
        workspace_id: str,
        model_name: str,
        alias: str,
    ) -> ResolvedAlias | None:
        """Execute the 4-table JOIN. Returns None if the alias doesn't exist."""
        params = {
            "workspace_id": workspace_id,
            "model_name":   model_name,
            "alias":        alias,
        }
        async with self._pool.connection() as conn:
            async with conn.cursor(row_factory=None) as cur:
                await cur.execute(_RESOLVE_SQL, params)
                row = await cur.fetchone()

        if row is None:
            return None

        (
            version_id,
            version_number,
            artifact_uri,
            artifact_hash,
            signature_raw,
            algorithm,
            model_id,
        ) = row

        algorithm = algorithm or ""
        task = _task_for(algorithm)

        # signature is stored as JSONB list [{name, type, nullable}, ...]
        signature_inputs: list[dict[str, Any]] = signature_raw or []

        return ResolvedAlias(
            model_id=str(model_id),
            version_id=str(version_id),
            version_number=int(version_number),
            algorithm=algorithm,
            task=task,
            artifact_uri=artifact_uri or "",
            artifact_hash=artifact_hash,
            signature_inputs=signature_inputs,
        )

    def _evict_if_needed(self) -> None:
        while len(self._cache) > self.max_entries:
            evicted_key, _ = self._cache.popitem(last=False)
            self._locks.pop(evicted_key, None)
            self._stats.evictions += 1
            logger.debug(
                "alias resolver LRU eviction",
                extra={
                    "workspace_id": evicted_key.workspace_id,
                    "model_name":   evicted_key.model_name,
                    "alias":        evicted_key.alias,
                },
            )


__all__ = [
    "AliasResolver",
    "AliasCacheKey",
    "ResolvedAlias",
    "ResolverStats",
]
