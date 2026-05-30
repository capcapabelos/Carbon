"""Tests for app.serving.model_cache (PR6.3).

The cache is exercised with injected ``download_fn`` / ``load_fn``
fakes — no real Storage, no real joblib. The fakes count calls so we
can pin down dedup behaviour, eviction, and LRU recency without race
conditions.
"""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

import pytest

from app.serving.model_cache import (
    CacheStats,
    DeploymentCapacityExceeded,
    ModelCache,
    ModelCacheEntry,
    ModelCacheKey,
    _DownloadInfo,
)


# ──────────────────────────────────────────────────────────────────
# Helpers
# ──────────────────────────────────────────────────────────────────


def _key(model_id: str = "m1", version: int = 1) -> ModelCacheKey:
    return ModelCacheKey(workspace_id="ws-1", model_id=model_id, version=version)


def _make_fake_download(payload: bytes = b"weights"):
    """Returns (download_fn, calls) — calls collects (signed_url, path)."""
    calls: list[tuple[str, Path]] = []

    async def fake(signed_url: str, target_path: Path, *, expected_sha256=None) -> _DownloadInfo:
        calls.append((signed_url, target_path))
        target_path.parent.mkdir(parents=True, exist_ok=True)
        target_path.write_bytes(payload)
        return _DownloadInfo(sha256="sha-fake", bytes_downloaded=len(payload))

    return fake, calls


def _make_fake_load(model_value: Any = "MODEL"):
    """Returns (load_fn, calls). Each call returns ``model_value``."""
    calls: list[tuple[Path, type | None]] = []

    def fake(path: Path, *, expected_class=None) -> Any:
        calls.append((path, expected_class))
        return model_value

    return fake, calls


def _make_cache(
    tmp_path: Path,
    *,
    max_entries: int = 2,
    max_pinned: int | None = None,
    download_payload: bytes = b"weights",
    load_value: Any = "MODEL",
):
    download_fn, dl_calls = _make_fake_download(download_payload)
    load_fn, ld_calls = _make_fake_load(load_value)
    cache = ModelCache(
        cache_dir=tmp_path,
        max_entries=max_entries,
        max_pinned=max_pinned,
        download_fn=download_fn,
        load_fn=load_fn,
    )
    return cache, dl_calls, ld_calls


# ──────────────────────────────────────────────────────────────────
# Constructor validation
# ──────────────────────────────────────────────────────────────────


def test_constructor_creates_cache_dir(tmp_path: Path) -> None:
    target = tmp_path / "nested" / "cache"
    fn_dl, _ = _make_fake_download()
    fn_ld, _ = _make_fake_load()
    ModelCache(cache_dir=target, max_entries=2, download_fn=fn_dl, load_fn=fn_ld)
    assert target.exists()


def test_constructor_rejects_max_entries_below_one(tmp_path: Path) -> None:
    fn_dl, _ = _make_fake_download()
    fn_ld, _ = _make_fake_load()
    with pytest.raises(ValueError, match="max_entries"):
        ModelCache(cache_dir=tmp_path, max_entries=0, download_fn=fn_dl, load_fn=fn_ld)


# ──────────────────────────────────────────────────────────────────
# Cache hit / miss
# ──────────────────────────────────────────────────────────────────


async def test_first_get_or_load_downloads_and_loads(tmp_path: Path) -> None:
    cache, dl, ld = _make_cache(tmp_path)
    key = _key()

    entry = await cache.get_or_load(key, signed_url="https://x")

    assert isinstance(entry, ModelCacheEntry)
    assert entry.model == "MODEL"
    assert entry.file_path.exists()
    assert entry.sha256 == "sha-fake"
    assert entry.size_bytes == len(b"weights")
    assert len(dl) == 1
    assert len(ld) == 1
    stats = cache.stats()
    assert stats.misses == 1
    assert stats.hits == 0


async def test_second_get_or_load_serves_from_cache(tmp_path: Path) -> None:
    cache, dl, ld = _make_cache(tmp_path)
    key = _key()

    first = await cache.get_or_load(key, signed_url="https://x")
    second = await cache.get_or_load(key, signed_url="https://different")

    assert first is second  # same entry object
    assert len(dl) == 1, "download must not be called on hit"
    assert len(ld) == 1, "load must not be called on hit"
    stats = cache.stats()
    assert stats.hits == 1
    assert stats.misses == 1


