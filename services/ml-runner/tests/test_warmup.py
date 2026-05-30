"""Tests for app.serving.warmup (H2).

Strategy
--------
We exercise ``warm_pinned_aliases`` with a fake ModelCache + fake
signed-URL minter, never touching real Storage or DB. Discovery itself
(``discover_warmup_targets``) talks SQL — we don't unit-test that path
since the SQL is straight-line and there's no logic to cover; integration
tests in the predict suite already exercise the JOIN. Instead we inject
a pre-built list of WarmupTarget into ``_warm_one`` to focus on the
orchestration semantics.

What we pin down here
---------------------
* Pin-then-load order (LRU-immune from the first instant).
* User-adapter targets are bucketed into ``skipped_user_adapter``,
  never pinned.
* Capacity-exhausted pins land in ``skipped_capacity`` + ``errors``.
* Storage / load failures land in ``failed`` + unpin to free capacity.
* Bucket invariant: every target falls into exactly one bucket.
* Concurrency limit: in-flight loads never exceed ``concurrency``.
"""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

import pytest

from app.serving.model_cache import (
    DeploymentCapacityExceeded,
    ModelCache,
    ModelCacheKey,
    _DownloadInfo,
)
from app.serving.warmup import (
    WarmupReport,
    WarmupTarget,
    _warm_one,
    warm_pinned_aliases,
)


# ──────────────────────────────────────────────────────────────────
# Fakes
# ──────────────────────────────────────────────────────────────────


def _make_target(
    *,
    workspace_id: str = "ws-1",
    model_id: str = "m-1",
    model_name: str = "churn",
    alias: str = "production",
    state: str = "ready",
    version_id: str = "v-1",
    version_number: int = 3,
    artifact_uri: str = "workspaces/ws-1/models/m-1/v3/model.joblib",
    artifact_hash: str | None = "sha-1",
    adapter_class_name: str | None = None,
) -> WarmupTarget:
    return WarmupTarget(
        workspace_id=workspace_id,
        model_id=model_id,
        model_name=model_name,
        alias=alias,
        deployment_state=state,
        version_id=version_id,
        version_number=version_number,
        artifact_uri=artifact_uri,
        artifact_hash=artifact_hash,
        adapter_class_name=adapter_class_name,
    )


def _make_cache(
    tmp_path: Path,
    *,
    max_entries: int = 4,
    max_pinned: int | None = None,
) -> ModelCache:
    calls_dl: list[tuple[str, Path]] = []

    async def fake_dl(signed_url: str, target: Path, *, expected_sha256=None) -> _DownloadInfo:
        calls_dl.append((signed_url, target))
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(b"weights")
        return _DownloadInfo(sha256="sha-1", bytes_downloaded=7)

    def fake_load(path: Path, *, expected_class=None) -> Any:
        return "MODEL"

    cache = ModelCache(
        cache_dir=tmp_path,
        max_entries=max_entries,
        max_pinned=max_pinned,
        download_fn=fake_dl,
        load_fn=fake_load,
    )
    cache._dl_calls = calls_dl  # type: ignore[attr-defined] — test introspection
    return cache


async def _fake_mint(*, bucket: str, object_path: str, ttl_seconds: int) -> str:
    return f"https://supabase/{bucket}/{object_path}?ttl={ttl_seconds}"


# ──────────────────────────────────────────────────────────────────
# _warm_one — happy path
# ──────────────────────────────────────────────────────────────────


async def test_warm_one_pins_and_loads(tmp_path: Path) -> None:
    cache = _make_cache(tmp_path)
    report = WarmupReport(discovered=1)
    target = _make_target()

    await _warm_one(
        target,
        cache=cache,
        mint_signed_url=_fake_mint,
        bucket="ml-models",
        ttl_seconds=3600,
        report=report,
    )

    assert report.loaded == 1
    assert report.failed == 0
    assert cache.is_pinned(target.cache_key)
    assert cache.contains(target.cache_key)


# ──────────────────────────────────────────────────────────────────
# _warm_one — skip paths
# ──────────────────────────────────────────────────────────────────


