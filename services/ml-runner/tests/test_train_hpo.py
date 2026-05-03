"""Tests for app.training.hpo.sample_hyperparameters (algorithm-agnostic)."""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest
from sklearn.datasets import make_classification, make_regression

from app.schemas import TrainHyperparameters
from app.training.errors import HpoError
from app.training.hpo import HpoResult, sample_hyperparameters


# ──────────────────────────────────────────────────────────────────
# Fixtures
# ──────────────────────────────────────────────────────────────────


def _binary_split(n: int = 200, n_features: int = 4):
    X, y = make_classification(
        n_samples=n,
        n_features=n_features,
        n_informative=3,
        n_redundant=0,
        n_repeated=0,
        random_state=0,
    )
    cols = [f"f{i}" for i in range(n_features)]
    df = pd.DataFrame(X, columns=cols)
    target = pd.Series(y, name="y")
    half = n // 2
    return (
        df.iloc[:half].reset_index(drop=True),
        target.iloc[:half].reset_index(drop=True),
        df.iloc[half:].reset_index(drop=True),
        target.iloc[half:].reset_index(drop=True),
    )


def _multiclass_split(n_classes: int = 3, n: int = 300):
    X, y = make_classification(
        n_samples=n,
        n_features=6,
        n_informative=4,
        n_redundant=0,
        n_repeated=0,
        n_classes=n_classes,
        n_clusters_per_class=1,
        random_state=0,
    )
    cols = [f"f{i}" for i in range(6)]
    df = pd.DataFrame(X, columns=cols)
    target = pd.Series(y, name="y")
    half = n // 2
    return (
        df.iloc[:half].reset_index(drop=True),
        target.iloc[:half].reset_index(drop=True),
        df.iloc[half:].reset_index(drop=True),
        target.iloc[half:].reset_index(drop=True),
    )


def _regression_split(n: int = 200):
    X, y = make_regression(
        n_samples=n, n_features=4, n_informative=3, noise=0.1, random_state=0,
    )
    cols = [f"f{i}" for i in range(4)]
    df = pd.DataFrame(X, columns=cols)
    target = pd.Series(y, name="y")
    half = n // 2
    return (
        df.iloc[:half].reset_index(drop=True),
        target.iloc[:half].reset_index(drop=True),
        df.iloc[half:].reset_index(drop=True),
        target.iloc[half:].reset_index(drop=True),
    )


