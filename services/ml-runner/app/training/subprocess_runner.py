"""Run fit + evaluate + feature_importance in a child process.

Why subprocess:
  - Real cancellation: ``asyncio.to_thread`` + a Python thread can't
    be killed; a subprocess can. A client disconnect now actually
    stops the work.
  - Hard memory cap: ``resource.setrlimit(RLIMIT_AS, ...)`` enforces
    a hard ceiling on virtual memory inside the child. malloc beyond
    the cap raises ``MemoryError`` → child exits → parent reports.
    Linux only; on Windows the cap is logged and ignored.
  - Failure isolation: a segfault in xgboost/lightgbm/catboost C
    extensions kills only the child, not the FastAPI worker.

Trade-offs:
  - Spawn overhead: ~1 second on Linux, ~3 seconds on Windows (spawn
    method). Negligible vs a 5-min training; visible on synthetic
    sub-second tests.
  - DataFrame pickle cost: dominant on >100MB datasets. Acceptable
    for the 10M-row hard cap we target — pickle round-trip ~10s.

The child runs ``fit + evaluate(val) + evaluate(test) + feature_importance``
in one shot and ships the results back through a single :class:`Pipe`
send. No streaming progress from inside fit (PR4.5.7 may add it via
a Queue if per-iteration callbacks become valuable).
"""

from __future__ import annotations

import asyncio
import logging
import multiprocessing
import sys
import time
import traceback
from dataclasses import dataclass
from multiprocessing.connection import Connection
from typing import Any

import pandas as pd

from ..schemas import TrainHyperparameters
from .errors import FitError

logger = logging.getLogger(__name__)


# Spawn (not fork) for cross-platform consistency + safer state isolation.
# fork inherits the entire parent process state including open FDs and
# the asyncio loop — fine on Linux but a footgun on macOS/Windows.
_MP_CTX = multiprocessing.get_context("spawn")


@dataclass(frozen=True)
class TrainSubprocessResult:
    """Materialized output of a training subprocess."""

    model: Any
    val_metrics: dict[str, float]
    test_metrics: dict[str, float]
    feature_importance: list[dict[str, Any]]
    duration_ms: int


# ──────────────────────────────────────────────────────────────────
# Child process worker
# ──────────────────────────────────────────────────────────────────


def _apply_memory_limit(memory_limit_bytes: int) -> bool:
    """Try to enforce ``RLIMIT_AS``. Returns True if applied, False on
    platforms without resource limit support (Windows)."""
    try:
        import resource
    except ImportError:
        return False
    try:
        resource.setrlimit(
            resource.RLIMIT_AS,
            (memory_limit_bytes, memory_limit_bytes),
        )
        return True
    except (ValueError, OSError):
        # ValueError when the cap is below current usage; OSError on
        # platforms that have the symbol but reject the call.
        return False


def _train_subprocess_worker(
    conn: Connection,
    algorithm: str,
    X_train: pd.DataFrame,
    y_train: pd.Series | None,
    X_val: pd.DataFrame,
    y_val: pd.Series | None,
    X_test: pd.DataFrame,
    y_test: pd.Series | None,
    hyperparameters_dict: dict[str, Any],
    memory_limit_bytes: int | None,
) -> None:
    """Top-level so it pickles under spawn. The connection is the
    parent's only lifeline; we always send something or close cleanly."""
    try:
        if memory_limit_bytes is not None:
            applied = _apply_memory_limit(memory_limit_bytes)
            if not applied:
                # Tag the run output so tests / logs surface the no-op.
                conn.send(("note", "memory_limit_unsupported_on_platform"))

        from .algorithms import get_algorithm

        algo = get_algorithm(algorithm)
        hp = TrainHyperparameters(**hyperparameters_dict)

        model = algo.fit(X_train, y_train, X_val, y_val, hp)
        val_metrics = algo.evaluate(model, X_val, y_val)
        test_metrics = algo.evaluate(model, X_test, y_test)
        importance = algo.feature_importance(model)

        conn.send(("ok", (model, val_metrics, test_metrics, importance)))
    except MemoryError:
        conn.send(("memory", "subprocess hit memory cap (RLIMIT_AS)"))
    except Exception as err:  # noqa: BLE001
        # Send class + message + traceback so the parent can re-raise
        # something informative without trying to pickle exotic objects.
        conn.send((
            "error",
            (
                err.__class__.__name__,
                str(err),
                traceback.format_exc(),
            ),
        ))
    finally:
        try:
            conn.close()
        except Exception:  # noqa: BLE001
            pass


# ──────────────────────────────────────────────────────────────────
# Parent-side orchestration
# ──────────────────────────────────────────────────────────────────


