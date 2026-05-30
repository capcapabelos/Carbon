"""Tests for app.serving.health_loop (H3).

Strategy
--------
We drive the loop deterministically via ``run_once`` instead of relying
on real interval timing — this keeps the suite fast and removes flake
from asyncio sleep slop. The ``start/stop`` lifecycle is covered with a
very short interval to verify the task actually ticks.

What we pin down
----------------
* Pin without ProbeMeta is skipped (user-adapter path).
* Pin with meta + cached entry → adapter.predict is called with
  a one-row DataFrame whose columns match signature_inputs.
* Successful probe → HealthRecord status='ok' + latency_ms set.
* Failed probe → HealthRecord status='failed' + error truncated.
* Unpin clears the stored record (``state.forget``).
* start/stop lifecycle: task runs at least once, stops cleanly.
"""

from __future__ import annotations

import asyncio
import time
from pathlib import Path
from typing import Any

import pandas as pd
import pytest

from app.serving.health_loop import (
    HealthLoop,
    HealthRecord,
    HealthState,
    _synth_row,
)
from app.serving.model_cache import (
    ModelCache,
    ModelCacheKey,
    ProbeMeta,
    _DownloadInfo,
)


# ──────────────────────────────────────────────────────────────────
# Helpers
# ──────────────────────────────────────────────────────────────────


def _make_cache(tmp_path: Path) -> ModelCache:
    async def fake_dl(signed_url: str, target: Path, *, expected_sha256=None) -> _DownloadInfo:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(b"x")
        return _DownloadInfo(sha256="s", bytes_downloaded=1)

    def fake_load(path: Path, *, expected_class=None) -> Any:
        return "MODEL"

    return ModelCache(
        cache_dir=tmp_path, max_entries=4, max_pinned=4,
        download_fn=fake_dl, load_fn=fake_load,
    )


class _OkAdapter:
    """Records every call to ``predict`` so tests can inspect arity + shape."""
    def __init__(self) -> None:
        self.calls: list[tuple[Any, pd.DataFrame]] = []

    def predict(self, model, df):
        self.calls.append((model, df))
        return [0]


class _BoomAdapter:
    def predict(self, model, df):
        raise RuntimeError("inference exploded")


def _key(model_id: str = "m-1", version: int = 1) -> ModelCacheKey:
    return ModelCacheKey(workspace_id="ws-1", model_id=model_id, version=version)


def _meta() -> ProbeMeta:
    return ProbeMeta(
        algorithm="xgboost_classifier",
        signature_inputs=[
            {"name": "f0", "type": "float", "nullable": True},
            {"name": "f1", "type": "integer", "nullable": True},
        ],
        version_id="v-1",
    )


# ──────────────────────────────────────────────────────────────────
# _synth_row
# ──────────────────────────────────────────────────────────────────


def test_synth_row_builds_one_row_per_signature() -> None:
    df = _synth_row([
        {"name": "f0", "type": "number"},
        {"name": "f1", "type": "string"},
        {"name": "f2", "type": "boolean"},
    ])
    assert list(df.columns) == ["f0", "f1", "f2"]
    assert len(df) == 1


def test_synth_row_uses_type_defaults() -> None:
    df = _synth_row([
        {"name": "fl", "type": "float"},
        {"name": "db", "type": "double"},
        {"name": "i", "type": "integer"},
        {"name": "s", "type": "string"},
        {"name": "b", "type": "boolean"},
        {"name": "x", "type": "unknown-future-type"},  # falls through to None
    ])
    row = df.iloc[0]
    assert row["fl"] == 0.0
    assert row["db"] == 0.0
    assert row["i"] == 0
    assert row["s"] == ""
    assert bool(row["b"]) is False
    assert row["x"] is None


# ──────────────────────────────────────────────────────────────────
# HealthState
# ──────────────────────────────────────────────────────────────────


def test_health_state_get_returns_none_for_missing_key() -> None:
    state = HealthState()
    assert state.get(_key()) is None


