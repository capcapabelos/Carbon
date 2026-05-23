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
    ) -> None:
        if max_entries < 1:
            raise ValueError(f"max_entries must be >= 1, got {max_entries}")
        self._cache_dir = cache_dir
        self._cache_dir.mkdir(parents=True, exist_ok=True)
        self.max_entries = max_entries
        self._download_fn = download_fn
        self._load_fn = load_fn

        self._entries: OrderedDict[ModelCacheKey, ModelCacheEntry] = OrderedDict()
        self._locks: dict[ModelCacheKey, asyncio.Lock] = {}
        self._lock_creation_lock = asyncio.Lock()
        # Separate coarse lock used only for bulk eviction scans so that
        # the hot per-key path (get_or_load) never contends on it.
        self._eviction_lock = asyncio.Lock()
        self._stats = CacheStats()

    # ── Public API ────────────────────────────────────────────

    async def get_or_load(
        self,
        key: ModelCacheKey,
        *,
        signed_url: str,
        expected_sha256: Optional[str] = None,
        expected_class: Optional[type] = None,
        adopt_fn: Any = None,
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
                adopt_fn=adopt_fn,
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
        adopt_fn: Any = None,
        version_id: str = "",
    ) -> ModelCacheEntry:
        target_path = self._cache_dir / _local_filename(key)

        download_info = await self._download_fn(
            signed_url, target_path, expected_sha256=expected_sha256,
        )

        try:
            from app.serving.metrics import artifact_load_duration
            _load_start = time.monotonic()
            # `load_fn` accepts adopt_fn (load_model from persist.py).
            # Older load_fn signatures (e.g. test fakes) ignore unknown
            # kwargs only if they accept **kwargs; we try with adopt_fn
            # first and fall back when the call raises TypeError on the
            # extra kwarg.
            try:
                model = self._load_fn(
                    target_path,
                    expected_class=expected_class,
                    adopt_fn=adopt_fn,
                )
            except TypeError:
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
        while len(self._entries) > self.max_entries:
            evicted_key, evicted_entry = self._entries.popitem(last=False)
            self._safe_unlink(evicted_entry.file_path)
            self._locks.pop(evicted_key, None)
            self._stats.evictions += 1
            logger.info(
                "model cache evicted",
                extra={
                    "workspace_id": evicted_key.workspace_id,
                    "model_id": evicted_key.model_id,
                    "version": evicted_key.version,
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
    "DownloadFn",
    "LoadFn",
    "_DownloadInfo",
]