async def run_train_in_subprocess(
    algorithm: str,
    X_train: pd.DataFrame,
    y_train: pd.Series | None,
    X_val: pd.DataFrame,
    y_val: pd.Series | None,
    X_test: pd.DataFrame,
    y_test: pd.Series | None,
    hyperparameters: TrainHyperparameters,
    *,
    memory_limit_bytes: int | None = None,
    timeout_seconds: int | None = None,
    terminate_grace_seconds: float = 5.0,
    poll_interval_seconds: float = 0.1,
) -> TrainSubprocessResult:
    """Run fit + 2 evals + feature_importance in a child process.

    Cancellation flow (caller raises ``asyncio.CancelledError`` on the
    awaiter):
      1. We catch CancelledError in the finally block.
      2. ``process.terminate()`` (SIGTERM on Unix, TerminateProcess on Windows).
      3. After ``terminate_grace_seconds`` we ``process.kill()`` (SIGKILL on Unix).
      4. Re-raise CancelledError so the orchestrator sees a clean cancel.

    Memory cap (Linux only):
      The child sets ``RLIMIT_AS`` before importing the adapter. Any
      malloc beyond ``memory_limit_bytes`` raises MemoryError; we map
      that to :class:`FitError` with a clear message.
    """
    parent_conn, child_conn = _MP_CTX.Pipe(duplex=False)
    started = time.monotonic()

    process = _MP_CTX.Process(
        target=_train_subprocess_worker,
        args=(
            child_conn,
            algorithm,
            X_train, y_train,
            X_val, y_val,
            X_test, y_test,
            hyperparameters.model_dump(),
            memory_limit_bytes,
        ),
        daemon=False,
    )
    process.start()
    # Parent only reads; close its copy of the write end so the child's
    # send is the only path to the parent's recv.
    child_conn.close()

    try:
        result_status, payload = await _wait_for_result(
            parent_conn,
            process,
            timeout_seconds=timeout_seconds,
            poll_interval_seconds=poll_interval_seconds,
        )
    except asyncio.CancelledError:
        await _terminate_subprocess(process, terminate_grace_seconds)
        raise
    except Exception:
        await _terminate_subprocess(process, terminate_grace_seconds)
        raise
    finally:
        try:
            parent_conn.close()
        except Exception:  # noqa: BLE001
            pass

    # Drain the process even on success so we don't leak a zombie.
    process.join(timeout=2.0)
    if process.is_alive():
        process.kill()
        process.join(timeout=2.0)

    return _materialize_result(result_status, payload, process, started)


# ──────────────────────────────────────────────────────────────────
# Internals
# ──────────────────────────────────────────────────────────────────


async def _wait_for_result(
    conn: Connection,
    process: multiprocessing.Process,
    *,
    timeout_seconds: int | None,
    poll_interval_seconds: float,
) -> tuple[str, Any]:
    """Poll the connection in 100ms ticks. Multiprocessing's Connection
    isn't asyncio-native — we trade a tiny CPU tick for the simplicity
    of not needing a thread bridge."""
    deadline = (
        time.monotonic() + timeout_seconds
        if timeout_seconds is not None
        else None
    )

    note: str | None = None

    while True:
        if conn.poll(0):
            try:
                first = conn.recv()
            except EOFError:
                first = ("died", "subprocess closed connection without sending")

            # Worker may send an informational ("note", "...") message
            # before the real result. Drain those and continue waiting.
            if isinstance(first, tuple) and first[0] == "note":
                note = first[1] if len(first) > 1 else None
                logger.info(
                    "subprocess note",
                    extra={"note": note},
                )
                continue
            return first

        if not process.is_alive():
            # Child exited without sending — typically OOM-killed or
            # segfaulted. Surface the exit code in the error.
            return ("died", f"subprocess exit_code={process.exitcode}")

        if deadline is not None and time.monotonic() >= deadline:
            return ("timeout", f"timed out after {timeout_seconds}s")

        await asyncio.sleep(poll_interval_seconds)


async def _terminate_subprocess(
    process: multiprocessing.Process,
    grace_seconds: float,
) -> None:
    """SIGTERM → wait grace_seconds → SIGKILL → join. Never raises."""
    if not process.is_alive():
        return
    try:
        process.terminate()
    except Exception:  # noqa: BLE001
        pass

    waited = 0.0
    step = 0.1
    while process.is_alive() and waited < grace_seconds:
        await asyncio.sleep(step)
        waited += step

    if process.is_alive():
        try:
            process.kill()
        except Exception:  # noqa: BLE001
            pass
        # Give the OS a moment to reap.
        await asyncio.sleep(0.1)

    try:
        process.join(timeout=2.0)
    except Exception:  # noqa: BLE001
        pass


def _materialize_result(
    status: str,
    payload: Any,
    process: multiprocessing.Process,
    started: float,
) -> TrainSubprocessResult:
    duration_ms = int((time.monotonic() - started) * 1000)

    if status == "ok":
        model, val_metrics, test_metrics, importance = payload
        return TrainSubprocessResult(
            model=model,
            val_metrics=val_metrics,
            test_metrics=test_metrics,
            feature_importance=importance,
            duration_ms=duration_ms,
        )

    if status == "memory":
        raise FitError(
            f"{payload}; raise MAX_TRAIN_MEMORY_BYTES or train on a smaller dataset",
        )

    if status == "error":
        cls_name, message, tb = payload
        # Preserve adapter intent: a FitError surfaces as FitError, etc.
        # We can't pickle the original instance reliably, so we re-emit
        # via FitError carrying the original class name in the message.
        raise FitError(
            f"subprocess raised {cls_name}: {message}\n{tb}",
        )

    if status == "timeout":
        raise FitError(payload)

    if status == "died":
        raise FitError(
            f"subprocess died unexpectedly ({payload}); "
            f"exit_code={process.exitcode}",
        )

    raise FitError(f"subprocess returned unknown status {status!r}")


__all__ = [
    "TrainSubprocessResult",
    "run_train_in_subprocess",
]
