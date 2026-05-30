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
    v.id                                          AS version_id,
    v.version                                     AS version_number,
    v.artifact_uri                                AS artifact_uri,
    v.artifact_hash                               AS artifact_hash,
    v.signature                                   AS signature,
    -- Phase 5.5: prefer the column on the version row (stamped by the
    -- validate-artifact worker for upload-derived versions) and fall
    -- back to the training-run config for run-derived versions. This
    -- lets `/predict/alias` dispatch to an adapter regardless of how
    -- the version was created.
    COALESCE(v.algorithm, r.config ->> 'algorithm') AS algorithm,
    -- Approach A — Phase 2. NULL for built-in algorithm versions; set
    -- when the SDK shipped a user-defined adapter.py alongside the
    -- model bytes. When set, the runner exec()s the file and resolves
    -- adapter_class_name as the class to instantiate.
    v.adapter_source_path                         AS adapter_source_path,
    v.adapter_class_name                          AS adapter_class_name,
    v.external_mode                               AS external_mode,
    -- NON-SECRET projection only. authToken is deliberately excluded so
    -- the plaintext credential never reaches the runner process.
    CASE WHEN v.source_type = 'external'
         THEN jsonb_build_object(
             'url',       v.external_config ->> 'url',
             'method',    v.external_config ->> 'method',
             'headers',   v.external_config ->  'headers',
             'auth_type', v.external_config ->> 'authType'
         )
         ELSE NULL
    END                                           AS external_projection,
    m.id                                          AS model_id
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

    Approach A — Phase 2: ``adapter_source_path`` and
    ``adapter_class_name`` are populated when the version was published
    via the SDK with a user-defined :class:`node.adapters.base.BaseAdapter`
    subclass. The predict path branches on
    ``has_user_adapter`` to take the ``exec()``-the-source route instead
    of dispatching through the built-in algorithm registry. Both are
    None for run-derived / built-in versions.
    """
    model_id: str
    version_id: str
    version_number: int
    algorithm: str
    task: str
    artifact_uri: str
    artifact_hash: str | None
    signature_inputs: list[dict[str, Any]] = field(default_factory=list)
    adapter_source_path: str | None = None
    adapter_class_name: str | None = None
    # source_type='external' versions: serving mode + a NON-SECRET
    # projection of external_config (url/method/headers/auth_type — never
    # the authToken; the platform attaches the credential server-side at
    # the egress chokepoint). Both None for upload / built-in versions.
    external_mode: str | None = None
    external_projection: dict[str, Any] | None = None

    @property
    def has_user_adapter(self) -> bool:
        """True iff the version ships a user-defined adapter the runner
        must exec() rather than dispatch through the built-in registry."""
        return bool(self.adapter_source_path) and bool(self.adapter_class_name)

    @property
    def is_external_runner(self) -> bool:
        """True iff this is an executable-external version: its predict()
        runs here and its outbound calls are mediated by the Node egress
        chokepoint. MUST be checked before ``has_user_adapter`` (which is
        also True here, since the adapter .py columns are set)."""
        return self.external_mode == "runner" and self.external_projection is not None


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

        Resolution order (M4 §7 dual-read):
        1. New registry path (alias table JOIN).
        2. Legacy fallback if new path returns None — increments
           ``ml_legacy_registry_hits_total`` so operators know when
           it's safe to retire the fallback.

        Returns ``None`` if neither path resolves the alias.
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

            # 1. New registry path.
            resolved = await self._query_db(workspace_id, model_name, alias)

            # 2. Legacy fallback (M4 §7): only if new path returned nothing.
            if resolved is None:
                resolved = await self._resolve_legacy_by_name(
                    workspace_id, model_name, alias
                )
                if resolved is not None:
                    # Import here to avoid module-level circular dependency.
                    from app.serving.metrics import legacy_registry_hits
                    legacy_registry_hits.inc()
                    logger.warning(
                        "legacy_registry_hit",
                        extra={
                            "model": model_name,
                            "alias": alias,
                            "workspace": workspace_id,
                        },
                    )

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

        Builds a key snapshot before mutating to avoid
        ``RuntimeError: dictionary changed size during iteration``.
        """
        # Snapshot to avoid mutating the OrderedDict while iterating.
        to_remove = [
            k for k, v in list(self._cache.items())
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

        Builds a key snapshot before mutating to avoid
        ``RuntimeError: dictionary changed size during iteration``.
        """
        to_remove = [
            k for k, v in list(self._cache.items())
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

    # ── Dual-read / legacy fallback ──────────────────────────────
    #
    # During the M4 cut-over some callers still send model_id + version
    # (the old /predict path) instead of workspace_id + model_name + alias.
    # _resolve_legacy resolves via model_id + version directly so the
    # alias resolver can serve the legacy path too.  Once all SDK versions
    # have migrated to the alias path this method can be removed together
    # with the legacy_registry_hits metric.

    _RESOLVE_LEGACY_SQL = """
SELECT
    m.workspace_id                  AS workspace_id,
    m.name                          AS model_name,
    v.id                            AS version_id,
    v.version                       AS version_number,
    v.artifact_uri                  AS artifact_uri,
    v.artifact_hash                 AS artifact_hash,
    v.signature                     AS signature,
    r.config ->> 'algorithm'        AS algorithm,
    m.id                            AS model_id
FROM  public.ml_model_versions     v
JOIN  public.ml_registered_models  m ON m.id = v.model_id
LEFT JOIN public.ml_training_runs  r ON r.id = v.run_id
WHERE m.workspace_id = %(workspace_id)s
  AND m.id           = %(model_id)s
  AND v.version      = %(version)s
LIMIT 1
"""

    async def _resolve_legacy(
        self,
        workspace_id: str,
        model_id: str,
        version: int,
    ) -> ResolvedAlias | None:
        """Resolve ``(workspace_id, model_id, version)`` to a
        :class:`ResolvedAlias`, bypassing the alias table.

        Used as a fallback when the alias path returns None or when
        the caller supplies the legacy triple.  Results are **not**
        cached in the alias LRU (the model cache is a better fit).
        """
        params = {
            "workspace_id": workspace_id,
            "model_id":     model_id,
            "version":      version,
        }
        async with self._pool.connection() as conn:
            async with conn.cursor(row_factory=None) as cur:
                await cur.execute(self._RESOLVE_LEGACY_SQL, params)
                row = await cur.fetchone()

        if row is None:
            return None

        (
            _legacy_workspace_id,
            _legacy_model_name,
            version_id,
            version_number,
            artifact_uri,
            artifact_hash,
            signature_raw,
            algorithm,
            model_id_out,
        ) = row

        algorithm = algorithm or ""
        task = _task_for(algorithm)
        signature_inputs: list[dict[str, Any]] = signature_raw or []

        return ResolvedAlias(
            model_id=str(model_id_out),
            version_id=str(version_id),
            version_number=int(version_number),
            algorithm=algorithm,
            task=task,
            artifact_uri=artifact_uri or "",
            artifact_hash=artifact_hash,
            signature_inputs=signature_inputs,
        )

    # Legacy SQL: same four-table JOIN but without status filters so that
    # models registered before the M4 schema migration (no status column)
    # can still be resolved during the dual-read transition period.
    _RESOLVE_LEGACY_BY_NAME_SQL = """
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

    async def _resolve_legacy_by_name(
        self,
        workspace_id: str,
        model_name: str,
        alias: str,
    ) -> ResolvedAlias | None:
        """Resolve via a relaxed query (no status filters) as M4 §7 fallback.

        Used when the strict new-path query returns None, indicating the
        model may be in the registry without the ``status = 'published'``
        field set (pre-M4 schema).  Results are **not** cached — the
        next request re-checks the new path first.
        """
        params = {
            "workspace_id": workspace_id,
            "model_name":   model_name,
            "alias":        alias,
        }
        async with self._pool.connection() as conn:
            async with conn.cursor(row_factory=None) as cur:
                await cur.execute(self._RESOLVE_LEGACY_BY_NAME_SQL, params)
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


    _RESERVED_ALIASES: list[str] = ["production", "staging"]
    """Alias strings that every deployment should eagerly hydrate."""

    async def prewarm_reserved(
        self,
        workspace_id: str,
        model_names: list[str],
    ) -> tuple[int, int]:
        """Eagerly populate cache for *production* and *staging* across
        a list of *model_names* within the given workspace.

        This avoids cold-start DB queries for the most critical aliases
        after a deployment restart.  Errors on individual lookups are
        logged but do not abort the batch — partial warming is still
        better than none.

        Returns ``(attempted, succeeded)`` so callers can log the ratio.
        """
        if not model_names:
            return (0, 0)

        attempted = 0
        succeeded = 0
        for model_name in model_names:
            for alias in self._RESERVED_ALIASES:
                attempted += 1
                try:
                    result = await self.resolve(workspace_id, model_name, alias)
                    if result is not None:
                        succeeded += 1
                        logger.info(
                            "prewarm success",
                            extra={
                                "workspace_id": workspace_id,
                                "model_name": model_name,
                                "alias": alias,
                                "version_number": result.version_number,
                            },
                        )
                    else:
                        logger.info(
                            "prewarm skip — alias not registered",
                            extra={
                                "workspace_id": workspace_id,
                                "model_name": model_name,
                                "alias": alias,
                            },
                        )
                except Exception:
                    logger.exception(
                        "prewarm error",
                        extra={
                            "workspace_id": workspace_id,
                            "model_name": model_name,
                            "alias": alias,
                        },
                    )

        return (attempted, succeeded)

    # ── Stats ─────────────────────────────────────────────────────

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
            adapter_source_path,
            adapter_class_name,
            external_mode,
            external_projection,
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
            adapter_source_path=adapter_source_path,
            adapter_class_name=adapter_class_name,
            external_mode=external_mode,
            external_projection=external_projection,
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
