"""Shared metric utilities across algorithms + tasks.

PR4.3.3 buried metric computation inside the XGBoost adapter. PR4.5
splits it out so every algorithm — boosting, sklearn, KMeans,
IsolationForest — produces a uniform ``dict[str, float]`` for
``ml_run_metrics`` inserts and ``metrics.json`` artifacts.

Returns flat numeric scalars only. Confusion matrices are exposed by
flattening to per-cell keys when binary (``confusion_matrix_tn`` etc.);
in multiclass we keep only the aggregate scalars (per-class stats live
in the run's metrics.json artifact, deferred to a later PR).

NaN sentinels are returned for metrics that are mathematically
undefined on the input (single-class target, all-zero divisor, etc.).
The caller filters NaN before bulk-inserting into the metrics table.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd
from sklearn.metrics import (
    accuracy_score,
    calinski_harabasz_score,
    confusion_matrix,
    davies_bouldin_score,
    f1_score,
    log_loss,
    mean_absolute_error,
    mean_squared_error,
    precision_score,
    r2_score,
    recall_score,
    roc_auc_score,
    silhouette_score,
)

ArrayLike = Any


# ──────────────────────────────────────────────────────────────────
# Classification (binary + multiclass)
# ──────────────────────────────────────────────────────────────────


def compute_classification_metrics(
    y_true: ArrayLike,
    y_pred: ArrayLike,
    *,
    y_proba: ArrayLike | None = None,
    n_classes: int | None = None,
) -> dict[str, float]:
    """Flat metric dict for classification.

    For binary tasks ``y_proba`` is the 1D array of P(class=1); for
    multiclass it's the 2D probability matrix shaped (n_samples, n_classes).
    ``n_classes`` is optional — when omitted we infer from the unique
    values in ``y_true``. Pass it explicitly when ``y_true`` may be
    missing some classes (small val/test sets) so the dispatch is correct.
    """
    y_true_arr = np.asarray(y_true)
    y_pred_arr = np.asarray(y_pred)

    if n_classes is None:
        n_classes = int(np.unique(y_true_arr).size)

    if n_classes <= 2:
        return _binary_classification_metrics(y_true_arr, y_pred_arr, y_proba)
    return _multiclass_classification_metrics(
        y_true_arr, y_pred_arr, y_proba, n_classes,
    )


def _binary_classification_metrics(
    y_true: np.ndarray,
    y_pred: np.ndarray,
    y_proba: ArrayLike | None,
) -> dict[str, float]:
    out: dict[str, float] = {
        "accuracy": float(accuracy_score(y_true, y_pred)),
        "precision": float(precision_score(y_true, y_pred, zero_division=0)),
        "recall": float(recall_score(y_true, y_pred, zero_division=0)),
        "f1": float(f1_score(y_true, y_pred, zero_division=0)),
    }

    cm = confusion_matrix(y_true, y_pred, labels=[0, 1])
    tn, fp, fn, tp = cm.ravel()
    out.update({
        "confusion_matrix_tn": float(tn),
        "confusion_matrix_fp": float(fp),
        "confusion_matrix_fn": float(fn),
        "confusion_matrix_tp": float(tp),
    })

    unique_classes = np.unique(y_true)
    if y_proba is not None and len(unique_classes) >= 2:
        proba = np.asarray(y_proba)
        out["roc_auc"] = float(roc_auc_score(y_true, proba))
        out["log_loss"] = float(log_loss(y_true, proba, labels=[0, 1]))
    else:
        # Single class in y_true → both metrics are undefined.
        out["roc_auc"] = float("nan")
        out["log_loss"] = float("nan")

    return out


def _multiclass_classification_metrics(
    y_true: np.ndarray,
    y_pred: np.ndarray,
    y_proba: ArrayLike | None,
    n_classes: int,
) -> dict[str, float]:
    out: dict[str, float] = {
        "accuracy": float(accuracy_score(y_true, y_pred)),
        "precision_macro": float(
            precision_score(y_true, y_pred, average="macro", zero_division=0),
        ),
        "precision_weighted": float(
            precision_score(y_true, y_pred, average="weighted", zero_division=0),
        ),
        "recall_macro": float(
            recall_score(y_true, y_pred, average="macro", zero_division=0),
        ),
        "recall_weighted": float(
            recall_score(y_true, y_pred, average="weighted", zero_division=0),
        ),
        "f1_macro": float(
            f1_score(y_true, y_pred, average="macro", zero_division=0),
        ),
        "f1_weighted": float(
            f1_score(y_true, y_pred, average="weighted", zero_division=0),
        ),
    }

    if y_proba is not None and np.unique(y_true).size >= 2:
        proba_2d = np.asarray(y_proba)
        try:
            out["log_loss"] = float(
                log_loss(y_true, proba_2d, labels=list(range(n_classes))),
            )
        except ValueError:
            # Mismatched proba shape (rare). Skip rather than crash.
            out["log_loss"] = float("nan")
    else:
        out["log_loss"] = float("nan")

    out["n_classes"] = float(n_classes)
    return out


# ──────────────────────────────────────────────────────────────────
# Regression
# ──────────────────────────────────────────────────────────────────


def compute_regression_metrics(
    y_true: ArrayLike,
    y_pred: ArrayLike,
) -> dict[str, float]:
    """Flat metric dict for regression."""
    y_true_arr = np.asarray(y_true, dtype=float)
    y_pred_arr = np.asarray(y_pred, dtype=float)

    mse = float(mean_squared_error(y_true_arr, y_pred_arr))
    mae = float(mean_absolute_error(y_true_arr, y_pred_arr))
    return {
        "mse": mse,
        "rmse": math.sqrt(mse),
        "mae": mae,
        "r2": float(r2_score(y_true_arr, y_pred_arr)),
        "mape": _safe_mape(y_true_arr, y_pred_arr),
    }


def _safe_mape(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    """Mean absolute percentage error guarded against division by zero.

    Standard MAPE is ``mean(|y - y_hat| / |y|)``. Any zero in ``y`` makes
    the term infinite. We mask zero entries; if every entry is zero the
    metric is undefined → NaN.
    """
    nonzero = y_true != 0
    if not np.any(nonzero):
        return float("nan")
    return float(
        np.mean(np.abs((y_true[nonzero] - y_pred[nonzero]) / y_true[nonzero])),
    )


# ──────────────────────────────────────────────────────────────────
# Clustering (unsupervised)
# ──────────────────────────────────────────────────────────────────


def compute_clustering_metrics(
    X: ArrayLike,
    labels: ArrayLike,
    *,
    inertia: float | None = None,
) -> dict[str, float]:
    """Flat metric dict for clustering.

    Silhouette / Davies-Bouldin / Calinski-Harabasz require ≥ 2 clusters
    AND fewer clusters than samples — we skip them otherwise. ``inertia``
    is KMeans-specific; pass it through when available.
    """
    X_arr = np.asarray(X)
    labels_arr = np.asarray(labels)
    unique = np.unique(labels_arr)
    n_clusters = int(len(unique))

    out: dict[str, float] = {"n_clusters": float(n_clusters)}
    if 2 <= n_clusters < len(X_arr):
        out["silhouette"] = float(silhouette_score(X_arr, labels_arr))
        out["davies_bouldin"] = float(davies_bouldin_score(X_arr, labels_arr))
        out["calinski_harabasz"] = float(
            calinski_harabasz_score(X_arr, labels_arr),
        )
    if inertia is not None:
        out["inertia"] = float(inertia)
    return out


# ──────────────────────────────────────────────────────────────────
# Anomaly detection (unsupervised + optional labels)
# ──────────────────────────────────────────────────────────────────


def compute_anomaly_metrics(
    scores: ArrayLike,
    *,
    y_true: ArrayLike | None = None,
    contamination: float | None = None,
) -> dict[str, float]:
    """Flat metric dict for anomaly detection.

    ``scores`` follow sklearn's convention: lower = more anomalous. When
    ``y_true`` is provided (semi-supervised eval), we negate the scores
    so higher = more anomalous and compute ROC-AUC against the binary
    ground truth (1 = anomaly).
    """
    scores_arr = np.asarray(scores, dtype=float)

    out: dict[str, float] = {
        "score_mean": float(np.mean(scores_arr)),
        "score_std": float(np.std(scores_arr)),
        "score_min": float(np.min(scores_arr)),
        "score_max": float(np.max(scores_arr)),
        "score_p10": float(np.percentile(scores_arr, 10)),
        "score_p50": float(np.percentile(scores_arr, 50)),
        "score_p90": float(np.percentile(scores_arr, 90)),
    }
    if contamination is not None:
        out["contamination"] = float(contamination)
    if y_true is not None:
        try:
            out["roc_auc"] = float(roc_auc_score(np.asarray(y_true), -scores_arr))
        except ValueError:
            # Single class in y_true.
            out["roc_auc"] = float("nan")
    return out


# ──────────────────────────────────────────────────────────────────
# Helpers reused by adapters
# ──────────────────────────────────────────────────────────────────


def is_numeric_series(series: pd.Series) -> bool:
    """Whether a pandas Series holds a numeric dtype usable for regression."""
    return pd.api.types.is_numeric_dtype(series)


__all__ = [
    "compute_classification_metrics",
    "compute_regression_metrics",
    "compute_clustering_metrics",
    "compute_anomaly_metrics",
    "is_numeric_series",
]
