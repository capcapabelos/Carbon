"""Fase 4 · G1 — shared-catalog serialization.

The cached SqlCatalog wraps one SQLAlchemy session that pyiceberg 0.8/0.9 does not make
thread-safe, and concurrent /lakehouse/ingest requests drive it from many executor
threads. writer._serialized must guarantee that no two threads execute a guarded
metadata function at the same time. Pure threading test — no pyiceberg. Skipped where
pyarrow (writer's hard dep) isn't built locally.
"""

from __future__ import annotations

import threading
import time

import pytest

try:
    import pyarrow  # noqa: F401 — writer imports it at module load

    from app.lakehouse import writer

    _HAVE = True
except Exception:  # noqa: BLE001
    _HAVE = False

pytestmark = pytest.mark.skipif(not _HAVE, reason="pyarrow not built locally")


def test_serialized_decorator_admits_one_thread_at_a_time():
    obs_lock = threading.Lock()  # guards only the observation counters
    state = {"inside": 0, "max_inside": 0}

    @writer._serialized
    def guarded():
        with obs_lock:
            state["inside"] += 1
            state["max_inside"] = max(state["max_inside"], state["inside"])
        time.sleep(0.005)  # widen the window a real race would exploit
        with obs_lock:
            state["inside"] -= 1

    threads = [threading.Thread(target=guarded) for _ in range(12)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    # The lock serialized every call — never two threads inside the guarded fn at once.
    assert state["max_inside"] == 1
    assert state["inside"] == 0


def test_catalog_lock_is_reentrant():
    # RLock: a guarded function may call another without self-deadlock.
    with writer.catalog_lock:
        with writer.catalog_lock:
            assert True
