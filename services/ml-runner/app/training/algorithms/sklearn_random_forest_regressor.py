"""scikit-learn RandomForestRegressor adapter."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import pandas as pd
from sklearn.ensemble import RandomForestRegressor

from ...schemas import TrainHyperparameters
from ..auto_sample import auto_sample
from ..errors import EvalError, FitError
from ..metrics import compute_regression_metrics
from ..predict_results import RegressionPredictResult
from ..search_spaces import sklearn_random_forest_search_space as SEARCH_SPACE  # noqa: F401


@dataclass(frozen=True)
class SklearnRandomForestRegressorModel:
    estimator: RandomForestRegressor
    feature_names: list[str]
    sampled: bool


def fit(
    X_train: pd.DataFrame,
    y_train: pd.Series,
    X_val: pd.DataFrame,
    y_val: pd.Series,
    hyperparameters: TrainHyperparameters,
) -> SklearnRandomForestRegressorModel:
    if X_train.shape[1] == 0:
        raise FitError("X_train has no columns")
    if len(X_train) == 0:
        raise FitError("X_train is empty")
    if y_train is None:
        raise FitError("RandomForestRegressor requires y_train (supervised)")

    feature_names = list(X_train.columns)
    X_train, y_train, sampled = auto_sample(X_train, y_train)

    extra = hyperparameters.extra or {}
    estimator = RandomForestRegressor(
        n_estimators=hyperparameters.n_estimators,
        max_depth=hyperparameters.max_depth,
        min_samples_split=int(extra.get("min_samples_split", 2)),
        min_samples_leaf=int(extra.get("min_samples_leaf", 1)),
        max_features=extra.get("max_features", 1.0),
        n_jobs=-1,
        random_state=42,
    )

    try:
        estimator.fit(X_train, y_train)
    except Exception as err:  # noqa: BLE001
        raise FitError(f"RandomForestRegressor fit failed: {err}") from err

    return SklearnRandomForestRegressorModel(
        estimator=estimator,
        feature_names=feature_names,
        sampled=sampled,
    )


def predict(
    model: SklearnRandomForestRegressorModel,
    X: pd.DataFrame,
) -> RegressionPredictResult:
    try:
        y_pred = model.estimator.predict(X)
    except Exception as err:  # noqa: BLE001
        raise EvalError(f"prediction failed: {err}") from err
    return RegressionPredictResult(predictions=[float(v) for v in y_pred])


def evaluate(
    model: SklearnRandomForestRegressorModel,
    X: pd.DataFrame,
    y: pd.Series,
) -> dict[str, float]:
    pred = predict(model, X)
    try:
        return compute_regression_metrics(y, pred.predictions)
    except Exception as err:  # noqa: BLE001
        raise EvalError(f"metric computation failed: {err}") from err


def feature_importance(
    model: SklearnRandomForestRegressorModel,
) -> list[dict[str, Any]]:
    try:
        importances = model.estimator.feature_importances_
    except Exception as err:  # noqa: BLE001
        raise EvalError(f"importance extraction failed: {err}") from err
    if len(importances) != len(model.feature_names):
        raise EvalError(
            f"importance length mismatch: got {len(importances)} for "
            f"{len(model.feature_names)} features",
        )
    pairs = sorted(
        zip(model.feature_names, importances),
        key=lambda pair: -float(pair[1]),
    )
    return [
        {"feature": name, "importance": float(imp), "rank": rank}
        for rank, (name, imp) in enumerate(pairs, start=1)
    ]


Model = SklearnRandomForestRegressorModel


def adopt(loaded: Any) -> SklearnRandomForestRegressorModel:
    """Wrap a raw ``RandomForestRegressor`` into the registry's wrapper."""
    if isinstance(loaded, SklearnRandomForestRegressorModel):
        return loaded
    from ._adopt_helpers import ensure_or_typeerror, extract_feature_names
    ensure_or_typeerror(loaded, RandomForestRegressor, "SklearnRandomForestRegressorModel")
    return SklearnRandomForestRegressorModel(
        estimator=loaded,
        feature_names=extract_feature_names(loaded),
        sampled=False,
    )


__all__ = [
    "Model",
    "SklearnRandomForestRegressorModel",
    "fit",
    "predict",
    "evaluate",
    "feature_importance",
    "adopt",
]