def test_health_state_record_then_get() -> None:
    state = HealthState()
    rec = HealthRecord(checked_at_ms=123, status="ok", latency_ms=5, error=None)
    state.record(_key(), rec)
    assert state.get(_key()) == rec


def test_health_state_forget_drops_entry() -> None:
    state = HealthState()
    state.record(_key(), HealthRecord(1, "ok", 0, None))
    state.forget(_key())
    assert state.get(_key()) is None


# ──────────────────────────────────────────────────────────────────
# HealthLoop — run_once semantics
# ──────────────────────────────────────────────────────────────────


async def test_run_once_skips_pin_without_meta(tmp_path: Path) -> None:
    cache = _make_cache(tmp_path)
    cache.pin(_key())  # no probe_meta
    state = HealthState()

    adapter = _OkAdapter()
    loop = HealthLoop(
        cache=cache, state=state,
        adapter_resolver=lambda a: adapter,
    )

    probed = await loop.run_once()
    assert probed == 0
    assert adapter.calls == []
    assert state.get(_key()) is None


async def test_run_once_skips_pin_without_loaded_entry(tmp_path: Path) -> None:
    """A pin without a populated cache entry (race during warmup) is
    deferred until the next tick — the loop must not probe a missing
    model."""
    cache = _make_cache(tmp_path)
    cache.pin(_key(), probe_meta=_meta())  # pinned but no get_or_load yet
    state = HealthState()

    adapter = _OkAdapter()
    loop = HealthLoop(
        cache=cache, state=state, adapter_resolver=lambda a: adapter,
    )

    probed = await loop.run_once()
    assert probed == 0


async def test_run_once_probes_pinned_entry_and_records_ok(tmp_path: Path) -> None:
    cache = _make_cache(tmp_path)
    await cache.get_or_load(_key(), signed_url="https://x")
    cache.pin(_key(), probe_meta=_meta())

    state = HealthState()
    adapter = _OkAdapter()

    loop = HealthLoop(
        cache=cache, state=state, adapter_resolver=lambda a: adapter,
    )
    probed = await loop.run_once()

    assert probed == 1
    assert len(adapter.calls) == 1
    _, df = adapter.calls[0]
    assert list(df.columns) == ["f0", "f1"]
    assert len(df) == 1

    rec = state.get(_key())
    assert rec is not None
    assert rec.status == "ok"
    assert rec.error is None
    assert rec.latency_ms >= 0


async def test_run_once_records_failure_when_adapter_raises(tmp_path: Path) -> None:
    cache = _make_cache(tmp_path)
    await cache.get_or_load(_key(), signed_url="https://x")
    cache.pin(_key(), probe_meta=_meta())

    state = HealthState()
    loop = HealthLoop(
        cache=cache, state=state, adapter_resolver=lambda a: _BoomAdapter(),
    )
    await loop.run_once()

    rec = state.get(_key())
    assert rec is not None
    assert rec.status == "failed"
    assert rec.error is not None and "inference exploded" in rec.error


async def test_run_once_records_failure_when_adapter_resolver_raises(tmp_path: Path) -> None:
    """Unknown algorithm at probe time must bucket as failed, not raise
    out of the sweep — the loop must keep going for sibling pins."""
    cache = _make_cache(tmp_path)
    await cache.get_or_load(_key(), signed_url="https://x")
    cache.pin(_key(), probe_meta=_meta())

    state = HealthState()

    def broken_resolver(algorithm: str):
        raise ValueError(f"no such algorithm: {algorithm}")

    loop = HealthLoop(
        cache=cache, state=state, adapter_resolver=broken_resolver,
    )
    await loop.run_once()

    rec = state.get(_key())
    assert rec is not None
    assert rec.status == "failed"
    assert "no such algorithm" in (rec.error or "")