async def test_get_or_load_passes_expected_class_to_load_fn(tmp_path: Path) -> None:
    cache, _, ld = _make_cache(tmp_path)
    key = _key()

    class MyClass:
        pass

    await cache.get_or_load(key, signed_url="https://x", expected_class=MyClass)
    _, expected_class = ld[0]
    assert expected_class is MyClass


async def test_get_or_load_passes_expected_sha_to_download_fn(tmp_path: Path) -> None:
    captured: list[str | None] = []

    async def fn_dl(signed_url: str, target: Path, *, expected_sha256=None) -> _DownloadInfo:
        captured.append(expected_sha256)
        target.write_bytes(b"x")
        return _DownloadInfo(sha256="abc", bytes_downloaded=1)

    fn_ld, _ = _make_fake_load()
    cache = ModelCache(
        cache_dir=tmp_path, max_entries=2, download_fn=fn_dl, load_fn=fn_ld,
    )

    await cache.get_or_load(_key(), signed_url="https://x", expected_sha256="deadbeef")
    assert captured == ["deadbeef"]


# ──────────────────────────────────────────────────────────────────
# Eviction
# ──────────────────────────────────────────────────────────────────


async def test_eviction_drops_oldest_when_over_max(tmp_path: Path) -> None:
    cache, dl, _ = _make_cache(tmp_path, max_entries=2)

    k1, k2, k3 = _key("m1"), _key("m2"), _key("m3")

    e1 = await cache.get_or_load(k1, signed_url="https://1")
    e2 = await cache.get_or_load(k2, signed_url="https://2")
    e3 = await cache.get_or_load(k3, signed_url="https://3")

    assert cache.size() == 2
    assert not cache.contains(k1), "k1 should have been evicted (oldest)"
    assert cache.contains(k2)
    assert cache.contains(k3)

    # k1's local file should be unlinked too
    assert not e1.file_path.exists()
    assert e2.file_path.exists()
    assert e3.file_path.exists()

    stats = cache.stats()
    assert stats.evictions == 1


async def test_lru_recency_promotes_on_hit(tmp_path: Path) -> None:
    """Access pattern: insert k1, k2 → hit k1 → insert k3.
    k2 should be evicted (oldest after k1 promoted), not k1."""
    cache, _, _ = _make_cache(tmp_path, max_entries=2)
    k1, k2, k3 = _key("m1"), _key("m2"), _key("m3")

    await cache.get_or_load(k1, signed_url="https://1")
    await cache.get_or_load(k2, signed_url="https://2")
    await cache.get_or_load(k1, signed_url="https://1")  # hit, promotes k1
    await cache.get_or_load(k3, signed_url="https://3")  # forces eviction

    assert cache.contains(k1)
    assert not cache.contains(k2), "k2 should be evicted, not k1"
    assert cache.contains(k3)


async def test_eviction_drops_per_key_lock(tmp_path: Path) -> None:
    """Lock map must shrink alongside the LRU map to avoid unbounded growth."""
    cache, _, _ = _make_cache(tmp_path, max_entries=1)
    k1, k2 = _key("m1"), _key("m2")

    await cache.get_or_load(k1, signed_url="https://1")
    await cache.get_or_load(k2, signed_url="https://2")

    # k1 evicted → its lock must be gone too
    assert k1 not in cache._locks
    assert k2 in cache._locks


# ──────────────────────────────────────────────────────────────────
# Concurrency: per-key dedup
# ──────────────────────────────────────────────────────────────────


