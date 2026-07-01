"""Fase 4 · G2 — /lakehouse/ingest admission control.

Covers the two mechanisms that bound concurrent massive ingests:
  - the process ingest semaphore (router `_ingest_admission`): acquires a slot,
    releases it on exit, and returns HTTP 503 when it can't acquire in time.
  - the dedicated ingest executor: run_lakehouse_ingest offloads its blocking work
    to the executor it's handed (not the shared default pool).

Pure async unit tests — no TestClient / real S3. Skipped where pyarrow isn't built
locally (CI has it).
"""

from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import pytest

try:
    import pyarrow as pa  # noqa: F401

    from app.lakehouse import ingest_service
    from app.lakehouse.writer import SyncResult
    from app.routers import lakehouse as lakehouse_router
    from fastapi import HTTPException

    _HAVE_PYARROW = True
except Exception:  # noqa: BLE001 — pyarrow not built locally
    _HAVE_PYARROW = False

pytestmark = pytest.mark.skipif(not _HAVE_PYARROW, reason="pyarrow not built locally")


def _request_with_semaphore(sem):
    return SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(ingest_semaphore=sem)))


# ── admission semaphore ────────────────────────────────────────────


async def test_admission_acquires_and_releases_slot():
    sem = asyncio.Semaphore(1)
    async with lakehouse_router._ingest_admission(_request_with_semaphore(sem)):
        assert sem.locked()  # the only slot is taken inside the block
    assert not sem.locked()  # released on exit


async def test_admission_returns_503_when_saturated(monkeypatch):
    sem = asyncio.Semaphore(1)
    await sem.acquire()  # exhaust the only slot
    monkeypatch.setattr(
        lakehouse_router, "get_settings", lambda: SimpleNamespace(ingest_acquire_timeout_s=0.01)
    )
    with pytest.raises(HTTPException) as exc:
        async with lakehouse_router._ingest_admission(_request_with_semaphore(sem)):
            pytest.fail("must not enter the block when no slot is free")
    assert exc.value.status_code == 503
    assert "ingest_admission_timeout" in str(exc.value.detail)


async def test_admission_releases_slot_even_on_error(monkeypatch):
    sem = asyncio.Semaphore(1)
    with pytest.raises(RuntimeError):
        async with lakehouse_router._ingest_admission(_request_with_semaphore(sem)):
            raise RuntimeError("boom")
    assert not sem.locked()  # slot returned despite the error


async def test_admission_is_noop_without_semaphore():
    req = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace()))  # no ingest_semaphore
    async with lakehouse_router._ingest_admission(req):
        pass  # must not raise


# ── dedicated executor ─────────────────────────────────────────────


async def _aiter(rows):
    for r in rows:
        yield r


async def test_ingest_offloads_to_provided_executor(monkeypatch):
    monkeypatch.setattr(ingest_service, "build_catalog", lambda *a, **k: object())
    monkeypatch.setattr(ingest_service, "catalog_config_from_env", lambda: {})
    monkeypatch.setattr(ingest_service, "open_or_create_native_table", lambda *a: (object(), 0))
    monkeypatch.setattr(
        ingest_service, "write_parquet_chunk", lambda t, arrow: ("s3://x/1.parquet", arrow.nbytes)
    )
    monkeypatch.setattr(
        ingest_service,
        "commit_add_files",
        lambda *a: SyncResult(
            dataset_id="d-1",
            identifier="datasets.ds_d1",
            rows=2,
            snapshot_id=1,
            location="s3://x",
            size_bytes=0,
        ),
    )

    submits = {"n": 0}

    class SpyExecutor(ThreadPoolExecutor):
        def submit(self, fn, /, *args, **kwargs):
            submits["n"] += 1
            return super().submit(fn, *args, **kwargs)

    fields = [{"name": "id", "type": "long", "nullable": True}]
    rows = [{"id": 1}, {"id": 2}]
    with SpyExecutor(max_workers=2) as ex:
        result = await ingest_service.run_lakehouse_ingest(
            "datasets", "d-1", fields, _aiter(rows), "replace", executor=ex
        )

    # Blocking work (catalog open, chunk flush, commit) ran on the passed executor.
    assert submits["n"] > 0
    assert result.rows == 2


# ── per-dataset serialization (G3) ─────────────────────────────────


async def test_dataset_lock_serializes_same_dataset():
    order: list[str] = []

    async def worker(tag: str, hold: float):
        async with lakehouse_router._dataset_ingest_lock("d-1"):
            order.append(f"{tag}-start")
            await asyncio.sleep(hold)
            order.append(f"{tag}-end")

    await asyncio.gather(worker("a", 0.02), worker("b", 0.0))

    # Whichever wins the lock runs fully before the other starts — no interleaving.
    assert order[0].endswith("-start") and order[1].endswith("-end")
    assert order[0].split("-")[0] == order[1].split("-")[0]


async def test_dataset_lock_allows_distinct_datasets_concurrently():
    started: list[str] = []
    both_in = asyncio.Event()

    async def worker(ds: str):
        async with lakehouse_router._dataset_ingest_lock(ds):
            started.append(ds)
            if len(started) == 2:
                both_in.set()
            # Only proceeds once BOTH datasets are inside their locks at once —
            # which can't happen if distinct datasets serialized.
            await asyncio.wait_for(both_in.wait(), timeout=1.0)

    await asyncio.gather(worker("d-1"), worker("d-2"))
    assert set(started) == {"d-1", "d-2"}
