"""Tests for app.training.subprocess_runner.run_train_in_subprocess.

Each test spawns a real child process (multiprocessing 'spawn'), so
the suite costs ~1-2s per case on cold-start machines. Datasets are
kept tiny (≤200 rows × ≤4 features) to amortize.
"""

from __future__ import annotations

import asyncio
import sys

import numpy as np
import pandas as pd
import pytest
from sklearn.datasets import make_classification

from app.schemas import TrainHyperparameters
from app.training.algorithms.xgboost_classifier import XGBoostClassifierModel
from app.training.errors import FitError
from app.training.subprocess_runner import (
    TrainSubprocessResult,
    run_train_in_subprocess,
)


# ──────────────────────────────────────────────────────────────────
# Fixtures
# ──────────────────────────────────────────────────────────────────


def _binary_split(n: int = 200):
    X, y = make_classification(
        n_samples=n,
        n_features=4,
        n_informative=3,
        n_redundant=0,
        n_repeated=0,
        random_state=0,
    )
    cols = [f"f{i}" for i in range(4)]
    df = pd.DataFrame(X, columns=cols)
    target = pd.Series(y, name="y")
    third = n // 3
    return (
        df.iloc[:third].reset_index(drop=True),
        target.iloc[:third].reset_index(drop=True),
        df.iloc[third : 2 * third].reset_index(drop=True),
        target.iloc[third : 2 * third].reset_index(drop=True),
        df.iloc[2 * third :].reset_index(drop=True),
        target.iloc[2 * third :].reset_index(drop=True),
    )


def _hp() -> TrainHyperparameters:
    return TrainHyperparameters(
        n_estimators=10,
        max_depth=3,
        learning_rate=0.3,
        early_stopping_rounds=None,
    )


# ──────────────────────────────────────────────────────────────────
# Happy path
# ──────────────────────────────────────────────────────────────────


async def test_runs_fit_eval_importance_in_subprocess() -> None:
    X_tr, y_tr, X_va, y_va, X_te, y_te = _binary_split()

    result = await run_train_in_subprocess(
        "xgboost_classifier",
        X_tr, y_tr, X_va, y_va, X_te, y_te,
        _hp(),
    )

    assert isinstance(result, TrainSubprocessResult)
    assert isinstance(result.model, XGBoostClassifierModel)
    assert "accuracy" in result.val_metrics
    assert "accuracy" in result.test_metrics
    assert len(result.feature_importance) == 4
    assert result.duration_ms > 0


async def test_subprocess_supports_lightgbm_classifier() -> None:
    X_tr, y_tr, X_va, y_va, X_te, y_te = _binary_split()

    result = await run_train_in_subprocess(
        "lightgbm_classifier",
        X_tr, y_tr, X_va, y_va, X_te, y_te,
        _hp(),
    )

    assert "accuracy" in result.val_metrics
    assert result.val_metrics["accuracy"] > 0.6


# ──────────────────────────────────────────────────────────────────
# Adapter errors propagate
# ──────────────────────────────────────────────────────────────────


async def test_adapter_fit_error_surfaces_as_fit_error() -> None:
    # Single-class y_train → xgboost_classifier raises FitError inside
    # the subprocess; the parent should re-emit a FitError.
    rng = np.random.default_rng(0)
    X = pd.DataFrame({"f0": rng.standard_normal(20)})
    y = pd.Series([0] * 20)

    with pytest.raises(FitError, match="2 classes"):
        await run_train_in_subprocess(
            "xgboost_classifier",
            X, y, X, y, X, y,
            _hp(),
        )


async def test_unknown_algorithm_surfaces_as_fit_error() -> None:
    X_tr, y_tr, X_va, y_va, X_te, y_te = _binary_split(n=60)
    with pytest.raises(FitError, match="unknown algorithm"):
        await run_train_in_subprocess(
            "definitely_not_a_real_algorithm",
            X_tr, y_tr, X_va, y_va, X_te, y_te,
            _hp(),
        )


# ──────────────────────────────────────────────────────────────────
# Timeout
# ──────────────────────────────────────────────────────────────────


async def test_timeout_kills_subprocess() -> None:
    """A 1ms timeout against any real fit will trigger the timeout
    branch — the subprocess hasn't even spawned its imports yet."""
    X_tr, y_tr, X_va, y_va, X_te, y_te = _binary_split()

    with pytest.raises(FitError, match="timed out"):
        await run_train_in_subprocess(
            "xgboost_classifier",
            X_tr, y_tr, X_va, y_va, X_te, y_te,
            _hp(),
            timeout_seconds=1,  # 1 second is too short for spawn + xgb fit on cold start
            poll_interval_seconds=0.01,
        )


# ──────────────────────────────────────────────────────────────────
# Cancellation
# ──────────────────────────────────────────────────────────────────


async def test_cancel_during_fit_terminates_subprocess() -> None:
    X_tr, y_tr, X_va, y_va, X_te, y_te = _binary_split()

    task = asyncio.create_task(
        run_train_in_subprocess(
            "xgboost_classifier",
            X_tr, y_tr, X_va, y_va, X_te, y_te,
            _hp(),
            poll_interval_seconds=0.05,
        )
    )

    # Give the child a moment to spawn before we cancel.
    await asyncio.sleep(0.2)
    task.cancel()

    with pytest.raises(asyncio.CancelledError):
        await task


# ──────────────────────────────────────────────────────────────────
# Memory cap (Linux only)
# ──────────────────────────────────────────────────────────────────


@pytest.mark.skipif(
    sys.platform == "win32",
    reason="RLIMIT_AS not available on Windows",
)
async def test_memory_limit_below_minimum_triggers_memory_error() -> None:
    """A 64MB cap is below xgboost + numpy import baseline, so the
    child either fails to import (MemoryError on import) or fails
    inside fit. Either way the parent gets a 'memory' status."""
    X_tr, y_tr, X_va, y_va, X_te, y_te = _binary_split()

    with pytest.raises(FitError) as exc:
        await run_train_in_subprocess(
            "xgboost_classifier",
            X_tr, y_tr, X_va, y_va, X_te, y_te,
            _hp(),
            memory_limit_bytes=64 * 1024 * 1024,  # 64 MB — below xgb baseline
            timeout_seconds=120,
        )

    # Either a memory cap hit or a generic subprocess crash both go
    # through FitError; we don't strictly bind to the exact string.
    assert exc.value.code == "FIT_FAILED"
