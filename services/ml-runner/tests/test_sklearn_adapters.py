"""Tests for the sklearn / KMeans / IsolationForest adapters (PR4.5.3)."""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest
from sklearn.datasets import make_classification, make_regression

from app.schemas import TrainHyperparameters
from app.training.algorithms import (
    ALGORITHMS,
    isolation_forest,
    kmeans,
    sklearn_linear_regression,
    sklearn_logistic,
    sklearn_random_forest_classifier,
    sklearn_random_forest_regressor,
)
from app.training.auto_sample import auto_sample
from app.training.errors import FitError


# ──────────────────────────────────────────────────────────────────
# Fixtures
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
        n_samples=200,
        n_features=4,
        n_informative=3,
        n_redundant=0,
        n_repeated=0,
        random_state=0,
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
        n_samples=300,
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
    # Shuffle so naive iloc[:half] / iloc[half:] splits don't end up
    # with a single cluster on each side.
    rng.shuffle(X)
    return pd.DataFrame(X, columns=["f0", "f1"])


# ──────────────────────────────────────────────────────────────────
# Registry — all 6 new adapters present
# ──────────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "name",
    [
        "sklearn_logistic",
        "sklearn_linear_regression",
        "sklearn_random_forest_classifier",
        "sklearn_random_forest_regressor",
        "kmeans",
        "isolation_forest",
    ],
)
def test_registry_contains_each_adapter(name: str) -> None:
    assert name in ALGORITHMS
    mod = ALGORITHMS[name]
    assert hasattr(mod, "fit")
    assert hasattr(mod, "evaluate")
    assert hasattr(mod, "feature_importance")


# ──────────────────────────────────────────────────────────────────
# auto_sample helper
# ──────────────────────────────────────────────────────────────────


def test_auto_sample_passthrough_when_under_threshold() -> None:
    X = pd.DataFrame({"f0": np.arange(50)})
    y = pd.Series(np.arange(50))
    X_out, y_out, sampled = auto_sample(X, y, max_rows=100)
    assert sampled is False
    assert X_out is X
    assert y_out is y


def test_auto_sample_truncates_above_threshold_deterministically() -> None:
    X = pd.DataFrame({"f0": np.arange(500)})
    y = pd.Series(np.arange(500))
    X_a, y_a, sampled = auto_sample(X, y, max_rows=100, seed=42)
    X_b, y_b, _ = auto_sample(X, y, max_rows=100, seed=42)

    assert sampled is True
    assert len(X_a) == 100
    assert len(y_a) == 100
    # Determinism with same seed.
    assert X_a["f0"].tolist() == X_b["f0"].tolist()


def test_auto_sample_no_y() -> None:
    X = pd.DataFrame({"f0": np.arange(500)})
    X_out, y_out, sampled = auto_sample(X, None, max_rows=50)
    assert sampled is True
    assert y_out is None
    assert len(X_out) == 50


# ──────────────────────────────────────────────────────────────────
# sklearn LogisticRegression
# ──────────────────────────────────────────────────────────────────


def test_logistic_binary_happy_path() -> None:
    X_tr, y_tr, X_va, y_va = _binary_split()
    model = sklearn_logistic.fit(X_tr, y_tr, X_va, y_va, _hp())
    metrics = sklearn_logistic.evaluate(model, X_va, y_va)
    assert metrics["accuracy"] > 0.6
    assert "confusion_matrix_tp" in metrics
    assert model.sampled is False


def test_logistic_multiclass() -> None:
    X_tr, y_tr, X_va, y_va = _multiclass_split(n_classes=3)
    model = sklearn_logistic.fit(X_tr, y_tr, X_va, y_va, _hp(max_iter=2000))
    metrics = sklearn_logistic.evaluate(model, X_va, y_va)
    assert metrics["n_classes"] == 3.0
    assert "f1_macro" in metrics


def test_logistic_feature_importance_sorted() -> None:
    X_tr, y_tr, X_va, y_va = _binary_split()
    model = sklearn_logistic.fit(X_tr, y_tr, X_va, y_va, _hp())
    imp = sklearn_logistic.feature_importance(model)
    assert [r["rank"] for r in imp] == [1, 2, 3, 4]


def test_logistic_rejects_none_y() -> None:
    X = pd.DataFrame({"f0": [1.0, 2.0]})
    with pytest.raises(FitError, match="supervised"):
        sklearn_logistic.fit(X, None, X, None, _hp())


# ──────────────────────────────────────────────────────────────────
# sklearn LinearRegression
# ──────────────────────────────────────────────────────────────────


def test_linear_regression_happy_path() -> None:
    X_tr, y_tr, X_va, y_va = _regression_split()
    model = sklearn_linear_regression.fit(X_tr, y_tr, X_va, y_va, _hp())
    metrics = sklearn_linear_regression.evaluate(model, X_va, y_va)
    assert metrics["r2"] > 0.8  # noisy linear → high r2
    assert metrics["mse"] >= 0


def test_linear_regression_feature_importance_count() -> None:
    X_tr, y_tr, X_va, y_va = _regression_split()
    model = sklearn_linear_regression.fit(X_tr, y_tr, X_va, y_va, _hp())
    imp = sklearn_linear_regression.feature_importance(model)
    assert len(imp) == 4


# ──────────────────────────────────────────────────────────────────
# sklearn RandomForestClassifier
# ──────────────────────────────────────────────────────────────────


