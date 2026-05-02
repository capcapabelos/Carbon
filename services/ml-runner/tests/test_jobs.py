"""Tests for JobRegistry."""

from __future__ import annotations

import asyncio
from uuid import uuid4

import pytest

from app.jobs import JobAlreadyActive, JobRegistry


def test_max_concurrent_below_one_rejected() -> None:
    with pytest.raises(ValueError):
        JobRegistry(max_concurrent=0)


async def test_add_returns_active_job_and_records_it() -> None:
    reg = JobRegistry(max_concurrent=4)
    sid = uuid4()

    job = await reg.add(sid, "materialize")

    assert job.snapshot_id == sid
    assert job.kind == "materialize"
    assert reg.active_count() == 1
    assert reg.has(sid) is True
    assert reg.list() == [job]


async def test_add_duplicate_raises_job_already_active() -> None:
    reg = JobRegistry(max_concurrent=4)
    sid = uuid4()

    await reg.add(sid, "materialize")
    with pytest.raises(JobAlreadyActive):
        await reg.add(sid, "materialize")

    # Registry must be unchanged after the rejection.
    assert reg.active_count() == 1


async def test_remove_is_idempotent() -> None:
    reg = JobRegistry(max_concurrent=4)
    sid = uuid4()

    await reg.add(sid, "materialize")
    await reg.remove(sid)
    assert reg.active_count() == 0

    # Second remove is a no-op.
    await reg.remove(sid)
    assert reg.active_count() == 0


async def test_remove_unknown_id_does_not_raise() -> None:
    reg = JobRegistry(max_concurrent=2)
    await reg.remove(uuid4())  # never added — must not raise


async def test_slot_allows_max_concurrent_then_blocks() -> None:
    reg = JobRegistry(max_concurrent=2)
    started: list[int] = []
    holders = 2
    release_event = asyncio.Event()

    async def hold(i: int) -> None:
        async with reg.slot():
            started.append(i)
            await release_event.wait()

    tasks = [asyncio.create_task(hold(i)) for i in range(holders)]
    # Let the two slot-acquirers settle.
    await asyncio.sleep(0.05)
    assert sorted(started) == [0, 1]

    # A third slot must not start until one of the first two releases.
    third_started = asyncio.Event()

    async def third() -> None:
        async with reg.slot():
            third_started.set()

    third_task = asyncio.create_task(third())
    await asyncio.sleep(0.05)
    assert not third_started.is_set()

    # Free the holders, third should proceed.
    release_event.set()
    await asyncio.gather(*tasks, third_task)
    assert third_started.is_set()


async def test_add_does_not_take_a_slot() -> None:
    """add() registers idempotency only. It must NOT consume a
    concurrency slot — slot() does that explicitly."""
    reg = JobRegistry(max_concurrent=1)
    sid = uuid4()

    await reg.add(sid, "materialize")
    # If add() had taken the slot, the next slot() would block. It must not.
    async with asyncio.timeout(0.1):
        async with reg.slot():
            pass
