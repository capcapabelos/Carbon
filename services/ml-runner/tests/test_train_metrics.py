"""Tests for app.training.metrics — shared metric utilities."""

from __future__ import annotations

import math

import numpy as np
import pandas as pd
import pytest

from app.training.metrics import (
    compute_anomaly_metrics,
    compute_classification_metrics,
    compute_clustering_metrics,
    compute_regression_metrics,
    is_numeric_series,
)


# ──────────────────────────────────────────────────────────────────
# Classification — binary
# ──────────────────────────────────────────────────────────────────


def test_binary_classification_perfect_prediction() -> None:
    y_true = np.array([0, 1, 0, 1, 1, 0])
    y_pred = y_true.copy()
    y_proba = np.where(y_true == 1, 0.95, 0.05)

    out = compute_classification_metrics(y_true, y_pred, y_proba=y_proba)

    assert out["accuracy"] == pytest.approx(1.0)
    assert out["f1"] == pytest.approx(1.0)
    assert out["roc_auc"] == pytest.approx(1.0)
    assert out["confusion_matrix_tp"] == 3
    assert out["confusion_matrix_tn"] == 3
    assert out["confusion_matrix_fp"] == 0
    assert out["confusion_matrix_fn"] == 0


def test_binary_classification_returns_all_keys() -> None:
    y_true = np.array([0, 1, 0, 1])
    y_pred = np.array([0, 1, 1, 0])
    y_proba = np.array([0.1, 0.8, 0.6, 0.4])

    out = compute_classification_metrics(y_true, y_pred, y_proba=y_proba)

    expected = {
        "accuracy",
        "precision",
        "recall",
        "f1",
        "roc_auc",
        "log_loss",
        "confusion_matrix_tn",
        "confusion_matrix_fp",
        "confusion_matrix_fn",
        "confusion_matrix_tp",
    }
    assert set(out.keys()) == expected


def test_binary_single_class_in_y_true_yields_nan_for_auc_loss() -> None:
    y_true = np.array([0, 0, 0, 0])
    y_pred = np.array([0, 0, 0, 0])
    y_proba = np.array([0.1, 0.2, 0.1, 0.3])

    out = compute_classification_metrics(y_true, y_pred, y_proba=y_proba)

    assert math.isnan(out["roc_auc"])
    assert math.isnan(out["log_loss"])
    assert out["accuracy"] == pytest.approx(1.0)


def test_binary_no_y_proba_omits_auc_log_loss_as_nan() -> None:
    y_true = np.array([0, 1, 0, 1])
    y_pred = np.array([0, 1, 1, 0])

    out = compute_classification_metrics(y_true, y_pred)

    assert math.isnan(out["roc_auc"])
    assert math.isnan(out["log_loss"])


def test_n_classes_hint_forces_binary_branch_when_y_only_has_one_class() -> None:
    y_true = np.array([0, 0, 0])
    y_pred = np.array([0, 0, 0])

    out = compute_classification_metrics(y_true, y_pred, n_classes=2)

    assert "confusion_matrix_tn" in out  # binary branch


# ──────────────────────────────────────────────────────────────────
# Classification — multiclass
# ──────────────────────────────────────────────────────────────────


def test_multiclass_classification_perfect() -> None:
    y_true = np.array([0, 1, 2, 0, 1, 2])
    y_pred = y_true.copy()
    y_proba = np.eye(3)[y_true] * 0.9 + 0.05

    out = compute_classification_metrics(y_true, y_pred, y_proba=y_proba, n_classes=3)

    assert out["accuracy"] == pytest.approx(1.0)
    assert out["f1_macro"] == pytest.approx(1.0)
    assert out["f1_weighted"] == pytest.approx(1.0)
    assert out["n_classes"] == 3.0


def test_multiclass_returns_macro_and_weighted_variants() -> None:
    y_true = np.array([0, 1, 2, 0, 1, 2, 0])
    y_pred = np.array([0, 2, 1, 0, 1, 2, 0])

    out = compute_classification_metrics(y_true, y_pred, n_classes=3)

    expected_keys = {
        "accuracy",
        "precision_macro",
        "precision_weighted",
        "recall_macro",
        "recall_weighted",
        "f1_macro",
        "f1_weighted",
        "log_loss",
        "n_classes",
    }
    assert set(out.keys()) == expected_keys
    # No confusion-matrix keys on multiclass.
    assert not any(k.startswith("confusion_matrix_") for k in out.keys())


# ──────────────────────────────────────────────────────────────────
# Regression
# ──────────────────────────────────────────────────────────────────