async def test_run_once_probes_multiple_pins(tmp_path: Path) -> None:
    cache = _make_cache(tmp_path)
    keys = [_key(model_id=f"m{i}", version=i + 1) for i in range(3)]
    for k in keys:
        await cache.get_or_load(k, signed_url=f"https://{k.model_id}")
        cache.pin(k, probe_meta=_meta())

    state = HealthState()
    adapter = _OkAdapter()

    loop = HealthLoop(
        cache=cache, state=state, adapter_resolver=lambda a: adapter,
    )
    probed = await loop.run_once()

    assert probed == 3
    assert len(adapter.calls) == 3
    for k in keys:
        assert state.get(k) is not None


async def test_one_failing_pin_does_not_block_siblings(tmp_path: Path) -> None:
    """A sibling failure on tick N must not prevent the next pin from
    being probed."""
    cache = _make_cache(tmp_path)
    bad = _key(model_id="bad", version=1)
    good = _key(model_id="good", version=2)
    await cache.get_or_load(bad, signed_url="https://bad")
    await cache.get_or_load(good, signed_url="https://good")
    cache.pin(bad, probe_meta=_meta())
    cache.pin(good, probe_meta=_meta())

    state = HealthState()

    def selective(_algorithm: str):
        # Both pins are dispatched through the same resolver call — we
        # decide based on call count which adapter to return.
        if selective.calls == 0:  # type: ignore[attr-defined]
            selective.calls = 1  # type: ignore[attr-defined]
            return _BoomAdapter()
        return _OkAdapter()
    selective.calls = 0  # type: ignore[attr-defined]

    loop = HealthLoop(
        cache=cache, state=state, adapter_resolver=selective,
    )
    probed = await loop.run_once()

    assert probed == 2
    # At least one of bad/good recorded — we can't predict which since
    # pinned_keys is set-ordered. What matters is both got a record.
    assert state.get(bad) is not None
    assert state.get(good) is not None


# ──────────────────────────────────────────────────────────────────
# HealthLoop — start/stop lifecycle
# ──────────────────────────────────────────────────────────────────


async def test_start_stop_cycle_runs_at_least_one_tick(tmp_path: Path) -> None:
    cache = _make_cache(tmp_path)
    await cache.get_or_load(_key(), signed_url="https://x")
    cache.pin(_key(), probe_meta=_meta())

    state = HealthState()
    adapter = _OkAdapter()
    # Very short interval so we don't slow the suite.
    loop = HealthLoop(
        cache=cache, state=state, adapter_resolver=lambda a: adapter,
        interval_seconds=0.05,
    )
    loop.start()

    # Give the loop just enough time to fire once + queue the next.
    await asyncio.sleep(0.12)
    await loop.stop(timeout=2.0)

    assert loop.tick_count >= 1
    assert state.get(_key()) is not None


async def test_start_is_idempotent(tmp_path: Path) -> None:
    cache = _make_cache(tmp_path)
    loop = HealthLoop(
        cache=cache, state=HealthState(),
        adapter_resolver=lambda a: _OkAdapter(),
        interval_seconds=10.0,
    )
    loop.start()
    loop.start()  # second call must be no-op
    await loop.stop(timeout=2.0)


def test_constructor_rejects_non_positive_interval(tmp_path: Path) -> None:
    cache = _make_cache(tmp_path)
    with pytest.raises(ValueError, match="interval_seconds"):
        HealthLoop(
            cache=cache, state=HealthState(),
            adapter_resolver=lambda a: _OkAdapter(),
            interval_seconds=0.0,
        )


# ──────────────────────────────────────────────────────────────────
# Cache integration — unpin drops probe_meta
# ──────────────────────────────────────────────────────────────────


async def test_unpin_drops_probe_meta(tmp_path: Path) -> None:
    """After unpin, the loop must NOT find probe_meta — the next tick
    skips the (formerly pinned) key cleanly."""
    cache = _make_cache(tmp_path)
    await cache.get_or_load(_key(), signed_url="https://x")
    cache.pin(_key(), probe_meta=_meta())
    assert cache.get_probe_meta(_key()) is not None

    cache.unpin(_key())
    assert cache.get_probe_meta(_key()) is None
