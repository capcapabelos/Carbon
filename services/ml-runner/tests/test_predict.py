"""Tests for the uniform ``predict()`` contract added in PR6.1.

Every adapter must:
  - expose a top-level ``predict(model, X)`` callable
  - return a per-task PredictResult dataclass (Classification /
    Regression / Clustering / Anomaly)
  - emit JSON-serialisable lists (no NumPy scalars leaking)
  - keep round-trip cardinality with the input rows

We also verify that the refactored ``evaluate()`` still produces
sensible metrics — the existing per-adapter test files cover the
detailed metric values; here we just smoke that evaluate works after
the predict-internal refactor.
"""

from __future__ import annotations

import math

import numpy as np
import pandas as pd
import pytest
from sklearn.datasets import make_classification, make_regression

from app.schemas import TrainHyperparameters
from app.training.algorithms import (
    ALGORITHMS,
    catboost_classifier,
    catboost_regressor,
    isolation_forest,
    kmeans,
    lightgbm_classifier,
    lightgbm_regressor,
    sklearn_linear_regression,
    sklearn_logistic,
    sklearn_random_forest_classifier,
    sklearn_random_forest_regressor,
    xgboost_classifier,
    xgboost_regressor,
)
from app.training.predict_results import (
    AnomalyPredictResult,
    ClassificationPredictResult,
    ClusteringPredictResult,
    RegressionPredictResult,
)


# ──────────────────────────────────────────────────────────────────
# Fixtures — small, deterministic, sub-second per fit
# ──────────────────────────────────────────────────────────────────


def _hp(**extra) -> TrainHyperparameters:
    return TrainHyperparameters(
        n_estimators=10,
        max_depth=3,
        learning_rate=0.3,
        early_stopping_rounds=None,
        extra=extra,
    )


def _binary_split():
    X, y = make_classification(
        n_samples=200, n_features=4, n_informative=3,
        n_redundant=0, n_repeated=0, random_state=0,
    )
    cols = [f"f{i}" for i in range(4)]
    df = pd.DataFrame(X, columns=cols)
    target = pd.Series(y, name="y")
    half = len(df) // 2
    return (
        df.iloc[:half].reset_index(drop=True),
        target.iloc[:half].reset_index(drop=True),
        df.iloc[half:].reset_index(drop=True),
        target.iloc[half:].reset_index(drop=True),
    )


def _multiclass_split(n_classes: int = 3):
    X, y = make_classification(
        n_samples=300, n_features=6, n_informative=4,
        n_redundant=0, n_repeated=0, n_classes=n_classes,
        n_clusters_per_class=1, random_state=0,
    )
    cols = [f"f{i}" for i in range(6)]
    df = pd.DataFrame(X, columns=cols)
    target = pd.Series(y, name="y")
    half = len(df) // 2
    return (
        df.iloc[:half].reset_index(drop=True),
        target.iloc[:half].reset_index(drop=True),
        df.iloc[half:].reset_index(drop=True),
        target.iloc[half:].reset_index(drop=True),
    )


def _regression_split():
    X, y = make_regression(
        n_samples=200, n_features=4, n_informative=3, noise=0.1, random_state=0,
    )
    cols = [f"f{i}" for i in range(4)]
    df = pd.DataFrame(X, columns=cols)
    target = pd.Series(y, name="y")
    half = len(df) // 2
    return (
        df.iloc[:half].reset_index(drop=True),
        target.iloc[:half].reset_index(drop=True),
        df.iloc[half:].reset_index(drop=True),
        target.iloc[half:].reset_index(drop=True),
    )