def test_rf_classifier_binary() -> None:
    X_tr, y_tr, X_va, y_va = _binary_split()
    model = sklearn_random_forest_classifier.fit(X_tr, y_tr, X_va, y_va, _hp())
    metrics = sklearn_random_forest_classifier.evaluate(model, X_va, y_va)
    assert metrics["accuracy"] > 0.7


def test_rf_classifier_multiclass() -> None:
    X_tr, y_tr, X_va, y_va = _multiclass_split()
    model = sklearn_random_forest_classifier.fit(X_tr, y_tr, X_va, y_va, _hp())
    metrics = sklearn_random_forest_classifier.evaluate(model, X_va, y_va)
    assert metrics["n_classes"] == 3.0


def test_rf_classifier_extras_min_samples() -> None:
    X_tr, y_tr, X_va, y_va = _binary_split()
    hp = _hp(min_samples_split=10, min_samples_leaf=5, max_features=0.5)
    model = sklearn_random_forest_classifier.fit(X_tr, y_tr, X_va, y_va, hp)
    params = model.estimator.get_params()
    assert params["min_samples_split"] == 10
    assert params["min_samples_leaf"] == 5


# ──────────────────────────────────────────────────────────────────
# sklearn RandomForestRegressor
# ──────────────────────────────────────────────────────────────────


def test_rf_regressor_happy_path() -> None:
    X_tr, y_tr, X_va, y_va = _regression_split()
    model = sklearn_random_forest_regressor.fit(X_tr, y_tr, X_va, y_va, _hp())
    metrics = sklearn_random_forest_regressor.evaluate(model, X_va, y_va)
    assert metrics["r2"] > 0.5


# ──────────────────────────────────────────────────────────────────
# KMeans
# ──────────────────────────────────────────────────────────────────


def test_kmeans_finds_two_clusters() -> None:
    X = _unsupervised_X(n=200)
    half = len(X) // 2
    X_tr = X.iloc[:half].reset_index(drop=True)
    X_va = X.iloc[half:].reset_index(drop=True)

    model = kmeans.fit(X_tr, None, X_va, None, _hp(n_clusters=2))
    metrics = kmeans.evaluate(model, X_va, None)

    assert metrics["n_clusters"] == 2.0
    assert metrics["silhouette"] > 0.5  # well-separated synthetic clusters
    assert "inertia" in metrics


def test_kmeans_requires_n_clusters_in_extra() -> None:
    X = _unsupervised_X(n=100)
    with pytest.raises(FitError, match="n_clusters"):
        kmeans.fit(X, None, X, None, _hp())  # no extra


def test_kmeans_rejects_n_clusters_below_two() -> None:
    X = _unsupervised_X(n=100)
    with pytest.raises(FitError, match=">= 2|≥ 2"):
        kmeans.fit(X, None, X, None, _hp(n_clusters=1))


def test_kmeans_rejects_n_clusters_geq_rows() -> None:
    X = _unsupervised_X(n=10)
    with pytest.raises(FitError, match="len"):
        kmeans.fit(X, None, X, None, _hp(n_clusters=10))


def test_kmeans_feature_importance_is_empty() -> None:
    X = _unsupervised_X(n=100)
    model = kmeans.fit(X, None, X, None, _hp(n_clusters=2))
    assert kmeans.feature_importance(model) == []


# ──────────────────────────────────────────────────────────────────
# IsolationForest
# ──────────────────────────────────────────────────────────────────


def test_isolation_forest_unlabeled() -> None:
    X = _unsupervised_X(n=200)
    half = len(X) // 2
    X_tr = X.iloc[:half].reset_index(drop=True)
    X_va = X.iloc[half:].reset_index(drop=True)

    model = isolation_forest.fit(X_tr, None, X_va, None, _hp())
    metrics = isolation_forest.evaluate(model, X_va)

    expected_keys = {
        "score_mean",
        "score_std",
        "score_min",
        "score_max",
        "score_p10",
        "score_p50",
        "score_p90",
    }
    assert expected_keys.issubset(metrics.keys())
    assert "roc_auc" not in metrics  # no labels → no ROC


def test_isolation_forest_with_semi_supervised_labels() -> None:
    rng = np.random.default_rng(0)
    # 95% normal + 5% anomalies far from the cluster.
    normal = rng.normal(0, 1.0, (95, 2))
    anomaly = rng.normal(10, 0.5, (5, 2))
    X = pd.DataFrame(np.vstack([normal, anomaly]), columns=["f0", "f1"])
    y_true = pd.Series(([0] * 95) + ([1] * 5))

    model = isolation_forest.fit(X, None, X, None, _hp(contamination=0.05))
    metrics = isolation_forest.evaluate(model, X, y_true)

    assert "roc_auc" in metrics
    assert metrics["roc_auc"] > 0.7
    assert metrics["contamination"] == pytest.approx(0.05)


def test_isolation_forest_rejects_invalid_contamination() -> None:
    X = _unsupervised_X(n=100)
    with pytest.raises(FitError, match="contamination"):
        isolation_forest.fit(X, None, X, None, _hp(contamination=0.7))


def test_isolation_forest_feature_importance_is_empty() -> None:
    X = _unsupervised_X(n=100)
    model = isolation_forest.fit(X, None, X, None, _hp())
    assert isolation_forest.feature_importance(model) == []
