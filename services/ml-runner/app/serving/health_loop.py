"""H3 — Background health probe loop for pinned deployments.

The deploy probe (Foundry-parity Fase 2) gives us a one-shot pass/fail
the moment a model is deployed. After that, ``deployment_state`` is a
snapshot of "what was true seconds after deploy" — it doesn't move
unless someone explicitly re-probes or a /predict triggers a load
failure. Real-world degradation (corrupt cache, dependency drift, OOM
post-reload) goes unnoticed until the next real request.

This loop closes that gap by re-running ``adapter.predict`` on a
synthesised row against every **pinned** cache entry on a fixed
interval. Results are stored in an in-memory map (``HealthState``)
queryable via the observability endpoint (H4) and surfaced in the
LiveDeploymentPanel.

Design choices
--------------
* **In-memory only.** No DB writes from the runner — the existing
  ``ml_record_deployment_health`` RPC is Node-side; this loop produces
  signal, not state. Node reads the in-memory map via /serving/observability
  and combines it with the DB-persisted ``last_health_*`` columns for
  the UI. The trade-off: a runner restart resets in-memory health, but
  the warmup sweep re-pins immediately and the loop refreshes within
  one tick (default 5 min). DB last_health stays as the durable record
  of the most recent confirmed-by-deploy state.
* **No cross-runner coordination.** Each replica probes its own pinned
  set independently. With multi-replica (H5) this gives a per-replica
  view, which is what operators actually want to debug a degraded one.
* **Best-effort.** A failed probe is recorded, logged, emitted as a
  metric, but does NOT trigger any state change. Recovery is the
  caller's job (manual re-deploy, restart, etc.).
* **Bounded concurrency.** Probes run sequentially per tick — the
  pinned set is small (<= max_pinned, default 8) and we'd rather not
  spike CPU during the probe window. Adjust to gather() with a
  semaphore later if pinned counts grow.
* **Skip metadata-less pins.** User-adapter pins don't carry ProbeMeta
  yet; they're silently skipped. H1.4 will fix.
"""

from __future__ import annotations

import asyncio
import logging
import threading
import time
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable

import pandas as pd

from .model_cache import ModelCache, ModelCacheKey, ProbeMeta

logger = logging.getLogger(__name__)


# ──────────────────────────────────────────────────────────────────
# Synth-row builder (kept in sync with routers/deploy.py:_synth_row)
# ──────────────────────────────────────────────────────────────────


_TYPE_DEFAULTS: dict[str, Any] = {
    "boolean":  False,
    "integer":  0,
    "long":     0,
    "float":    0.0,
    "double":   0.0,
    "string":   "",
    "binary":   b"",
    "datetime": "2000-01-01T00:00:00Z",
    "category": "",
}


def _synth_row(signature_inputs: list[dict[str, Any]]) -> pd.DataFrame:
    """One-row DataFrame matching the signature. Same defaults as
    routers/deploy.py:_synth_row so the health probe mirrors the
    deploy probe exactly."""
    row: dict[str, Any] = {}
    for field in signature_inputs:
        type_name = str(field.get("type", "")).lower()
        row[str(field["name"])] = _TYPE_DEFAULTS.get(type_name)
    return pd.DataFrame([row])


# ──────────────────────────────────────────────────────────────────
# Health record + in-memory state
# ──────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class HealthRecord:
    """One probe outcome for one cache key. Replaces the previous record
    on each tick so the latest reading is what gets surfaced — older
    history is not retained on the runner (Node can scrape over time
    if it cares about drift)."""
    checked_at_ms: int
    status: str  # 'ok' | 'failed'
    latency_ms: int
    error: str | None