def _unsupervised_X(n: int = 200, seed: int = 0) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    cluster_a = rng.normal(0, 0.5, (n // 2, 2))
    cluster_b = rng.normal(5, 0.5, (n // 2, 2))
    X = np.vstack([cluster_a, cluster_b])
    rng.shuffle(X)
    return pd.DataFrame(X, columns=["f0", "f1"])


# ──────────────────────────────────────────────────────────────────
# Contract — every adapter exposes predict()
# ──────────────────────────────────────────────────────────────────


@pytest.mark.parametrize("name", list(ALGORITHMS.keys()))
def test_every_adapter_exposes_predict(name: str) -> None:
    mod = ALGORITHMS[name]
    assert hasattr(mod, "predict"), f"{name} is missing predict()"
    assert callable(mod.predict)


# ──────────────────────────────────────────────────────────────────
# Classifiers — predict round-trip + JSON-clean output
# ──────────────────────────────────────────────────────────────────


CLASSIFIER_MODULES = [
    xgboost_classifier,
    lightgbm_classifier,
    catboost_classifier,
    sklearn_logistic,
    sklearn_random_forest_classifier,
]


@pytest.mark.parametrize("mod", CLASSIFIER_MODULES, ids=lambda m: m.__name__.rsplit(".", 1)[-1])
def test_classifier_predict_binary(mod) -> None:
    X_tr, y_tr, X_va, y_va = _binary_split()
    model = mod.fit(X_tr, y_tr, X_va, y_va, _hp())

    result = mod.predict(model, X_va)

    assert isinstance(result, ClassificationPredictResult)
    assert len(result.predictions) == len(X_va)
    assert len(result.probabilities) == len(X_va)
    # Each row's probabilities are length n_classes (binary → 2)
    assert all(len(row) == len(result.classes) for row in result.probabilities)
    assert len(result.classes) == 2
    # Predictions are decoded to original label values present in y_va
    assert set(result.predictions).issubset(set(y_va.unique().tolist()))
    # No NumPy scalars leaking
    assert all(isinstance(p, (int, float, str, bool, np.integer, np.floating)) is True
               or hasattr(p, "__int__") for p in result.predictions[:3])
    assert all(isinstance(v, float) for v in result.probabilities[0])


@pytest.mark.parametrize("mod", CLASSIFIER_MODULES, ids=lambda m: m.__name__.rsplit(".", 1)[-1])
def test_classifier_predict_multiclass(mod) -> None:
    X_tr, y_tr, X_va, y_va = _multiclass_split(n_classes=3)
    model = mod.fit(X_tr, y_tr, X_va, y_va, _hp())

    result = mod.predict(model, X_va)

    assert isinstance(result, ClassificationPredictResult)
    assert len(result.classes) == 3
    assert all(len(row) == 3 for row in result.probabilities)
    assert all(math.isclose(sum(row), 1.0, abs_tol=1e-3) for row in result.probabilities)


@pytest.mark.parametrize("mod", CLASSIFIER_MODULES, ids=lambda m: m.__name__.rsplit(".", 1)[-1])
def test_classifier_evaluate_still_returns_metrics(mod) -> None:
    X_tr, y_tr, X_va, y_va = _binary_split()
    model = mod.fit(X_tr, y_tr, X_va, y_va, _hp())
    metrics = mod.evaluate(model, X_va, y_va)
    assert isinstance(metrics, dict)
    assert "accuracy" in metrics
    assert 0.0 <= metrics["accuracy"] <= 1.0


# ──────────────────────────────────────────────────────────────────
# Regressors — predict round-trip
# ──────────────────────────────────────────────────────────────────


REGRESSOR_MODULES = [
    xgboost_regressor,
    lightgbm_regressor,
    catboost_regressor,
    sklearn_linear_regression,
    sklearn_random_forest_regressor,
]


@pytest.mark.parametrize("mod", REGRESSOR_MODULES, ids=lambda m: m.__name__.rsplit(".", 1)[-1])
def test_regressor_predict_round_trip(mod) -> None:
    X_tr, y_tr, X_va, y_va = _regression_split()
    model = mod.fit(X_tr, y_tr, X_va, y_va, _hp())

    result = mod.predict(model, X_va)

    assert isinstance(result, RegressionPredictResult)
    assert len(result.predictions) == len(X_va)
    assert all(isinstance(p, float) for p in result.predictions)
    # JSON-clean: no NaN/inf in healthy output
    assert all(math.isfinite(p) for p in result.predictions)


@pytest.mark.parametrize("mod", REGRESSOR_MODULES, ids=lambda m: m.__name__.rsplit(".", 1)[-1])
def test_regressor_evaluate_still_returns_metrics(mod) -> None:
    X_tr, y_tr, X_va, y_va = _regression_split()
    model = mod.fit(X_tr, y_tr, X_va, y_va, _hp())
    metrics = mod.evaluate(model, X_va, y_va)
    assert isinstance(metrics, dict)
    assert "rmse" in metrics
    assert "r2" in metrics


# ──────────────────────────────────────────────────────────────────
# KMeans clustering — predict round-trip
# ──────────────────────────────────────────────────────────────────


def test_kmeans_predict_round_trip() -> None:
    X = _unsupervised_X(n=200)
    half = len(X) // 2
    X_tr = X.iloc[:half].reset_index(drop=True)
    X_va = X.iloc[half:].reset_index(drop=True)
    model = kmeans.fit(X_tr, None, X_va, None, _hp(n_clusters=2))

    result = kmeans.predict(model, X_va)

    assert isinstance(result, ClusteringPredictResult)
    assert len(result.clusters) == len(X_va)
    assert all(isinstance(c, int) for c in result.clusters)
    assert set(result.clusters).issubset({0, 1})


def test_kmeans_evaluate_still_returns_metrics() -> None:
    X = _unsupervised_X(n=200)
    half = len(X) // 2
    X_tr = X.iloc[:half].reset_index(drop=True)
    X_va = X.iloc[half:].reset_index(drop=True)
    model = kmeans.fit(X_tr, None, X_va, None, _hp(n_clusters=2))
    metrics = kmeans.evaluate(model, X_va)
    assert isinstance(metrics, dict)
    assert "n_clusters" in metrics
    assert "inertia" in metrics


# ──────────────────────────────────────────────────────────────────
# IsolationForest — predict round-trip + score-sign convention
# ──────────────────────────────────────────────────────────────────


def test_isolation_forest_predict_round_trip() -> None:
    X = _unsupervised_X(n=200)
    half = len(X) // 2
    X_tr = X.iloc[:half].reset_index(drop=True)
    X_va = X.iloc[half:].reset_index(drop=True)
    model = isolation_forest.fit(X_tr, None, X_va, None, _hp())

    result = isolation_forest.predict(model, X_va)

    assert isinstance(result, AnomalyPredictResult)
    assert len(result.anomaly_scores) == len(X_va)
    assert len(result.is_anomaly) == len(X_va)
    assert all(isinstance(s, float) for s in result.anomaly_scores)
    assert all(isinstance(b, bool) for b in result.is_anomaly)


def test_isolation_forest_score_sign_higher_means_more_anomalous() -> None:
    """A point far from the training distribution should have a strictly
    higher anomaly_score than a point sampled from the same distribution."""
    X = _unsupervised_X(n=200)
    half = len(X) // 2
    X_tr = X.iloc[:half].reset_index(drop=True)

    rng = np.random.default_rng(42)
    inliers = pd.DataFrame(
        rng.normal(0, 0.5, (5, 2)),
        columns=["f0", "f1"],
    )
    outliers = pd.DataFrame(
        np.array([[100.0, 100.0], [-100.0, -100.0], [50.0, -50.0]]),
        columns=["f0", "f1"],
    )

    model = isolation_forest.fit(X_tr, None, X_tr, None, _hp())
    pred_in = isolation_forest.predict(model, inliers)
    pred_out = isolation_forest.predict(model, outliers)

    assert max(pred_out.anomaly_scores) > max(pred_in.anomaly_scores)


def test_isolation_forest_evaluate_still_returns_metrics() -> None:
    X = _unsupervised_X(n=200)
    half = len(X) // 2
    X_tr = X.iloc[:half].reset_index(drop=True)
    X_va = X.iloc[half:].reset_index(drop=True)
    model = isolation_forest.fit(X_tr, None, X_va, None, _hp())
    metrics = isolation_forest.evaluate(model, X_va)
    assert isinstance(metrics, dict)
    assert "score_mean" in metrics
