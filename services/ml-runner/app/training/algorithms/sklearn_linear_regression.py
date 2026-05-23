"""scikit-learn LinearRegression adapter.

Closed-form solution — no hyperparameters to tune. Auto-samples above
``DEFAULT_MAX_ROWS`` to keep the normal-equation solve tractable.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
import pandas as pd
from sklearn.linear_model import LinearRegression

from ...schemas import TrainHyperparameters
from ..auto_sample import auto_sample
from ..errors import EvalError, FitError
from ..metrics import compute_regression_metrics
from ..predict_results import RegressionPredictResult


@dataclass(frozen=True)
class SklearnLinearRegressionModel:
    estimator: LinearRegression
    feature_names: list[str]
    sampled: bool


def fit(
    X_train: pd.DataFrame,
    y_train: pd.Series,
    X_val: pd.DataFrame,
    y_val: pd.Series,
    hyperparameters: TrainHyperparameters,
) -> SklearnLinearRegressionModel:
    if X_train.shape[1] == 0:
        raise FitError("X_train has no columns")
    if len(X_train) == 0:
        raise FitError("X_train is empty")
    if y_train is None:
        raise FitError("LinearRegression requires y_train (supervised)")

    feature_names = list(X_train.columns)
    X_train, y_train, sampled = auto_sample(X_train, y_train)

    estimator = LinearRegression(n_jobs=-1)
    try:
        estimator.fit(X_train, y_train)
    except Exception as err:  # noqa: BLE001
        raise FitError(f"LinearRegression fit failed: {err}") from err

    return SklearnLinearRegressionModel(
        estimator=estimator,
        feature_names=feature_names,
        sampled=sampled,
    )


def predict(
    model: SklearnLinearRegressionModel,
    X: pd.DataFrame,
) -> RegressionPredictResult:
    try:
        y_pred = model.estimator.predict(X)
    except Exception as err:  # noqa: BLE001
        raise EvalError(f"prediction failed: {err}") from err
    return RegressionPredictResult(predictions=[float(v) for v in y_pred])


def evaluate(
    model: SklearnLinearRegressionModel,
    X: pd.DataFrame,
    y: pd.Series,
) -> dict[str, float]:
    pred = predict(model, X)
    try:
        return compute_regression_metrics(y, pred.predictions)
    except Exception as err:  # noqa: BLE001
        raise EvalError(f"metric computation failed: {err}") from err


def feature_importance(
    model: SklearnLinearRegressionModel,
) -> list[dict[str, Any]]:
    try:
        coef = np.asarray(model.estimator.coef_)
    except Exception as err:  # noqa: BLE001
        raise EvalError(f"coefficient extraction failed: {err}") from err

    importances = np.abs(coef.flatten())
    pairs = sorted(
        zip(model.feature_names, importances),
        key=lambda pair: -float(pair[1]),
    )
    return [
        {"feature": name, "importance": float(imp), "rank": rank}
        for rank, (name, imp) in enumerate(pairs, start=1)
    ]


Model = SklearnLinearRegressionModel


def adopt(loaded: Any) -> SklearnLinearRegressionModel:
    """Wrap a raw ``LinearRegression`` into the registry's wrapper."""
    if isinstance(loaded, SklearnLinearRegressionModel):
        return loaded
    from ._adopt_helpers import ensure_or_typeerror, extract_feature_names
    ensure_or_typeerror(loaded, LinearRegression, "SklearnLinearRegressionModel")
    return SklearnLinearRegressionModel(
        estimator=loaded,
        feature_names=extract_feature_names(loaded),
        sampled=False,
    )


__all__ = [
    "Model",
    "SklearnLinearRegressionModel",
    "fit",
    "predict",
    "evaluate",
    "feature_importance",
    "adopt",
]