async def test_concurrent_misses_for_same_key_dedupe_to_single_download(
    tmp_path: Path,
) -> None:
    """N concurrent get_or_load on the same uncached key → 1 download,
    1 load, all N callers receive the same entry."""

    download_calls: list[str] = []
    download_started = asyncio.Event()
    release_download = asyncio.Event()

    async def slow_download(
        signed_url: str, target: Path, *, expected_sha256=None,
    ) -> _DownloadInfo:
        download_calls.append(signed_url)
        download_started.set()
        # Hold the first download until the test releases it; this
        # ensures all N callers race into the per-key lock.
        await release_download.wait()
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(b"weights")
        return _DownloadInfo(sha256="sha-fake", bytes_downloaded=7)

    fn_ld, ld_calls = _make_fake_load("M")
    cache = ModelCache(
        cache_dir=tmp_path, max_entries=2,
        download_fn=slow_download, load_fn=fn_ld,
    )

    key = _key()

    # Fire N concurrent get_or_load calls.
    n = 5
    tasks = [
        asyncio.create_task(cache.get_or_load(key, signed_url=f"https://{i}"))
        for i in range(n)
    ]

    # Wait until the first download is in flight, then release it.
    await download_started.wait()
    release_download.set()

    results = await asyncio.gather(*tasks)

    assert len(download_calls) == 1, "exactly one download must run"
    assert len(ld_calls) == 1, "exactly one load must run"
    assert all(r is results[0] for r in results), "all callers receive the same entry"

    stats = cache.stats()
    assert stats.misses == 1
    assert stats.hits == n - 1


async def test_concurrent_misses_for_different_keys_run_in_parallel(
    tmp_path: Path,
) -> None:
    """Different keys do NOT share a lock — both downloads should be
    in flight at the same time."""

    in_flight = 0
    max_in_flight = 0
    lock = asyncio.Lock()
    barrier = asyncio.Event()

    async def slow_download(
        signed_url: str, target: Path, *, expected_sha256=None,
    ) -> _DownloadInfo:
        nonlocal in_flight, max_in_flight
        async with lock:
            in_flight += 1
            max_in_flight = max(max_in_flight, in_flight)
        await asyncio.sleep(0.01)  # let the other coroutine catch up
        async with lock:
            in_flight -= 1
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(b"x")
        return _DownloadInfo(sha256="s", bytes_downloaded=1)

    fn_ld, _ = _make_fake_load("M")
    cache = ModelCache(
        cache_dir=tmp_path, max_entries=4,
        download_fn=slow_download, load_fn=fn_ld,
    )

    await asyncio.gather(
        cache.get_or_load(_key("m1"), signed_url="https://1"),
        cache.get_or_load(_key("m2"), signed_url="https://2"),
    )

    assert max_in_flight == 2, "downloads for distinct keys must run in parallel"


# ──────────────────────────────────────────────────────────────────
# Error recovery
# ──────────────────────────────────────────────────────────────────


async def test_download_failure_does_not_poison_cache(tmp_path: Path) -> None:
    """A failed download must not leave a half-baked entry behind;
    the next call retries from scratch."""

    attempts = [0]

    async def flaky_download(
        signed_url: str, target: Path, *, expected_sha256=None,
    ) -> _DownloadInfo:
        attempts[0] += 1
        if attempts[0] == 1:
            raise RuntimeError("network glitch")
        target.write_bytes(b"x")
        return _DownloadInfo(sha256="s", bytes_downloaded=1)

    fn_ld, _ = _make_fake_load("M")
    cache = ModelCache(
        cache_dir=tmp_path, max_entries=2,
        download_fn=flaky_download, load_fn=fn_ld,
    )

    with pytest.raises(RuntimeError, match="network glitch"):
        await cache.get_or_load(_key(), signed_url="https://1")
    assert cache.size() == 0

    # Second attempt succeeds and populates.
    entry = await cache.get_or_load(_key(), signed_url="https://1")
    assert entry.model == "M"
    assert cache.size() == 1


async def test_load_failure_unlinks_local_file_and_does_not_cache(
    tmp_path: Path,
) -> None:
    """If joblib.load fails after a successful download, the local
    file is removed so retries get a clean slate."""

    fn_dl, _ = _make_fake_download()

    def bad_load(path: Path, *, expected_class=None) -> Any:
        raise RuntimeError("corrupt joblib")

    cache = ModelCache(
        cache_dir=tmp_path, max_entries=2,
        download_fn=fn_dl, load_fn=bad_load,
    )

    with pytest.raises(RuntimeError, match="corrupt joblib"):
        await cache.get_or_load(_key(), signed_url="https://1")

    assert cache.size() == 0
    # No leftover .joblib in the cache dir
    assert not any(tmp_path.glob("*.joblib"))


# ──────────────────────────────────────────────────────────────────
# Stats + misc
# ──────────────────────────────────────────────────────────────────


