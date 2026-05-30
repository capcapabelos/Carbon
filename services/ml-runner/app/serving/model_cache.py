"""LRU model cache for the serving layer.

Keyed on ``(workspace_id, model_id, version)``. Each entry holds the
joblib-loaded model object plus the local file it was deserialised
from (kept around so eviction can clean up disk too).

Concurrency model
-----------------
A cache miss does two slow things: download a multi-MB model.joblib
and joblib.load it. If N concurrent /predict requests land on the
same uncached key, we don't want N parallel downloads — that wastes
bandwidth, hammers Storage's signed-URL endpoints, and risks
multiple concurrent joblib.loads filling memory.

Per-key locking solves it: the first request to take the lock does
the work; the rest wait, then find the entry already populated by
the time they re-check after acquiring. Lock map mutations (insert
new lock for a never-seen key) are guarded by a single creation
lock, since two requests racing to create a lock would otherwise
each get their own and defeat the dedup.

Eviction
--------
LRU via :class:`OrderedDict`: every hit promotes the entry to
"most recently used"; inserts past ``max_entries`` evict the oldest.
Evicted on-disk files are unlinked best-effort. The per-key lock
is also dropped to avoid unbounded growth in the lock map.

Failure recovery
----------------
A download or load that raises does NOT poison the cache: the entry
is never inserted on the failure path, so the next request retries
from scratch. The local file (if any) is removed on integrity /
load failures.

Dependency injection
--------------------
The download and load functions are injected so tests can run
without real Storage / disk. Production wires them to
:func:`app.storage.download_file_from_signed_url` and
:func:`app.training.persist.load_model`.
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections import OrderedDict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Awaitable, Callable, Optional

logger = logging.getLogger(__name__)


# ──────────────────────────────────────────────────────────────────
# Public types
# ──────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class ModelCacheKey:
    """Workspace-scoped to defend against any future cross-tenant
    artifact-uri collision; in practice ``(model_id, version)`` is
    already globally unique."""

    workspace_id: str
    model_id: str
    version: int


@dataclass(frozen=True)
class ModelCacheEntry:
    """One cached, deserialised model.

    ``file_path`` is the local copy on disk; the cache owns its
    lifecycle and unlinks it on eviction.
    ``version_id`` is the registry UUID stored so that
    :meth:`ModelCache.evict_by_version_id` can locate this entry
    without keeping a separate index.
    """

    model: Any
    file_path: Path
    sha256: str
    size_bytes: int
    cached_at_ms: int
    version_id: str = ""  # populated from ResolvedAlias.version_id; empty on legacy path


class DeploymentCapacityExceeded(Exception):
    """H1 — raised when a pin request would exceed ``max_pinned``.

    The deploy route maps this to a 409 + ``DEPLOYMENT_CAPACITY_EXCEEDED``
    error code so operators can react (raise the cap, archive an old
    deployment) instead of silently evicting a sibling.
    """

    def __init__(self, pinned: int, max_pinned: int) -> None:
        super().__init__(
            f"pin capacity exhausted: pinned={pinned} max={max_pinned}",
        )
        self.pinned = pinned
        self.max_pinned = max_pinned


@dataclass(frozen=True)
class ProbeMeta:
    """H3 — metadata captured at pin time so the background health
    loop can synthesise a probe row without a DB round-trip per tick.

    Held in a parallel ``_probe_meta`` dict keyed on ModelCacheKey;
    cleared on unpin. None means "pin without health-probe tracking"
    (e.g. user-adapter pins until H1.4 lands).

    ``algorithm`` is the built-in adapter key (xgboost_classifier, etc.)
    used by the health loop to redispatch ``adapter.predict``.
    ``signature_inputs`` is the list of {name,type,nullable} the
    synth-row builder uses; same format as DeployProbeRequest.
    ``version_id`` is the registry UUID — surfaced via the
    observability endpoint so Node can join DB state without a second
    lookup."""
    algorithm: str
    signature_inputs: list[dict[str, Any]]
    version_id: str


@dataclass
class CacheStats:
    """Mutable counters. Read via :meth:`ModelCache.stats`."""

    hits: int = 0
    misses: int = 0
    evictions: int = 0

    def hit_rate(self) -> float:
        total = self.hits + self.misses
        return self.hits / total if total > 0 else 0.0


# ──────────────────────────────────────────────────────────────────
# DI hooks
# ──────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class _DownloadInfo:
    """Minimal subset of ``DownloadResult`` the cache uses. Avoids a
    direct import dependency on :mod:`app.storage` in the type signature
    of the DI hook so test fakes stay simple."""

    sha256: str
    bytes_downloaded: int


DownloadFn = Callable[..., Awaitable[_DownloadInfo]]
"""``async (signed_url, target_path, *, expected_sha256=None) -> _DownloadInfo``."""

LoadFn = Callable[..., Any]
"""``(path, *, expected_class=None) -> Any``."""


# ──────────────────────────────────────────────────────────────────
# ModelCache
# ──────────────────────────────────────────────────────────────────


class ModelCache:
    """Async-safe LRU cache of joblib-loaded models.

    Production wiring (PR6.4 / app/main.py lifespan):

        from app.storage import download_file_from_signed_url
        from app.training.persist import load_model

        cache = ModelCache(
            cache_dir=Path(settings.model_cache_dir),
            max_entries=settings.model_cache_max_entries,
            download_fn=_default_download_adapter,
            load_fn=load_model,
        )
    """

    def __init__(
        self,
        *,
        cache_dir: Path,
        max_entries: int,
        download_fn: DownloadFn,
        load_fn: LoadFn,
        max_pinned: int | None = None,
    ) -> None:
        if max_entries < 1:
            raise ValueError(f"max_entries must be >= 1, got {max_entries}")
        self._cache_dir = cache_dir
        self._cache_dir.mkdir(parents=True, exist_ok=True)
        self.max_entries = max_entries
        # H1 — Pinned entries are exempt from LRU eviction. ``max_pinned``
        # caps how many a single runner can hold so a runaway deploy loop
        # cannot starve the LRU set; defaults to ``max_entries`` (every
        # cache slot may be pinned). Set lower to reserve hot LRU room.
        if max_pinned is None:
            max_pinned = max_entries
        if max_pinned < 0:
            raise ValueError(f"max_pinned must be >= 0, got {max_pinned}")
        self.max_pinned = max_pinned
        self._download_fn = download_fn
        self._load_fn = load_fn

        self._entries: OrderedDict[ModelCacheKey, ModelCacheEntry] = OrderedDict()
        self._locks: dict[ModelCacheKey, asyncio.Lock] = {}
        self._lock_creation_lock = asyncio.Lock()
        # Separate coarse lock used only for bulk eviction scans so that
        # the hot per-key path (get_or_load) never contends on it.
        self._eviction_lock = asyncio.Lock()
        # H1 — Set of pinned keys. Eviction skips entries in this set.
        # Kept separate from the entry dataclass so pins survive
        # entry-object replacement (e.g. re-download).
        self._pinned: set[ModelCacheKey] = set()
        # H3 — Per-pin probe metadata used by the background health
        # loop. Cleared on unpin. May be None for pins without
        # tracking (user-adapter path until H1.4).
        self._probe_meta: dict[ModelCacheKey, ProbeMeta] = {}
        self._stats = CacheStats()

    # ── Public API ────────────────────────────────────────────

    async def get_or_load(
        self,
        key: ModelCacheKey,
        *,
        signed_url: str,
        expected_sha256: Optional[str] = None,
        expected_class: Optional[type] = None,
        version_id: str = "",
    ) -> ModelCacheEntry:
        """Return a cached model or download+load on miss.

        Concurrent calls with the same key share the per-key lock so
        only one worker pays the download cost; the rest wait and pick
        up the entry on the post-lock recheck.

        ``version_id`` is the registry UUID for the version; supply it
        so :meth:`evict_by_version_id` can locate the entry without a
        secondary index.
        """
        # Fast path — no lock needed for a hit.
        cached = self._cache_lookup(key, mark_hit=True)
        if cached is not None:
            return cached

        lock = await self._get_or_create_lock(key)
        async with lock:
            # Re-check after acquiring; another waiter may have populated.
            cached = self._cache_lookup(key, mark_hit=True)
            if cached is not None:
                return cached

            self._stats.misses += 1
            entry = await self._download_and_load(
                key,
                signed_url=signed_url,
                expected_sha256=expected_sha256,
                expected_class=expected_class,
                version_id=version_id,
            )
            self._entries[key] = entry
            self._evict_if_needed()
            return entry

    def stats(self) -> CacheStats:
        """Snapshot of hit/miss/eviction counters. Returns a copy so
        callers can't mutate internal state."""
        return CacheStats(
            hits=self._stats.hits,
            misses=self._stats.misses,
            evictions=self._stats.evictions,
        )

    def size(self) -> int:
        return len(self._entries)

    def contains(self, key: ModelCacheKey) -> bool:
        """Lookup that does NOT touch LRU order or stats. For tests
        and introspection only."""
        return key in self._entries

    # ── H1 — Pin/unpin (deploy-state-driven) ────────────────────

    def pin(
        self,
        key: ModelCacheKey,
        *,
        probe_meta: ProbeMeta | None = None,
    ) -> None:
        """Mark ``key`` as immune to LRU eviction.

        Called by the deploy probe handler after a successful load so the
        live-deployed model stays resident across LRU pressure.
        Idempotent: re-pinning an already-pinned key is a no-op, but
        ``probe_meta`` is updated on every call (so a re-deploy that
        changes signature or algorithm refreshes the stored metadata).

        Raises :class:`DeploymentCapacityExceeded` when adding a new pin
        would push ``len(pinned_keys()) > max_pinned``. Already-pinned
        keys are unaffected.

        Does **not** require the key to be in the cache yet — callers
        may pin a key whose download is in flight (warmup path); the
        first ``get_or_load`` that lands populates the entry, and the
        pinned flag controls eviction from then on.

        ``probe_meta`` (H3) is stored alongside the pin so the
        background health loop can run synth-row predicts without a
        DB round-trip. Pass ``None`` to opt out of health-loop
        tracking (the pin still works; it just won't be probed)."""
        if key not in self._pinned:
            if len(self._pinned) >= self.max_pinned:
                raise DeploymentCapacityExceeded(
                    pinned=len(self._pinned),
                    max_pinned=self.max_pinned,
                )
            self._pinned.add(key)
        if probe_meta is not None:
            self._probe_meta[key] = probe_meta

    def unpin(self, key: ModelCacheKey) -> None:
        """Drop the pin flag on ``key``. No-op if not pinned.

        After unpinning, the entry is eligible for LRU eviction on the
        next insert that pushes the cache past ``max_entries``. The
        entry itself is **not** removed; call :meth:`evict_by_version_id`
        or :meth:`clear` for that. Probe metadata is dropped."""
        self._pinned.discard(key)
        self._probe_meta.pop(key, None)

    def is_pinned(self, key: ModelCacheKey) -> bool:
        return key in self._pinned

    def pinned_keys(self) -> list[ModelCacheKey]:
        """Snapshot of currently-pinned keys. Used by the warmup loader
        and the background health-probe loop (H3) to enumerate aliased
        deployments without touching the DB on every tick."""
        return list(self._pinned)

    def get_probe_meta(self, key: ModelCacheKey) -> ProbeMeta | None:
        """Return the probe metadata stored alongside the pin (H3).
        Returns None for unpinned keys or pins created without meta."""
        return self._probe_meta.get(key)

    def get_entry(self, key: ModelCacheKey) -> ModelCacheEntry | None:
        """Read an entry without touching LRU order or stats. Used by
        the health loop, which must not be visible to hit-rate metrics."""
        return self._entries.get(key)

    async def evict_by_version_id(self, version_id: str) -> int:
        """Evict all cache entries whose ``version_id`` matches.

        Called by :class:`app.serving.invalidator.CacheInvalidator` on
        ``ml_version_archived`` notifications.  Uses a snapshot of keys
        so the OrderedDict is never mutated during iteration.

        Returns the number of entries evicted.
        """
        async with self._eviction_lock:
            # Snapshot keys to avoid mutating the dict during iteration.
            to_evict = [
                k for k, v in self._entries.items()
                if v.version_id == version_id
            ]
            evicted = 0
            for key in to_evict:
                entry = self._entries.pop(key, None)
                if entry is not None:
                    self._safe_unlink(entry.file_path)
                    self._locks.pop(key, None)
                    # An archived version should not stay pinned — the
                    # alias that pinned it is no longer authoritative.
                    self._pinned.discard(key)
                    self._probe_meta.pop(key, None)
                    self._stats.evictions += 1
                    evicted += 1
                    logger.info(
                        "model cache evicted by version archival",
                        extra={
                            "version_id": version_id,
                            "workspace_id": key.workspace_id,
                            "model_id": key.model_id,
                            "version": key.version,
                        },
                    )
        return evicted

    def clear(self) -> None:
        """Drop all entries and unlink local files. Used in tests and
        for emergency reset; not exposed via HTTP."""
        for entry in list(self._entries.values()):
            self._safe_unlink(entry.file_path)
        self._entries.clear()
        self._locks.clear()
        self._pinned.clear()
        self._probe_meta.clear()

    # ── Internals ─────────────────────────────────────────────

    def _cache_lookup(
        self, key: ModelCacheKey, *, mark_hit: bool,
    ) -> Optional[ModelCacheEntry]:
        entry = self._entries.get(key)
        if entry is None:
            return None
        # LRU bump
        self._entries.move_to_end(key)
        if mark_hit:
            self._stats.hits += 1
        return entry

    async def _get_or_create_lock(self, key: ModelCacheKey) -> asyncio.Lock:
        # Fast path: lock already exists.
        existing = self._locks.get(key)
        if existing is not None:
            return existing
        async with self._lock_creation_lock:
            existing = self._locks.get(key)
            if existing is not None:
                return existing
            new_lock = asyncio.Lock()
            self._locks[key] = new_lock
            return new_lock

    async def _download_and_load(
        self,
        key: ModelCacheKey,
        *,
        signed_url: str,
        expected_sha256: Optional[str],
        expected_class: Optional[type],
        version_id: str = "",
    ) -> ModelCacheEntry:
        target_path = self._cache_dir / _local_filename(key)

        download_info = await self._download_fn(
            signed_url, target_path, expected_sha256=expected_sha256,
        )

        try:
            from app.serving.metrics import artifact_load_duration
            _load_start = time.monotonic()
            model = self._load_fn(target_path, expected_class=expected_class)
            elapsed_ms = (time.monotonic() - _load_start) * 1000
            
            adapter_class = type(model).__name__ if not isinstance(model, type) else model.__name__
            if expected_class:
                adapter_class = expected_class.__name__
                
            artifact_load_duration.labels(adapter_class=adapter_class).observe(elapsed_ms)
        except Exception:
            self._safe_unlink(target_path)
            raise

        return ModelCacheEntry(
            model=model,
            file_path=target_path,
            sha256=download_info.sha256,
            size_bytes=download_info.bytes_downloaded,
            cached_at_ms=int(time.time() * 1000),
            version_id=version_id,
        )

    def _evict_if_needed(self) -> None:
        # H1 — Pinned entries are skipped; we walk LRU order from oldest
        # to newest, evicting the first unpinned candidate. If every
        # entry is pinned the loop exits without eviction (the cache
        # may exceed ``max_entries`` by the pinned count — that is the
        # explicit trade-off documented on ``pin``).
        while len(self._entries) > self.max_entries:
            candidate_key: ModelCacheKey | None = None
            for k in self._entries:  # OrderedDict iterates LRU order
                if k not in self._pinned:
                    candidate_key = k
                    break
            if candidate_key is None:
                # All resident entries are pinned. Stop — pinning
                # explicitly overrides ``max_entries``. This is bounded
                # by ``max_pinned`` so it cannot grow without limit.
                return
            evicted_entry = self._entries.pop(candidate_key)
            self._safe_unlink(evicted_entry.file_path)
            self._locks.pop(candidate_key, None)
            self._stats.evictions += 1
            logger.info(
                "model cache evicted",
                extra={
                    "workspace_id": candidate_key.workspace_id,
                    "model_id": candidate_key.model_id,
                    "version": candidate_key.version,
                },
            )

    @staticmethod
    def _safe_unlink(path: Path) -> None:
        try:
            if path.exists():
                path.unlink()
        except OSError as err:
            logger.warning(
                "failed to unlink cached model file",
                extra={"path": str(path), "err": str(err)},
            )


# ──────────────────────────────────────────────────────────────────
# Helpers
# ──────────────────────────────────────────────────────────────────


_SAFE_ID = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-"


def _local_filename(key: ModelCacheKey) -> str:
    """Filesystem-safe filename for a cache key. We collapse anything
    outside the allowlist to ``_`` defensively — UUIDs are already safe,
    but the cache shouldn't trust the caller."""

    def safe(s: str) -> str:
        return "".join(c if c in _SAFE_ID else "_" for c in s)

    return f"{safe(key.workspace_id)}__{safe(key.model_id)}__v{key.version}.joblib"


__all__ = [
    "ModelCache",
    "ModelCacheKey",
    "ModelCacheEntry",
    "CacheStats",
    "DeploymentCapacityExceeded",
    "ProbeMeta",
    "DownloadFn",
    "LoadFn",
    "_DownloadInfo",
]