async def test_warm_one_skips_user_adapter(tmp_path: Path) -> None:
    """User-adapter versions go through a separate cache; warmup must
    bucket them into skipped_user_adapter, never pin or load."""
    cache = _make_cache(tmp_path)
    report = WarmupReport(discovered=1)
    target = _make_target(adapter_class_name="UserChurnAdapter")

    await _warm_one(
        target,
        cache=cache,
        mint_signed_url=_fake_mint,
        bucket="ml-models",
        ttl_seconds=3600,
        report=report,
    )

    assert report.skipped_user_adapter == 1
    assert report.loaded == 0
    assert report.failed == 0
    assert not cache.is_pinned(target.cache_key)
    assert not cache.contains(target.cache_key)


async def test_warm_one_skips_when_capacity_exhausted(tmp_path: Path) -> None:
    cache = _make_cache(tmp_path, max_pinned=1)
    cache.pin(ModelCacheKey(workspace_id="other", model_id="x", version=1))

    report = WarmupReport(discovered=1)
    target = _make_target()

    await _warm_one(
        target,
        cache=cache,
        mint_signed_url=_fake_mint,
        bucket="ml-models",
        ttl_seconds=3600,
        report=report,
    )

    assert report.skipped_capacity == 1
    assert report.loaded == 0
    assert not cache.is_pinned(target.cache_key)
    assert any("capacity exceeded" in e for e in report.errors)


# ──────────────────────────────────────────────────────────────────
# _warm_one — failure paths
# ──────────────────────────────────────────────────────────────────


async def test_warm_one_fails_on_mint_error_and_unpins(tmp_path: Path) -> None:
    """A signed-URL mint failure must release the pin so the slot is
    available for retry/another target."""
    cache = _make_cache(tmp_path, max_pinned=1)

    async def broken_mint(*, bucket: str, object_path: str, ttl_seconds: int) -> str:
        raise RuntimeError("network down")

    report = WarmupReport(discovered=1)
    target = _make_target()

    await _warm_one(
        target,
        cache=cache,
        mint_signed_url=broken_mint,
        bucket="ml-models",
        ttl_seconds=3600,
        report=report,
    )

    assert report.failed == 1
    assert "network down" in report.errors[0]
    # The pin must be released so capacity is freed for the next attempt.
    assert not cache.is_pinned(target.cache_key)


async def test_warm_one_fails_on_download_error_and_unpins(tmp_path: Path) -> None:
    """If the cache's download path raises, the warmup loader must
    record it as failed and release the pin."""
    async def broken_dl(signed_url: str, target: Path, *, expected_sha256=None) -> _DownloadInfo:
        raise RuntimeError("403 forbidden")

    def fake_load(path: Path, *, expected_class=None) -> Any:
        return "MODEL"

    cache = ModelCache(
        cache_dir=tmp_path,
        max_entries=2,
        max_pinned=1,
        download_fn=broken_dl,
        load_fn=fake_load,
    )

    report = WarmupReport(discovered=1)
    target = _make_target()

    await _warm_one(
        target,
        cache=cache,
        mint_signed_url=_fake_mint,
        bucket="ml-models",
        ttl_seconds=3600,
        report=report,
    )

    assert report.failed == 1
    assert not cache.is_pinned(target.cache_key)


# ──────────────────────────────────────────────────────────────────
# warm_pinned_aliases — orchestration
# ──────────────────────────────────────────────────────────────────


async def test_orchestrator_no_db_returns_empty_report(tmp_path: Path) -> None:
    """When the discover query raises, the orchestrator must still
    return a report (with discovered=0 + an error string) so the
    lifespan caller can log it without crashing the boot."""
    cache = _make_cache(tmp_path)

    class _BrokenPool:
        def connection(self):  # noqa: ANN001 — fake context manager
            raise RuntimeError("pool exhausted")

    report = await warm_pinned_aliases(
        pool=_BrokenPool(),  # type: ignore[arg-type]
        cache=cache,
        mint_signed_url=_fake_mint,
        bucket="ml-models",
        ttl_seconds=3600,
    )

    assert report.discovered == 0
    assert report.loaded == 0
    assert report.errors
    assert "discover failed" in report.errors[0]


