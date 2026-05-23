"""LightGBM regression adapter."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import lightgbm as lgb
import pandas as pd

from ...schemas import TrainHyperparameters
from ..errors import EvalError, FitError
from ..metrics import compute_regression_metrics
from ..predict_results import RegressionPredictResult
from ..search_spaces import boosting_search_space as SEARCH_SPACE  # noqa: F401


@dataclass(frozen=True)
class LightGBMRegressorModel:
    booster: lgb.LGBMRegressor
    feature_names: list[str]


def fit(
    X_train: pd.DataFrame,
    y_train: pd.Series,
    X_val: pd.DataFrame,
    y_val: pd.Series,
    hyperparameters: TrainHyperparameters,
) -> LightGBMRegressorModel:
    if X_train.shape[1] == 0:
        raise FitError("X_train has no columns")
    if len(X_train) == 0:
        raise FitError("X_train is empty")
    if len(X_val) == 0:
        raise FitError("X_val is empty")

    feature_names = list(X_train.columns)

    kwargs: dict[str, Any] = {
        "n_estimators": hyperparameters.n_estimators,
        "max_depth": hyperparameters.max_depth,
        "learning_rate": hyperparameters.learning_rate,
        "subsample": hyperparameters.subsample,
        "subsample_freq": 1,
        "colsample_bytree": hyperparameters.colsample_bytree,
        "min_child_weight": hyperparameters.min_child_weight,
        "reg_alpha": hyperparameters.reg_alpha,
        "reg_lambda": hyperparameters.reg_lambda,
        "verbose": -1,
        "n_jobs": -1,
    }

    booster = lgb.LGBMRegressor(**kwargs)

    fit_kwargs: dict[str, Any] = {"eval_set": [(X_val, y_val)]}
    if hyperparameters.early_stopping_rounds is not None:
        fit_kwargs["callbacks"] = [
            lgb.early_stopping(hyperparameters.early_stopping_rounds, verbose=False),
            lgb.log_evaluation(period=0),
        ]
    else:
        fit_kwargs["callbacks"] = [lgb.log_evaluation(period=0)]

    try:
        booster.fit(X_train, y_train, **fit_kwargs)
    except Exception as err:  # noqa: BLE001
        raise FitError(f"LightGBM regressor fit failed: {err}") from err

    return LightGBMRegressorModel(booster=booster, feature_names=feature_names)


def predict(
    model: LightGBMRegressorModel,
    X: pd.DataFrame,
) -> RegressionPredictResult:
    try:
        y_pred = model.booster.predict(X)
    except Exception as err:  # noqa: BLE001
        raise EvalError(f"prediction failed: {err}") from err
    return RegressionPredictResult(predictions=[float(v) for v in y_pred])


def evaluate(
    model: LightGBMRegressorModel,
    X: pd.DataFrame,
    y: pd.Series,
) -> dict[str, float]:
    pred = predict(model, X)
    try:
        return compute_regression_metrics(y, pred.predictions)
    except Exception as err:  # noqa: BLE001
        raise EvalError(f"metric computation failed: {err}") from err


def feature_importance(model: LightGBMRegressorModel) -> list[dict[str, Any]]:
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


Model = LightGBMRegressorModel


def adopt(loaded: Any) -> LightGBMRegressorModel:
    """Wrap a raw ``lgb.LGBMRegressor`` into the registry's wrapper."""
    if isinstance(loaded, LightGBMRegressorModel):
        return loaded
    from ._adopt_helpers import ensure_or_typeerror, extract_feature_names
    ensure_or_typeerror(loaded, lgb.LGBMRegressor, "LightGBMRegressorModel")
    return LightGBMRegressorModel(
        booster=loaded,
        feature_names=extract_feature_names(loaded),
    )


__all__ = [
    "Model", "LightGBMRegressorModel",
    "fit", "predict", "evaluate", "feature_importance", "adopt",
]