def test_regression_perfect_prediction() -> None:
    y_true = np.array([1.0, 2.0, 3.0, 4.0, 5.0])
    y_pred = y_true.copy()

    out = compute_regression_metrics(y_true, y_pred)

    assert out["mse"] == pytest.approx(0.0)
    assert out["rmse"] == pytest.approx(0.0)
    assert out["mae"] == pytest.approx(0.0)
    assert out["r2"] == pytest.approx(1.0)
    assert out["mape"] == pytest.approx(0.0)


def test_regression_known_residuals() -> None:
    y_true = np.array([1.0, 2.0, 3.0, 4.0])
    y_pred = np.array([1.5, 2.5, 2.5, 4.5])

    out = compute_regression_metrics(y_true, y_pred)

    # |residuals| = [0.5, 0.5, 0.5, 0.5] → mae = 0.5 → mse = 0.25 → rmse = 0.5
    assert out["mae"] == pytest.approx(0.5)
    assert out["mse"] == pytest.approx(0.25)
    assert out["rmse"] == pytest.approx(0.5)


def test_regression_mape_skips_zero_y_true() -> None:
    # All zeros → MAPE undefined → NaN.
    out = compute_regression_metrics(np.array([0.0, 0.0]), np.array([0.5, 0.7]))
    assert math.isnan(out["mape"])


def test_regression_mape_with_some_zero_y_true() -> None:
    # Mask zero entries; non-zero contributes.
    y_true = np.array([0.0, 10.0, 20.0])
    y_pred = np.array([1.0, 12.0, 18.0])
    out = compute_regression_metrics(y_true, y_pred)
    # |2/10| + |2/20| = 0.2 + 0.1 → mean = 0.15
    assert out["mape"] == pytest.approx(0.15)


# ──────────────────────────────────────────────────────────────────
# Clustering
# ──────────────────────────────────────────────────────────────────


def test_clustering_metrics_with_two_clusters() -> None:
    rng = np.random.default_rng(0)
    X = np.vstack([rng.normal(0, 0.1, (20, 2)), rng.normal(5, 0.1, (20, 2))])
    labels = np.concatenate([np.zeros(20, dtype=int), np.ones(20, dtype=int)])

    out = compute_clustering_metrics(X, labels, inertia=1.5)

    assert out["n_clusters"] == 2.0
    assert "silhouette" in out and out["silhouette"] > 0.5  # well-separated
    assert "davies_bouldin" in out
    assert "calinski_harabasz" in out
    assert out["inertia"] == pytest.approx(1.5)


def test_clustering_metrics_single_cluster_omits_validity_indices() -> None:
    X = np.random.default_rng(0).normal(size=(20, 2))
    labels = np.zeros(20, dtype=int)

    out = compute_clustering_metrics(X, labels)

    assert out["n_clusters"] == 1.0
    assert "silhouette" not in out
    assert "davies_bouldin" not in out


# ──────────────────────────────────────────────────────────────────
# Anomaly detection
# ──────────────────────────────────────────────────────────────────


def test_anomaly_metrics_score_statistics_only() -> None:
    scores = np.array([-3.0, -1.0, 0.0, 1.0, 5.0])

    out = compute_anomaly_metrics(scores, contamination=0.1)

    expected_keys = {
        "score_mean",
        "score_std",
        "score_min",
        "score_max",
        "score_p10",
        "score_p50",
        "score_p90",
        "contamination",
    }
    assert set(out.keys()) == expected_keys
    assert out["score_min"] == -3.0
    assert out["score_max"] == 5.0
    assert out["contamination"] == pytest.approx(0.1)


def test_anomaly_metrics_with_labels_includes_roc_auc() -> None:
    # Lower scores = more anomalous (sklearn convention). Labels: 1 = anomaly.
    scores = np.array([-3.0, -2.0, 0.0, 1.0, 2.0])
    y_true = np.array([1, 1, 0, 0, 0])

    out = compute_anomaly_metrics(scores, y_true=y_true)

    assert "roc_auc" in out
    assert out["roc_auc"] == pytest.approx(1.0)


def test_anomaly_metrics_single_class_yields_nan_auc() -> None:
    out = compute_anomaly_metrics(
        np.array([-1.0, 0.0, 1.0]),
        y_true=np.array([0, 0, 0]),
    )
    assert math.isnan(out["roc_auc"])


# ──────────────────────────────────────────────────────────────────
# Helpers
# ──────────────────────────────────────────────────────────────────


def test_is_numeric_series_recognizes_numeric_dtypes() -> None:
    assert is_numeric_series(pd.Series([1, 2, 3])) is True
    assert is_numeric_series(pd.Series([1.5, 2.5])) is True
    assert is_numeric_series(pd.Series(["a", "b"])) is False
    assert is_numeric_series(pd.Series([True, False])) is True