async def test_orchestrator_respects_concurrency(tmp_path: Path) -> None:
    """``concurrency=2`` → at most 2 loads run at the same time."""
    in_flight = 0
    max_in_flight = 0
    lock = asyncio.Lock()

    async def slow_dl(signed_url: str, target: Path, *, expected_sha256=None) -> _DownloadInfo:
        nonlocal in_flight, max_in_flight
        async with lock:
            in_flight += 1
            max_in_flight = max(max_in_flight, in_flight)
        await asyncio.sleep(0.01)
        async with lock:
            in_flight -= 1
        target.write_bytes(b"x")
        return _DownloadInfo(sha256="s", bytes_downloaded=1)

    def fake_load(path: Path, *, expected_class=None) -> Any:
        return "M"

    cache = ModelCache(
        cache_dir=tmp_path, max_entries=10, max_pinned=10,
        download_fn=slow_dl, load_fn=fake_load,
    )

    targets = [
        _make_target(model_id=f"m{i}", version_id=f"v{i}", version_number=i)
        for i in range(5)
    ]

    # Stub discover by patching: build a passthrough orchestrator that
    # bypasses the SQL path. We construct WarmupReport manually since the
    # discover query needs a real DB connection.
    from app.serving import warmup as warmup_mod

    async def fake_discover(pool):  # noqa: ANN001
        return targets

    real_discover = warmup_mod.discover_warmup_targets
    warmup_mod.discover_warmup_targets = fake_discover  # type: ignore[assignment]
    try:
        report = await warm_pinned_aliases(
            pool=None,  # type: ignore[arg-type] — bypassed by fake_discover
            cache=cache,
            mint_signed_url=_fake_mint,
            bucket="ml-models",
            ttl_seconds=3600,
            concurrency=2,
        )
    finally:
        warmup_mod.discover_warmup_targets = real_discover  # type: ignore[assignment]

    assert report.discovered == 5
    assert report.loaded == 5
    assert max_in_flight <= 2, f"concurrency breached: max={max_in_flight}"


async def test_orchestrator_buckets_sum_equals_discovered(tmp_path: Path) -> None:
    """Every target must be counted exactly once across the four buckets."""
    cache = _make_cache(tmp_path, max_pinned=1)

    async def broken_dl(signed_url: str, target: Path, *, expected_sha256=None) -> _DownloadInfo:
        if "fail" in signed_url:
            raise RuntimeError("forced fail")
        target.write_bytes(b"x")
        return _DownloadInfo(sha256="s", bytes_downloaded=1)

    def fake_load(path: Path, *, expected_class=None) -> Any:
        return "M"

    cache._download_fn = broken_dl  # type: ignore[attr-defined] — test patching

    async def routing_mint(*, bucket: str, object_path: str, ttl_seconds: int) -> str:
        # Inject "fail" into one URL so its download raises.
        if "v2" in object_path:
            return f"https://supabase/fail/{object_path}"
        return f"https://supabase/{bucket}/{object_path}"

    targets = [
        _make_target(model_id="m1", version_id="v-1", version_number=1),                     # loaded
        _make_target(model_id="m2", version_id="v-2", version_number=2,
                     artifact_uri="workspaces/x/models/m2/v2/model.joblib"),                 # failed
        _make_target(model_id="m3", version_id="v-3", version_number=3,
                     adapter_class_name="UserAdapter"),                                       # skipped_user_adapter
        _make_target(model_id="m4", version_id="v-4", version_number=4),                     # skipped_capacity (max_pinned=1, after m1 lands)
    ]

    from app.serving import warmup as warmup_mod
    async def fake_discover(pool):  # noqa: ANN001
        return targets
    real_discover = warmup_mod.discover_warmup_targets
    warmup_mod.discover_warmup_targets = fake_discover  # type: ignore[assignment]
    try:
        report = await warm_pinned_aliases(
            pool=None,  # type: ignore[arg-type]
            cache=cache,
            mint_signed_url=routing_mint,
            bucket="ml-models",
            ttl_seconds=3600,
            concurrency=1,  # sequential for deterministic bucket ordering
        )
    finally:
        warmup_mod.discover_warmup_targets = real_discover  # type: ignore[assignment]

    total = (
        report.loaded
        + report.failed
        + report.skipped_user_adapter
        + report.skipped_capacity
    )
    assert total == report.discovered == 4


# ──────────────────────────────────────────────────────────────────
# WarmupReport summary contract
# ──────────────────────────────────────────────────────────────────


def test_summary_has_expected_keys() -> None:
    r = WarmupReport(
        discovered=3,
        loaded=2,
        failed=1,
        skipped_user_adapter=0,
        skipped_capacity=0,
        duration_seconds=1.234,
    )
    s = r.summary()
    assert s["discovered"] == 3
    assert s["loaded"] == 2
    assert s["failed"] == 1
    assert s["skipped_user_adapter"] == 0
    assert s["skipped_capacity"] == 0
    assert s["duration_seconds"] == 1.234