def _cluster_split(n: int = 200):
    rng = np.random.default_rng(0)
    a = rng.normal(0, 0.5, (n // 2, 2))
    b = rng.normal(5, 0.5, (n // 2, 2))
    X = np.vstack([a, b])
    rng.shuffle(X)
    df = pd.DataFrame(X, columns=["f0", "f1"])
    half = len(df) // 2
    return (
        df.iloc[:half].reset_index(drop=True),
        None,
        df.iloc[half:].reset_index(drop=True),
        None,
    )


def _anomaly_labeled_split(n: int = 200):
    rng = np.random.default_rng(0)
    normal = rng.normal(0, 1.0, (int(n * 0.95), 2))
    anomaly = rng.normal(10, 0.5, (n - len(normal), 2))
    X = np.vstack([normal, anomaly])
    y = np.concatenate([np.zeros(len(normal), dtype=int), np.ones(len(anomaly), dtype=int)])
    perm = rng.permutation(len(X))
    X, y = X[perm], y[perm]
    df = pd.DataFrame(X, columns=["f0", "f1"])
    target = pd.Series(y, name="y")
    half = len(df) // 2
    return (
        df.iloc[:half].reset_index(drop=True),
        target.iloc[:half].reset_index(drop=True),
        df.iloc[half:].reset_index(drop=True),
        target.iloc[half:].reset_index(drop=True),
    )


# ──────────────────────────────────────────────────────────────────
# Per-algorithm smoke (3 trials each)
# ──────────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "algorithm,task,split_fn",
    [
        ("xgboost_classifier", "binary_classification", _binary_split),
        ("xgboost_regressor", "regression", _regression_split),
        ("lightgbm_classifier", "binary_classification", _binary_split),
        ("lightgbm_regressor", "regression", _regression_split),
        ("catboost_classifier", "binary_classification", _binary_split),
        ("catboost_regressor", "regression", _regression_split),
        ("sklearn_logistic", "binary_classification", _binary_split),
        ("sklearn_random_forest_classifier", "binary_classification", _binary_split),
        ("sklearn_random_forest_regressor", "regression", _regression_split),
    ],
)
async def test_hpo_runs_for_algorithm(algorithm, task, split_fn) -> None:
    X_tr, y_tr, X_va, y_va = split_fn()

    result = await sample_hyperparameters(
        algorithm,
        X_tr, y_tr, X_va, y_va,
        task=task,
        n_trials=3,
        seed=42,
    )

    assert isinstance(result, HpoResult)
    assert isinstance(result.best_hyperparameters, TrainHyperparameters)
    assert result.n_trials_completed >= 1
    assert -1.0 <= result.best_score <= 1.0 if task != "regression" else result.best_score <= 1.0


async def test_hpo_kmeans_uses_silhouette() -> None:
    X_tr, _, X_va, _ = _cluster_split()

    result = await sample_hyperparameters(
        "kmeans",
        X_tr, None, X_va, None,
        task="clustering",
        n_trials=3,
        seed=0,
    )

    assert "n_clusters" in result.best_params
    assert 2 <= result.best_params["n_clusters"] <= 10


async def test_hpo_isolation_forest_with_labels() -> None:
    X_tr, y_tr, X_va, y_va = _anomaly_labeled_split()

    result = await sample_hyperparameters(
        "isolation_forest",
        X_tr, y_tr, X_va, y_va,
        task="anomaly_detection",
        n_trials=3,
        seed=0,
    )

    assert "contamination" in result.best_params
    assert result.best_score > 0.5  # ROC-AUC on the synthetic anomalies


# ──────────────────────────────────────────────────────────────────
# Algorithms without SEARCH_SPACE
# ──────────────────────────────────────────────────────────────────


async def test_hpo_rejects_algorithm_without_search_space() -> None:
    X_tr, y_tr, X_va, y_va = _regression_split()
    with pytest.raises(HpoError, match="no SEARCH_SPACE"):
        await sample_hyperparameters(
            "sklearn_linear_regression",
            X_tr, y_tr, X_va, y_va,
            task="regression",
            n_trials=3,
        )


# ──────────────────────────────────────────────────────────────────
# Multiclass primary metric (f1_macro)
# ──────────────────────────────────────────────────────────────────


async def test_hpo_multiclass_uses_f1_macro() -> None:
    X_tr, y_tr, X_va, y_va = _multiclass_split(n_classes=3)
    result = await sample_hyperparameters(
        "lightgbm_classifier",
        X_tr, y_tr, X_va, y_va,
        task="multiclass_classification",
        n_trials=2,
        seed=0,
    )
    assert 0.0 <= result.best_score <= 1.0


# ──────────────────────────────────────────────────────────────────
# Determinism + edge cases (preserved from PR4.3.7)
# ──────────────────────────────────────────────────────────────────


async def test_hpo_is_deterministic_with_same_seed() -> None:
    X_tr, y_tr, X_va, y_va = _binary_split()

    a = await sample_hyperparameters(
        "xgboost_classifier", X_tr, y_tr, X_va, y_va,
        task="binary_classification", n_trials=3, seed=7,
    )
    b = await sample_hyperparameters(
        "xgboost_classifier", X_tr, y_tr, X_va, y_va,
        task="binary_classification", n_trials=3, seed=7,
    )
    assert a.best_params == b.best_params


async def test_hpo_progress_callback_fires_per_trial() -> None:
    X_tr, y_tr, X_va, y_va = _binary_split()
    seen: list[tuple[int, int]] = []

    async def on_trial(trial: int, total: int) -> None:
        seen.append((trial, total))

    await sample_hyperparameters(
        "xgboost_classifier", X_tr, y_tr, X_va, y_va,
        task="binary_classification",
        n_trials=4, seed=0, on_trial_complete=on_trial,
    )

    assert len(seen) == 4
    assert [s[0] for s in seen] == [1, 2, 3, 4]


async def test_hpo_raises_on_empty_train() -> None:
    empty = pd.DataFrame(columns=["f0"])
    y = pd.Series([], dtype=int)
    with pytest.raises(HpoError, match="empty"):
        await sample_hyperparameters(
            "xgboost_classifier", empty, y, empty, y,
            task="binary_classification", n_trials=2,
        )


async def test_hpo_rejects_zero_trials() -> None:
    X_tr, y_tr, X_va, y_va = _binary_split()
    with pytest.raises(HpoError, match="n_trials"):
        await sample_hyperparameters(
            "xgboost_classifier", X_tr, y_tr, X_va, y_va,
            task="binary_classification", n_trials=0,
        )


async def test_hpo_raises_when_all_trials_fail() -> None:
    rng = np.random.default_rng(0)
    X = pd.DataFrame({"f0": rng.standard_normal(50)})
    y = pd.Series([0] * 50)  # single class → fit fails
    with pytest.raises(HpoError):
        await sample_hyperparameters(
            "xgboost_classifier", X, y, X, y,
            task="binary_classification", n_trials=2, seed=0,
        )
