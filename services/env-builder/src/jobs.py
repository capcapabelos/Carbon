"""Async in-memory job queue + worker pool.

Phase 2 ships with a single worker (max_concurrent_solves=1), but
the architecture supports raising it via env var. The queue lives
in process memory: if the service crashes, in-flight jobs are
lost — the Hub's `notebook_environments.build_status` stays at
'queued' and the user can retry by clicking Build again. This is
acceptable for Phase 2; Phase 7 adds a Redis-backed queue if
durability becomes a concern.

Per-workspace concurrency=1 (Phase 0 D5): if workspace W already
has a job processing, additional W jobs queue behind. We track
this via an `in_flight_workspaces` set; the worker re-queues a
job back to the tail if its workspace is busy.
"""

from __future__ import annotations

import asyncio
import hashlib
import time
import uuid
from collections import OrderedDict, deque
from dataclasses import dataclass, field
from typing import Literal, Optional

import structlog

from . import db, events, solver
from .config import get_config
from .models import JobStatus

log = structlog.get_logger(__name__)


JobMode = Literal["solve", "install_from_lock"]


@dataclass
class JobRecord:
    """In-memory mirror of a job's lifecycle. The DB row is the
    canonical source of truth; this is just for GET /jobs/{id}
    diagnostics + queue ordering."""
    job_id: str
    notebook_id: str
    workspace_id: str
    manifest_yaml: str
    triggered_by: Optional[str]
    # Phase 6 — solve vs install_from_lock (rollback/import path).
    mode: JobMode = "solve"
    lock_yaml: Optional[str] = None

    status: JobStatus = "queued"
    error: Optional[str] = None
    started_at: Optional[float] = None
    finished_at: Optional[float] = None

    # Internal: epoch when enqueued; used for FIFO ordering and
    # diagnostic timing.
    enqueued_at: float = field(default_factory=time.time)