async def test_stats_returns_a_snapshot_copy(tmp_path: Path) -> None:
    cache, _, _ = _make_cache(tmp_path)
    await cache.get_or_load(_key(), signed_url="https://x")
    snapshot = cache.stats()
    snapshot.hits = 999  # shouldn't affect the cache
    assert cache.stats().hits == 0


def test_cache_stats_hit_rate_handles_zero_total() -> None:
    s = CacheStats()
    assert s.hit_rate() == 0.0


async def test_clear_removes_entries_and_files(tmp_path: Path) -> None:
    cache, _, _ = _make_cache(tmp_path)
    e = await cache.get_or_load(_key(), signed_url="https://x")
    assert e.file_path.exists()
    cache.clear()
    assert cache.size() == 0
    assert not e.file_path.exists()


def test_local_filename_is_filesystem_safe() -> None:
    from app.serving.model_cache import _local_filename
    name = _local_filename(ModelCacheKey(
        workspace_id="ws/with/slashes",
        model_id="m@bad",
        version=3,
    ))
    assert "/" not in name
    assert "@" not in name
    assert name.endswith(".joblib")
    assert "v3" in name


# ──────────────────────────────────────────────────────────────────
# H1 — Pin / unpin (deploy-state-driven LRU immunity)
# ──────────────────────────────────────────────────────────────────


async def test_pin_marks_entry_as_pinned(tmp_path: Path) -> None:
    cache, _, _ = _make_cache(tmp_path, max_entries=3)
    k = _key("m1")
    await cache.get_or_load(k, signed_url="https://1")

    cache.pin(k)

    assert cache.is_pinned(k) is True
    assert k in cache.pinned_keys()


async def test_pin_before_load_is_allowed(tmp_path: Path) -> None:
    """The deploy probe can race the warmup loader; pinning a key that
    hasn't been loaded yet must succeed so the first get_or_load that
    lands inherits LRU immunity."""
    cache, _, _ = _make_cache(tmp_path, max_entries=3)
    k = _key("m1")

    cache.pin(k)

    assert cache.is_pinned(k) is True
    # The entry doesn't exist yet — pin is just bookkeeping.
    assert not cache.contains(k)


def test_pin_is_idempotent(tmp_path: Path) -> None:
    cache, _, _ = _make_cache(tmp_path, max_entries=3, max_pinned=1)
    k = _key("m1")
    cache.pin(k)
    cache.pin(k)  # second call must not raise
    assert len(cache.pinned_keys()) == 1


def test_unpin_drops_flag(tmp_path: Path) -> None:
    cache, _, _ = _make_cache(tmp_path, max_entries=3)
    k = _key("m1")
    cache.pin(k)
    cache.unpin(k)
    assert cache.is_pinned(k) is False


def test_unpin_unknown_key_is_noop(tmp_path: Path) -> None:
    cache, _, _ = _make_cache(tmp_path, max_entries=3)
    cache.unpin(_key("m1"))  # never pinned — must not raise


def test_pin_raises_when_exceeds_max_pinned(tmp_path: Path) -> None:
    """``max_pinned=1`` → first pin ok, second pin raises so the operator
    must raise the cap or unpin an old deployment."""
    cache, _, _ = _make_cache(tmp_path, max_entries=5, max_pinned=1)

    cache.pin(_key("m1"))
    with pytest.raises(DeploymentCapacityExceeded) as ei:
        cache.pin(_key("m2"))
    assert ei.value.pinned == 1
    assert ei.value.max_pinned == 1


def test_pin_after_unpin_frees_capacity(tmp_path: Path) -> None:
    cache, _, _ = _make_cache(tmp_path, max_entries=5, max_pinned=1)
    cache.pin(_key("m1"))
    cache.unpin(_key("m1"))
    cache.pin(_key("m2"))  # must succeed now
    assert cache.is_pinned(_key("m2"))


# ──────────────────────────────────────────────────────────────────
# H1 — Eviction skips pinned entries
# ──────────────────────────────────────────────────────────────────


