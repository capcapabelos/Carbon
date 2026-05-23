"""KMeans clustering adapter.

Required ``extra``: ``n_clusters`` (int ≥ 2). Optional: ``init``
(default ``'k-means++'``), ``n_init`` (default ``'auto'``), ``max_iter``
(default 300). For unsupervised tasks ``y_*`` is None — the adapter
ignores it entirely.

``feature_importance`` is empty: KMeans has no per-feature importance
in the boosting/tree sense. Cluster centers are persisted on the
model object and surface in the JSON artifact rather than the metric
table (deferred to a richer metrics.json shape in a future PR).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import pandas as pd
from sklearn.cluster import KMeans

import numpy as np

from ...schemas import TrainHyperparameters
from ..auto_sample import auto_sample
from ..errors import EvalError, FitError
from ..metrics import compute_clustering_metrics
from ..predict_results import ClusteringPredictResult
from ..search_spaces import kmeans_search_space as SEARCH_SPACE  # noqa: F401


@dataclass(frozen=True)
class KMeansModel:
    estimator: KMeans
    feature_names: list[str]
    sampled: bool


def fit(
    X_train: pd.DataFrame,
    y_train: pd.Series | None,
    X_val: pd.DataFrame,
    y_val: pd.Series | None,
    hyperparameters: TrainHyperparameters,
) -> KMeansModel:
    if X_train.shape[1] == 0:
        raise FitError("X_train has no columns")
    if len(X_train) == 0:
        raise FitError("X_train is empty")

    feature_names = list(X_train.columns)
    X_train, _, sampled = auto_sample(X_train, None)

    extra = hyperparameters.extra or {}
    n_clusters = extra.get("n_clusters")
    if n_clusters is None:
        raise FitError(
            "KMeans requires hyperparameters.extra['n_clusters'] (≥ 2)",
        )
    try:
        n_clusters_int = int(n_clusters)
    except (TypeError, ValueError) as err:
        raise FitError(f"invalid n_clusters value: {n_clusters!r}") from err
    if n_clusters_int < 2:
        raise FitError(f"n_clusters must be ≥ 2, got {n_clusters_int}")
    if n_clusters_int >= len(X_train):
        raise FitError(
            f"n_clusters={n_clusters_int} ≥ len(X_train)={len(X_train)}",
        )

    estimator = KMeans(
        n_clusters=n_clusters_int,
        init=str(extra.get("init", "k-means++")),
        n_init=extra.get("n_init", "auto"),
        max_iter=int(extra.get("max_iter", 300)),
        random_state=42,
    )

    try:
        estimator.fit(X_train)
    except Exception as err:  # noqa: BLE001
        raise FitError(f"KMeans fit failed: {err}") from err

    return KMeansModel(
        estimator=estimator,
        feature_names=feature_names,
        sampled=sampled,
    )


def predict(
    model: KMeansModel,
    X: pd.DataFrame,
) -> ClusteringPredictResult:
    """Assign each row of ``X`` to a cluster id."""
    try:
        labels = model.estimator.predict(X)
    except Exception as err:  # noqa: BLE001
        raise EvalError(f"cluster assignment failed: {err}") from err
    return ClusteringPredictResult(clusters=[int(c) for c in labels])


def evaluate(
    model: KMeansModel,
    X: pd.DataFrame,
    y: pd.Series | None = None,
) -> dict[str, float]:
    """Compute clustering metrics on ``X`` using the trained model's
    cluster assignments. ``y`` is unused and may be None."""
    pred = predict(model, X)
    try:
        return compute_clustering_metrics(
            X.values,
            np.asarray(pred.clusters),
            inertia=float(model.estimator.inertia_),
        )
    except Exception as err:  # noqa: BLE001
        raise EvalError(f"metric computation failed: {err}") from err


def feature_importance(model: KMeansModel) -> list[dict[str, Any]]:
    # KMeans has no per-feature importance. Return empty so the
    # orchestrator still writes a valid (empty) feature_importance.json.
    return []


Model = KMeansModel


def adopt(loaded: Any) -> KMeansModel:
    """Wrap a raw ``KMeans`` into the registry's wrapper."""
    if isinstance(loaded, KMeansModel):
        return loaded
    from ._adopt_helpers import ensure_or_typeerror, extract_feature_names
    ensure_or_typeerror(loaded, KMeans, "KMeansModel")
    return KMeansModel(
        estimator=loaded,
        feature_names=extract_feature_names(loaded),
        sampled=False,
    )


__all__ = [
    "Model", "KMeansModel",
    "fit", "predict", "evaluate", "feature_importance", "adopt",
]