class HealthState:
    """Thread-safe in-memory map of latest probe results.

    Reads happen from the FastAPI request handler thread (sync), writes
    from the asyncio loop thread (the loop runs predict in a thread
    pool but stores results back on the loop). A simple Lock is enough;
    contention is microscopic (write per pin per N min, reads per HTTP
    observability call)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._records: dict[ModelCacheKey, HealthRecord] = {}

    def record(self, key: ModelCacheKey, record: HealthRecord) -> None:
        with self._lock:
            self._records[key] = record

    def get(self, key: ModelCacheKey) -> HealthRecord | None:
        with self._lock:
            return self._records.get(key)

    def forget(self, key: ModelCacheKey) -> None:
        """Drop the record for *key*. Called on unpin so the
        observability endpoint doesn't surface stale data for an
        un-deployed model."""
        with self._lock:
            self._records.pop(key, None)

    def snapshot(self) -> dict[ModelCacheKey, HealthRecord]:
        with self._lock:
            return dict(self._records)


# ──────────────────────────────────────────────────────────────────
# Adapter resolver hook
# ──────────────────────────────────────────────────────────────────


# The adapter dispatch is injected to keep this module test-able without
# importing the full training package. Production wires it to
# ``app.training.algorithms.get_algorithm``; tests inject a fake.
AdapterResolver = Callable[[str], Any]


# ──────────────────────────────────────────────────────────────────
# HealthLoop
# ──────────────────────────────────────────────────────────────────


class HealthLoop:
    """Long-running asyncio task that re-probes every pinned model on
    a fixed interval.

    Parameters
    ----------
    cache:
        The shared :class:`ModelCache`. Iterated via ``pinned_keys()``
        + ``get_probe_meta`` + ``get_entry`` so we never touch LRU
        order or hit-rate stats.
    state:
        The :class:`HealthState` that consumers (the observability
        endpoint) read from.
    adapter_resolver:
        Function ``(algorithm: str) -> adapter`` where adapter has a
        ``.predict(model, df) -> result`` shape — same contract as
        the built-in adapters in ``app.training.algorithms``.
    interval_seconds:
        Time between sweeps. Default 300 (5 min). Set lower for tests.
    """

    def __init__(
        self,
        *,
        cache: ModelCache,
        state: HealthState,
        adapter_resolver: AdapterResolver,
        interval_seconds: float = 300.0,
    ) -> None:
        if interval_seconds <= 0:
            raise ValueError(
                f"interval_seconds must be > 0, got {interval_seconds}",
            )
        self._cache = cache
        self._state = state
        self._adapter_resolver = adapter_resolver
        self._interval_seconds = interval_seconds
        self._task: asyncio.Task | None = None  # type: ignore[type-arg]
        self._stop = asyncio.Event()
        self._ticks = 0

    @property
    def interval_seconds(self) -> float:
        return self._interval_seconds

    @property
    def tick_count(self) -> int:
        return self._ticks

    def start(self) -> None:
        """Spawn the loop task. Idempotent — re-calling on an active
        loop is a no-op."""
        if self._task is not None and not self._task.done():
            return
        self._stop.clear()
        self._task = asyncio.create_task(self._run(), name="health-loop")
        logger.info(
            "health loop started",
            extra={"interval_seconds": self._interval_seconds},
        )

    async def stop(self, *, timeout: float = 5.0) -> None:
        """Signal the loop to exit and wait up to ``timeout`` seconds
        for clean shutdown. After the timeout we cancel the task."""
        self._stop.set()
        if self._task is None:
            return
        try:
            await asyncio.wait_for(self._task, timeout=timeout)
        except asyncio.TimeoutError:
            self._task.cancel()
            logger.warning("health loop cancel after stop timeout")
        finally:
            self._task = None

    async def _run(self) -> None:
        """Loop body. Runs one sweep then sleeps; cancellation is via
        ``self._stop`` (set by :meth:`stop`)."""
        while not self._stop.is_set():
            try:
                await self.run_once()
            except Exception:  # noqa: BLE001 — never let a sweep failure kill the loop
                logger.exception("health loop sweep raised — continuing")
            try:
                await asyncio.wait_for(
                    self._stop.wait(),
                    timeout=self._interval_seconds,
                )
            except asyncio.TimeoutError:
                # Normal path: interval elapsed without a stop signal.
                continue

    async def run_once(self) -> int:
        """Run a single sweep over all pinned keys. Returns the count of
        keys probed. Exposed so tests can drive ticks deterministically."""
        self._ticks += 1
        probed = 0
        for key in self._cache.pinned_keys():
            meta = self._cache.get_probe_meta(key)
            if meta is None:
                # User-adapter pin or other meta-less pin — skip rather
                # than synthesise something we can't validate.
                continue
            entry = self._cache.get_entry(key)
            if entry is None:
                # Pinned key without a loaded entry (race during warmup
                # or an in-flight reload). Defer to the next tick.
                continue
            await self._probe_one(key=key, meta=meta, model=entry.model)
            probed += 1
        return probed

    async def _probe_one(
        self,
        *,
        key: ModelCacheKey,
        meta: ProbeMeta,
        model: Any,
    ) -> None:
        start = time.monotonic()
        checked_at_ms = int(time.time() * 1000)
        try:
            adapter = self._adapter_resolver(meta.algorithm)
            df = _synth_row(meta.signature_inputs)
            # adapter.predict is sync (sklearn/xgboost). Wrap in a
            # thread so the loop doesn't block.
            await asyncio.to_thread(adapter.predict, model, df)
        except Exception as err:  # noqa: BLE001 — adapter is 3rd-party
            latency_ms = round((time.monotonic() - start) * 1000)
            self._state.record(
                key,
                HealthRecord(
                    checked_at_ms=checked_at_ms,
                    status="failed",
                    latency_ms=latency_ms,
                    error=str(err)[:500],
                ),
            )
            logger.warning(
                "health probe failed",
                extra={
                    "workspace_id": key.workspace_id,
                    "model_id": key.model_id,
                    "version": key.version,
                    "err": str(err)[:200],
                },
            )
            return

        latency_ms = round((time.monotonic() - start) * 1000)
        self._state.record(
            key,
            HealthRecord(
                checked_at_ms=checked_at_ms,
                status="ok",
                latency_ms=latency_ms,
                error=None,
            ),
        )


__all__ = [
    "HealthLoop",
    "HealthRecord",
    "HealthState",
    "AdapterResolver",
]
