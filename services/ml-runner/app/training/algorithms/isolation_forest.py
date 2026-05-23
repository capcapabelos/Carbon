"""IsolationForest anomaly-detection adapter.

Optional ``extra`` keys: ``contamination`` (default ``'auto'``),
``n_estimators`` (falls back to :attr:`TrainHyperparameters.n_estimators`),
``max_samples`` (default ``'auto'``).

``y_train`` is ignored (unsupervised). When ``y`` is provided to
``evaluate`` it's interpreted as semi-supervised ground truth
(1 = anomaly) and contributes a ROC-AUC metric.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest

from ...schemas import TrainHyperparameters
from ..auto_sample import auto_sample
from ..errors import EvalError, FitError
from ..metrics import compute_anomaly_metrics
from ..predict_results import AnomalyPredictResult
from ..search_spaces import isolation_forest_search_space as SEARCH_SPACE  # noqa: F401


@dataclass(frozen=True)
class IsolationForestModel:
    estimator: IsolationForest
    feature_names: list[str]
    contamination: Any  # 'auto' or float — kept opaque for serialization
    sampled: bool


def fit(
    X_train: pd.DataFrame,
    y_train: pd.Series | None,
    X_val: pd.DataFrame,
    y_val: pd.Series | None,
    hyperparameters: TrainHyperparameters,
) -> IsolationForestModel:
    if X_train.shape[1] == 0:
        raise FitError("X_train has no columns")
    if len(X_train) == 0:
        raise FitError("X_train is empty")

    feature_names = list(X_train.columns)
    X_train, _, sampled = auto_sample(X_train, None)

    extra = hyperparameters.extra or {}
    contamination = extra.get("contamination", "auto")
    if isinstance(contamination, (int, float)):
        if not (0.0 < float(contamination) <= 0.5):
            raise FitError(
                f"contamination must be in (0, 0.5] when numeric, got {contamination}",
            )

    estimator = IsolationForest(
        n_estimators=int(extra.get("n_estimators", hyperparameters.n_estimators)),
        max_samples=extra.get("max_samples", "auto"),
        contamination=contamination,
        n_jobs=-1,
        random_state=42,
    )

    try:
        estimator.fit(X_train)
    except Exception as err:  # noqa: BLE001
        raise FitError(f"IsolationForest fit failed: {err}") from err

    return IsolationForestModel(
        estimator=estimator,
        feature_names=feature_names,
        contamination=contamination,
        sampled=sampled,
    )


def predict(
    model: IsolationForestModel,
    X: pd.DataFrame,
) -> AnomalyPredictResult:
    """Return per-row anomaly scores + binary is_anomaly call.

    Score convention is *flipped* from sklearn: ``anomaly_scores`` here
    follow ``higher = more anomalous`` so callers don't need to know
    sklearn's sign trick. ``is_anomaly`` mirrors the estimator's own
    decision (``predict()`` returns 1 for inlier, -1 for outlier).
    """
    try:
        # score_samples: higher = more normal; lower = more anomalous.
        # Negate so the public payload matches the dataclass contract.
        sklearn_scores = model.estimator.score_samples(X)
        is_outlier = model.estimator.predict(X)
    except Exception as err:  # noqa: BLE001
        raise EvalError(f"score computation failed: {err}") from err

    return AnomalyPredictResult(
        anomaly_scores=[float(-s) for s in sklearn_scores],
        is_anomaly=[bool(int(v) == -1) for v in is_outlier],
    )


def evaluate(
    model: IsolationForestModel,
    X: pd.DataFrame,
    y: pd.Series | None = None,
) -> dict[str, float]:
    pred = predict(model, X)
    # compute_anomaly_metrics expects sklearn-convention scores
    # (lower = more anomalous), so flip back from the public payload.
    sklearn_scores = -np.asarray(pred.anomaly_scores)

    try:
        contamination_arg = (
            float(model.contamination)
            if isinstance(model.contamination, (int, float))
            else None
        )
        return compute_anomaly_metrics(
            sklearn_scores,
            y_true=y if y is not None else None,
            contamination=contamination_arg,
        )
    except Exception as err:  # noqa: BLE001
        raise EvalError(f"metric computation failed: {err}") from err


def feature_importance(model: IsolationForestModel) -> list[dict[str, Any]]:
    # IsolationForest doesn't expose per-feature importance directly.
    # Return empty so the artifact pipeline still produces a valid file.
    return []


Model = IsolationForestModel


def adopt(loaded: Any) -> IsolationForestModel:
    """Wrap a raw ``IsolationForest`` into the registry's wrapper."""
    if isinstance(loaded, IsolationForestModel):
        return loaded
    from ._adopt_helpers import ensure_or_typeerror, extract_feature_names
    ensure_or_typeerror(loaded, IsolationForest, "IsolationForestModel")
    return IsolationForestModel(
        estimator=loaded,
        feature_names=extract_feature_names(loaded),
        contamination=getattr(loaded, 'contamination', 'auto'),
        sampled=False,
    )


__all__ = [
    "Model", "IsolationForestModel",
    "fit", "predict", "evaluate", "feature_importance", "adopt",
]