def _sha256_hex(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


class JobManager:
    """Owns the queue, the workers, and the in-flight workspace set.

    Lifecycle:
      · `start()` spawns N worker tasks (per max_concurrent_solves).
      · `stop()` cancels them on shutdown.
      · `submit(job)` adds to queue, returns position.
      · `get(job_id)` reads in-memory record (best-effort).
    """

    def __init__(self) -> None:
        cfg = get_config()
        self._queue: deque[JobRecord] = deque()
        self._records: OrderedDict[str, JobRecord] = OrderedDict()
        self._in_flight_ws: set[str] = set()
        self._lock = asyncio.Lock()
        # Wakeup when a job arrives or a workspace frees up.
        self._wakeup = asyncio.Event()
        self._workers: list[asyncio.Task[None]] = []
        self._max_workers = cfg.max_concurrent_solves
        self._history_size = cfg.job_history_size
        self._stopping = False

        # Phase 7.1 — process-local counters for /metrics. The DB
        # events table is the durable source of truth; these are
        # since-process-start gauges scoped to this worker process,
        # which is what Prometheus scrapes expect.
        self._counter_ready: int = 0
        self._counter_failed: int = 0
        self._counter_submitted: int = 0
        self._counter_dedup_hits: int = 0

        # Phase 7.2 — idempotency dedup. Keyed by (notebook_id, mode,
        # manifest_hash). Value is (job_id, expires_at_epoch). A
        # second submit with the same key while the entry is live
        # short-circuits to the original job_id — defense-in-depth
        # against Hub retries / direct API misuse hitting /jobs
        # twice in rapid succession. We GC lazily on each submit
        # rather than running a sweeper task: dedup state is small
        # (one entry per recent submission, TTL=60s default) so the
        # GC overhead is negligible.
        self._dedup_cache: dict[tuple[str, str, str], tuple[str, float]] = {}
        self._dedup_ttl = cfg.dedup_ttl_seconds

    # ── lifecycle ─────────────────────────────────────────────
    async def start(self) -> None:
        for i in range(self._max_workers):
            self._workers.append(asyncio.create_task(self._worker_loop(i)))
        log.info("jobs.workers.started", count=self._max_workers)

    async def stop(self) -> None:
        self._stopping = True
        self._wakeup.set()
        for w in self._workers:
            w.cancel()
        for w in self._workers:
            try:
                await w
            except (asyncio.CancelledError, Exception):
                pass
        self._workers.clear()
        log.info("jobs.workers.stopped")

    # ── public ops ────────────────────────────────────────────
    async def submit(
        self,
        *,
        notebook_id: str,
        workspace_id: str,
        manifest_yaml: str,
        triggered_by: Optional[str],
        mode: JobMode = "solve",
        lock_yaml: Optional[str] = None,
    ) -> JobRecord:
        # Phase 7.2 — idempotency. A duplicate submit (same notebook,
        # same mode, same manifest) within the dedup TTL returns the
        # original job's record. The dedup key intentionally excludes
        # workspace_id (notebook_id is globally unique) and lock_yaml
        # (for install_from_lock the lock is a function of the
        # rollback target, which the user can't accidentally double-
        # submit through the UI — they'd have to rapid-click the same
        # version's Restore, which is harmless to dedup).
        manifest_hash = _sha256_hex(manifest_yaml)
        dedup_key = (notebook_id, mode, manifest_hash)
        now = time.time()
        async with self._lock:
            self._gc_dedup_cache(now)
            cached = self._dedup_cache.get(dedup_key)
            if cached is not None:
                cached_job_id, _ = cached
                cached_record = self._records.get(cached_job_id)
                # Only short-circuit if the cached job is STILL in
                # an active state. A finished (ready/failed) job
                # shouldn't suppress a fresh retry — the user's
                # second click is a deliberate "try again".
                if cached_record is not None and cached_record.status in (
                    "queued", "solving", "building",
                ):
                    self._counter_dedup_hits += 1
                    log.info(
                        "jobs.dedup.hit",
                        notebook_id=notebook_id,
                        existing_job_id=cached_record.job_id,
                        existing_status=cached_record.status,
                    )
                    return cached_record

        record = JobRecord(
            job_id=str(uuid.uuid4()),
            notebook_id=notebook_id,
            workspace_id=workspace_id,
            manifest_yaml=manifest_yaml,
            triggered_by=triggered_by,
            mode=mode,
            lock_yaml=lock_yaml,
        )
        async with self._lock:
            self._queue.append(record)
            self._records[record.job_id] = record
            self._evict_history()
            queue_depth = len(self._queue)
            self._counter_submitted += 1
            self._dedup_cache[dedup_key] = (record.job_id, now + self._dedup_ttl)
        self._wakeup.set()
        log.info(
            "jobs.submitted",
            job_id=record.job_id,
            notebook_id=notebook_id,
            queue_depth=queue_depth,
        )
        # Phase 7.1 — telemetry. queue_depth at submission time is
        # the most actionable signal for "is the build pipeline
        # backed up?". `mode` distinguishes solve vs rollback/import
        # so success-rate aggregates can be sliced by intent.
        await events.emit(
            notebook_id=notebook_id,
            workspace_id=workspace_id,
            job_id=record.job_id,
            phase="queued",
            extra={"queue_depth": queue_depth, "mode": mode},
        )
        return record

    def _gc_dedup_cache(self, now: float) -> None:
        """Drop dedup entries past their TTL. Called under self._lock
        from submit()."""
        if not self._dedup_cache:
            return
        expired = [k for k, (_, exp) in self._dedup_cache.items() if exp <= now]
        for k in expired:
            self._dedup_cache.pop(k, None)

    async def get(self, job_id: str) -> Optional[JobRecord]:
        async with self._lock:
            return self._records.get(job_id)

    async def queue_depth(self) -> int:
        async with self._lock:
            return len(self._queue)

    async def workers_busy(self) -> int:
        async with self._lock:
            return len(self._in_flight_ws)

    async def metrics_snapshot(self) -> dict[str, int]:
        """Return all counters/gauges as a flat dict for /metrics. The
        snapshot is consistent (single lock) — no risk of seeing a
        queue depth from one moment and a busy count from another."""
        async with self._lock:
            return {
                "queue_depth": len(self._queue),
                "workers_busy": len(self._in_flight_ws),
                "max_workers": self._max_workers,
                "submitted_total": self._counter_submitted,
                "ready_total": self._counter_ready,
                "failed_total": self._counter_failed,
                "dedup_hits_total": self._counter_dedup_hits,
            }

    # ── internals ─────────────────────────────────────────────
    def _evict_history(self) -> None:
        """Drop oldest records when the in-memory cap fills. Only
        evicts records that aren't currently queued."""
        while len(self._records) > self._history_size:
            oldest_id, oldest = next(iter(self._records.items()))
            if oldest in self._queue:
                # Still pending; can't evict. Bump the cap by one
                # for now — this branch is a corner case (cap set
                # smaller than queue depth).
                break
            self._records.pop(oldest_id)

    async def _next_job(self) -> Optional[JobRecord]:
        """Find a queued job whose workspace isn't already in flight.
        Skips conflicting jobs (kept in the queue) and re-checks on
        every wakeup."""
        async with self._lock:
            for _ in range(len(self._queue)):
                candidate = self._queue.popleft()
                if candidate.workspace_id in self._in_flight_ws:
                    # Defer: re-append to the tail. Phase 0 D5 says
                    # per-workspace concurrency=1, so this prevents
                    # one workspace from monopolizing all workers.
                    self._queue.append(candidate)
                    continue
                self._in_flight_ws.add(candidate.workspace_id)
                return candidate
        return None

    async def _release(self, record: JobRecord) -> None:
        async with self._lock:
            self._in_flight_ws.discard(record.workspace_id)
            self._wakeup.set()

    async def _worker_loop(self, worker_id: int) -> None:
        log.info("jobs.worker.start", worker_id=worker_id)
        while not self._stopping:
            try:
                job = await self._next_job()
                if job is None:
                    # Queue empty or every queued job blocked on
                    # workspace concurrency. Sleep on the wakeup
                    # event with a 5s safety re-check.
                    self._wakeup.clear()
                    try:
                        await asyncio.wait_for(self._wakeup.wait(), timeout=5.0)
                    except asyncio.TimeoutError:
                        pass
                    continue

                await self._process(job, worker_id)
            except asyncio.CancelledError:
                break
            except Exception:
                log.exception("jobs.worker.unhandled", worker_id=worker_id)

        log.info("jobs.worker.stop", worker_id=worker_id)

    async def _process(self, job: JobRecord, worker_id: int) -> None:
        log.info(
            "jobs.process.start",
            job_id=job.job_id,
            notebook_id=job.notebook_id,
            worker_id=worker_id,
        )
        job.status = "solving"
        job.started_at = time.time()

        # Status: queued → solving in the DB, mirroring the in-mem
        # state. Best-effort; the solve still proceeds even if the
        # PATCH fails (the DB will get the next state too).
        await db.mark_solving(job.notebook_id, job.workspace_id)
        await events.emit(
            notebook_id=job.notebook_id,
            workspace_id=job.workspace_id,
            job_id=job.job_id,
            phase="solving",
        )

        # Phase 3: callback fires after micromamba finishes the
        # heavy lift, before the atomic swap + meta writes. Flips
        # DB to 'building' so the UI honestly reflects the
        # finalization phase.
        async def _on_solve_done() -> None:
            job.status = "building"
            await db.mark_building(job.notebook_id, job.workspace_id)
            await events.emit(
                notebook_id=job.notebook_id,
                workspace_id=job.workspace_id,
                job_id=job.job_id,
                phase="building",
            )

        try:
            result = await solver.solve_and_install_manifest(
                workspace_id=job.workspace_id,
                notebook_id=job.notebook_id,
                manifest_yaml=job.manifest_yaml,
                triggered_by=job.triggered_by,
                mode=job.mode,
                lock_yaml=job.lock_yaml,
                on_solve_done=_on_solve_done,
            )
        except Exception as e:
            log.exception("jobs.process.exception", job_id=job.job_id)
            job.status = "failed"
            job.error = "runtime_error"
            job.finished_at = time.time()
            duration_ms = int(((job.finished_at or 0) - (job.started_at or 0)) * 1000)
            await db.mark_failed(
                job.notebook_id,
                job.workspace_id,
                error="runtime_error",
                build_log_tail=str(e)[:1024],
                duration_ms=duration_ms,
            )
            await events.emit(
                notebook_id=job.notebook_id,
                workspace_id=job.workspace_id,
                job_id=job.job_id,
                phase="failed",
                duration_ms=duration_ms,
                error_code="runtime_error",
            )
            async with self._lock:
                self._counter_failed += 1
            await self._release(job)
            return

        if isinstance(result, solver.SolveSuccess):
            job.status = "ready"
            job.finished_at = time.time()
            lock_hash = _sha256_hex(result.lock_yaml)
            ok = await db.mark_ready(
                job.notebook_id,
                job.workspace_id,
                manifest_yaml=job.manifest_yaml,
                lock_yaml=result.lock_yaml,
                manifest_hash=_sha256_hex(job.manifest_yaml),
                lock_hash=lock_hash,
                triggered_by=job.triggered_by,
                build_log_tail=result.log_tail,
                duration_ms=result.duration_ms,
                env_size_bytes=result.env_size_bytes,
            )
            if not ok:
                # DB write failed: the in-memory record stays
                # 'ready' but the user-visible state may not match.
                # Phase 7 adds a periodic reconciler.
                log.error("jobs.process.db_mark_ready_failed", job_id=job.job_id)
            await events.emit(
                notebook_id=job.notebook_id,
                workspace_id=job.workspace_id,
                job_id=job.job_id,
                phase="ready",
                duration_ms=result.duration_ms,
                # lock_hash on the terminal event lets aggregates
                # answer "how often does the same manifest produce
                # the same lock?" — a proxy for solver determinism.
                extra={"lock_hash": lock_hash[:16]},
            )
            async with self._lock:
                self._counter_ready += 1
        else:
            job.status = "failed"
            job.error = result.error
            job.finished_at = time.time()
            await db.mark_failed(
                job.notebook_id,
                job.workspace_id,
                error=result.error,
                build_log_tail=result.log_tail,
                duration_ms=result.duration_ms,
            )
            await events.emit(
                notebook_id=job.notebook_id,
                workspace_id=job.workspace_id,
                job_id=job.job_id,
                phase="failed",
                duration_ms=result.duration_ms,
                error_code=result.error,
            )
            async with self._lock:
                self._counter_failed += 1

        await self._release(job)
        log.info(
            "jobs.process.finish",
            job_id=job.job_id,
            notebook_id=job.notebook_id,
            status=job.status,
        )


# Module-level singleton — main.py wires lifespan around it.
_manager: Optional[JobManager] = None


def get_manager() -> JobManager:
    global _manager
    if _manager is None:
        _manager = JobManager()
    return _manager