async def test_pinned_entry_survives_lru_pressure(tmp_path: Path) -> None:
    """Pinning a deployed model must keep it resident under heavy LRU
    pressure — the core acceptance criterion for H1."""
    cache, _, _ = _make_cache(tmp_path, max_entries=2)

    k_deploy = _key("deployed-m")
    k1, k2, k3 = _key("m1"), _key("m2"), _key("m3")

    # Load + pin the deployment.
    await cache.get_or_load(k_deploy, signed_url="https://deploy")
    cache.pin(k_deploy)

    # Now push 3 fresh keys through the cache; without pinning,
    # k_deploy would have been evicted by k3.
    await cache.get_or_load(k1, signed_url="https://1")
    await cache.get_or_load(k2, signed_url="https://2")
    await cache.get_or_load(k3, signed_url="https://3")

    assert cache.contains(k_deploy), "pinned entry was evicted"
    # Cache size may exceed max_entries by the pinned count — that's
    # the explicit trade-off documented on pin().
    assert cache.size() <= cache.max_entries + 1


async def test_unpinned_entry_becomes_evictable_again(tmp_path: Path) -> None:
    cache, _, _ = _make_cache(tmp_path, max_entries=2)

    k_deploy = _key("deployed-m")
    await cache.get_or_load(k_deploy, signed_url="https://deploy")
    cache.pin(k_deploy)

    # Unpin → normal LRU rules resume.
    cache.unpin(k_deploy)

    await cache.get_or_load(_key("m1"), signed_url="https://1")
    await cache.get_or_load(_key("m2"), signed_url="https://2")
    # k_deploy was the oldest entry; should now be evicted.
    assert not cache.contains(k_deploy)


async def test_eviction_skips_all_pinned_entries(tmp_path: Path) -> None:
    """With every entry pinned, eviction must not pop anyone — the
    cache grows past max_entries (bounded by max_pinned).

    Pin **before** load so the eviction sweep that runs as part of the
    insert sees the new entry as pinned — this mirrors the warmup
    path, which always pins first then triggers ``get_or_load``."""
    cache, _, _ = _make_cache(tmp_path, max_entries=2, max_pinned=4)

    keys = [_key(f"m{i}") for i in range(4)]
    for k in keys:
        cache.pin(k)
        await cache.get_or_load(k, signed_url=f"https://{k.model_id}")

    # All 4 still resident; nothing was evicted because everything was pinned.
    assert cache.size() == 4
    for k in keys:
        assert cache.contains(k)
    assert cache.stats().evictions == 0


# ──────────────────────────────────────────────────────────────────
# H1 — Helper to expose max_pinned in _make_cache
# ──────────────────────────────────────────────────────────────────


def test_constructor_rejects_negative_max_pinned(tmp_path: Path) -> None:
    fn_dl, _ = _make_fake_download()
    fn_ld, _ = _make_fake_load()
    with pytest.raises(ValueError, match="max_pinned"):
        ModelCache(
            cache_dir=tmp_path, max_entries=2, max_pinned=-1,
            download_fn=fn_dl, load_fn=fn_ld,
        )


def test_max_pinned_defaults_to_max_entries(tmp_path: Path) -> None:
    fn_dl, _ = _make_fake_download()
    fn_ld, _ = _make_fake_load()
    cache = ModelCache(
        cache_dir=tmp_path, max_entries=7,
        download_fn=fn_dl, load_fn=fn_ld,
    )
    assert cache.max_pinned == 7


async def test_archived_version_unpins(tmp_path: Path) -> None:
    """When a version is archived, evict_by_version_id should drop the
    pin too — the alias that pinned it is no longer authoritative."""
    cache, _, _ = _make_cache(tmp_path, max_entries=3, max_pinned=1)
    k = _key("m1")
    entry = await cache.get_or_load(k, signed_url="https://1")

    # Manually attach a version_id so evict_by_version_id can target it.
    pinned_entry = ModelCacheEntry(
        model=entry.model,
        file_path=entry.file_path,
        sha256=entry.sha256,
        size_bytes=entry.size_bytes,
        cached_at_ms=entry.cached_at_ms,
        version_id="v-ghost",
    )
    cache._entries[k] = pinned_entry
    cache.pin(k)
    assert cache.is_pinned(k)

    evicted = await cache.evict_by_version_id("v-ghost")
    assert evicted == 1
    assert not cache.is_pinned(k)
    # Capacity must now be free for a new pin.
    cache.pin(_key("m2"))


def test_clear_drops_pins(tmp_path: Path) -> None:
    cache, _, _ = _make_cache(tmp_path, max_entries=3)
    cache.pin(_key("m1"))
    cache.pin(_key("m2"))
    cache.clear()
    assert cache.pinned_keys() == []
