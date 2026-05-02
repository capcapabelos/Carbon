"""In-memory active-jobs registry + concurrency semaphore.

Two responsibilities, one class:

  1. **Idempotency**: prevent two concurrent ``/materialize`` calls for
     the same ``snapshot_id`` from doing the same work twice. The DB
     also enforces this (``status='pending' → 'materializing'`` is
     atomic), but rejecting at HTTP level returns a clean 409 instead
     of letting the caller stream a useless event.

  2. **Concurrency cap**: bound the number of in-flight materialize
     (and later, train) jobs. Backed by ``asyncio.Semaphore``. If at
     cap, new requests block in the slot acquire — they don't fail.

Lifetime: one ``JobRegistry`` per process, instantiated in
:func:`app.main.lifespan` from ``MAX_CONCURRENT_JOBS`` and stored on
``app.state.jobs``.
"""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import AsyncIterator
from uuid import UUID

from pydantic import BaseModel, ConfigDict


class JobAlreadyActive(Exception):
    """Raised by :meth:`JobRegistry.add` when another job for the same
    snapshot_id is already registered. The HTTP layer maps this to 409."""

    def __init__(self, snapshot_id: UUID) -> None:
        self.snapshot_id = snapshot_id
        super().__init__(f"job already active for snapshot {snapshot_id}")


class ActiveJob(BaseModel):
    """Public-facing snapshot of an active job. Returned by ``GET /jobs``."""

    model_config = ConfigDict(frozen=True)

    snapshot_id: UUID
    kind: str
    started_at: datetime


class JobRegistry:
    def __init__(self, max_concurrent: int) -> None:
        if max_concurrent < 1:
            raise ValueError(f"max_concurrent must be >= 1, got {max_concurrent}")
        self._max_concurrent = max_concurrent
        self._jobs: dict[UUID, ActiveJob] = {}
        self._semaphore = asyncio.Semaphore(max_concurrent)
        self._lock = asyncio.Lock()

    @property
    def max_concurrent(self) -> int:
        return self._max_concurrent

    def active_count(self) -> int:
        # Reading dict size in single-threaded asyncio is safe.
        return len(self._jobs)

    def list(self) -> list[ActiveJob]:
        """Snapshot of currently active jobs. Order is insertion order."""
        return list(self._jobs.values())

    def has(self, snapshot_id: UUID) -> bool:
        return snapshot_id in self._jobs

    async def add(self, snapshot_id: UUID, kind: str) -> ActiveJob:
        """Atomically register a new active job. Raises
        :class:`JobAlreadyActive` if the snapshot is already in flight.

        Does NOT acquire the concurrency semaphore — call :meth:`slot`
        afterwards to actually start work. Two-phase design keeps the
        409 fast (no semaphore wait) and the slot acquire deterministic.
        """
        async with self._lock:
            if snapshot_id in self._jobs:
                raise JobAlreadyActive(snapshot_id)
            job = ActiveJob(
                snapshot_id=snapshot_id,
                kind=kind,
                started_at=datetime.now(tz=timezone.utc),
            )
            self._jobs[snapshot_id] = job
            return job

    async def remove(self, snapshot_id: UUID) -> None:
        """Idempotent. Safe to call from a finally even if add() raised."""
        async with self._lock:
            self._jobs.pop(snapshot_id, None)

    @asynccontextmanager
    async def slot(self) -> AsyncIterator[None]:
        """Acquire a concurrency slot for the duration of the block.
        Blocks until one is free. Always releases on exit."""
        await self._semaphore.acquire()
        try:
            yield
        finally:
            self._semaphore.release()
