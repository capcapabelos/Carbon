"""CatBoost regression adapter."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import pandas as pd
from catboost import CatBoostRegressor

from ...schemas import TrainHyperparameters
from ..errors import EvalError, FitError
from ..metrics import compute_regression_metrics
from ..predict_results import RegressionPredictResult
from ..search_spaces import boosting_search_space as SEARCH_SPACE  # noqa: F401


@dataclass(frozen=True)
class CatBoostRegressorModel:
    booster: CatBoostRegressor
    feature_names: list[str]


def fit(
    X_train: pd.DataFrame,
    y_train: pd.Series,
    X_val: pd.DataFrame,
    y_val: pd.Series,
    hyperparameters: TrainHyperparameters,
) -> CatBoostRegressorModel:
    if X_train.shape[1] == 0:
        raise FitError("X_train has no columns")
    if len(X_train) == 0:
        raise FitError("X_train is empty")
    if len(X_val) == 0:
        raise FitError("X_val is empty")

    feature_names = list(X_train.columns)

    kwargs: dict[str, Any] = {
        "iterations": hyperparameters.n_estimators,
        "depth": min(hyperparameters.max_depth, 16),
        "learning_rate": hyperparameters.learning_rate,
        "subsample": hyperparameters.subsample,
        "rsm": hyperparameters.colsample_bytree,
        "l2_leaf_reg": hyperparameters.reg_lambda,
        "bootstrap_type": "Bernoulli",
        "loss_function": "RMSE",
        "verbose": False,
        "allow_writing_files": False,
        "thread_count": -1,
    }
    if hyperparameters.early_stopping_rounds is not None:
        kwargs["early_stopping_rounds"] = hyperparameters.early_stopping_rounds

    booster = CatBoostRegressor(**kwargs)
    try:
        booster.fit(
            X_train, y_train,
            eval_set=(X_val, y_val),
            verbose=False,
        )
    except Exception as err:  # noqa: BLE001
        raise FitError(f"CatBoost regressor fit failed: {err}") from err

    return CatBoostRegressorModel(booster=booster, feature_names=feature_names)


def predict(
    model: CatBoostRegressorModel,
    X: pd.DataFrame,
) -> RegressionPredictResult:
    try:
        y_pred = model.booster.predict(X)
    except Exception as err:  # noqa: BLE001
        raise EvalError(f"prediction failed: {err}") from err
    return RegressionPredictResult(predictions=[float(v) for v in y_pred])


def evaluate(
    model: CatBoostRegressorModel,
    X: pd.DataFrame,
    y: pd.Series,
) -> dict[str, float]:
    pred = predict(model, X)
    try:
        return compute_regression_metrics(y, pred.predictions)
    except Exception as err:  # noqa: BLE001
        raise EvalError(f"metric computation failed: {err}") from err


def feature_importance(model: CatBoostRegressorModel) -> list[dict[str, Any]]:
    try:
        importances = model.booster.feature_importances_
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


Model = CatBoostRegressorModel


def adopt(loaded: Any) -> CatBoostRegressorModel:
    """Wrap a raw ``CatBoostRegressor`` into the registry's wrapper."""
    if isinstance(loaded, CatBoostRegressorModel):
        return loaded
    from ._adopt_helpers import ensure_or_typeerror, extract_feature_names
    ensure_or_typeerror(loaded, CatBoostRegressor, "CatBoostRegressorModel")
    return CatBoostRegressorModel(
        booster=loaded,
        feature_names=extract_feature_names(loaded),
    )


__all__ = [
    "Model", "CatBoostRegressorModel",
    "fit", "predict", "evaluate", "feature_importance", "adopt",
]
