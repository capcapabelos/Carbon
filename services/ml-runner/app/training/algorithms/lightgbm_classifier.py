"""LightGBM classifier adapter (binary + multiclass).

Mirrors :mod:`xgboost_classifier`: LabelEncoder-wrapped model so we can
round-trip arbitrary label types at inference. LightGBM's sklearn API
uses identical hyperparameter names for the boosting fields we expose,
so :class:`TrainHyperparameters` translates 1:1.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.preprocessing import LabelEncoder

from ...schemas import TrainHyperparameters
from ..errors import EvalError, FitError
from ..metrics import compute_classification_metrics
from ..predict_results import ClassificationPredictResult
from ..search_spaces import boosting_search_space as SEARCH_SPACE  # noqa: F401


@dataclass(frozen=True)
class LightGBMClassifierModel:
    booster: lgb.LGBMClassifier
    label_encoder: LabelEncoder
    classes: list
    feature_names: list[str]


def fit(
    X_train: pd.DataFrame,
    y_train: pd.Series,
    X_val: pd.DataFrame,
    y_val: pd.Series,
    hyperparameters: TrainHyperparameters,
) -> LightGBMClassifierModel:
    if X_train.shape[1] == 0:
        raise FitError("X_train has no columns")
    if len(X_train) == 0:
        raise FitError("X_train is empty")
    if len(X_val) == 0:
        raise FitError("X_val is empty")

    feature_names = list(X_train.columns)

    encoder = LabelEncoder()
    try:
        y_train_enc = encoder.fit_transform(y_train)
        y_val_enc = encoder.transform(y_val)
    except Exception as err:  # noqa: BLE001
        raise FitError(f"label encoding failed: {err}") from err

    if len(encoder.classes_) < 2:
        raise FitError(
            f"need at least 2 classes, got {len(encoder.classes_)}: "
            f"{list(encoder.classes_)!r}",
        )

    kwargs: dict[str, Any] = {
        "n_estimators": hyperparameters.n_estimators,
        "max_depth": hyperparameters.max_depth,
        "learning_rate": hyperparameters.learning_rate,
        "subsample": hyperparameters.subsample,
        # subsample takes effect only when bagging_freq > 0 in LightGBM.
        "subsample_freq": 1,
        "colsample_bytree": hyperparameters.colsample_bytree,
        "min_child_weight": hyperparameters.min_child_weight,
        "reg_alpha": hyperparameters.reg_alpha,
        "reg_lambda": hyperparameters.reg_lambda,
        "verbose": -1,
        "n_jobs": -1,
    }

    booster = lgb.LGBMClassifier(**kwargs)

    fit_kwargs: dict[str, Any] = {
        "eval_set": [(X_val, y_val_enc)],
    }
    if hyperparameters.early_stopping_rounds is not None:
        # LightGBM 4.x moved early stopping to a callback.
        fit_kwargs["callbacks"] = [
            lgb.early_stopping(hyperparameters.early_stopping_rounds, verbose=False),
            lgb.log_evaluation(period=0),
        ]
    else:
        fit_kwargs["callbacks"] = [lgb.log_evaluation(period=0)]

    try:
        booster.fit(X_train, y_train_enc, **fit_kwargs)
    except Exception as err:  # noqa: BLE001
        raise FitError(f"LightGBM fit failed: {err}") from err

    return LightGBMClassifierModel(
        booster=booster,
        label_encoder=encoder,
        classes=list(encoder.classes_),
        feature_names=feature_names,
    )


def predict(
    model: LightGBMClassifierModel,
    X: pd.DataFrame,
) -> ClassificationPredictResult:
    try:
        y_pred_enc = model.booster.predict(X)
        y_proba_2d = model.booster.predict_proba(X)
    except Exception as err:  # noqa: BLE001
        raise EvalError(f"prediction failed: {err}") from err

    # See catboost_classifier.predict() for the dual-path rationale.
    try:
        y_pred_decoded = model.label_encoder.inverse_transform(y_pred_enc)
        predictions = y_pred_decoded.tolist()
    except (ValueError, TypeError):
        predictions = (
            y_pred_enc.tolist() if hasattr(y_pred_enc, 'tolist') else list(y_pred_enc)
        )
    return ClassificationPredictResult(
        predictions=predictions,
        probabilities=y_proba_2d.tolist(),
        classes=[c.item() if hasattr(c, "item") else c for c in model.classes],
    )


def evaluate(
    model: LightGBMClassifierModel,
    X: pd.DataFrame,
    y: pd.Series,
) -> dict[str, float]:
    pred = predict(model, X)
    try:
        y_enc = model.label_encoder.transform(y)
        y_pred_enc = model.label_encoder.transform(pred.predictions)
    except Exception as err:  # noqa: BLE001
        raise EvalError(f"label encoding failed: {err}") from err

    try:
        n_classes = len(model.label_encoder.classes_)
        proba = np.asarray(pred.probabilities)
        y_proba_for_metric = proba[:, 1] if n_classes == 2 else proba
        return compute_classification_metrics(
            y_enc, y_pred_enc,
            y_proba=y_proba_for_metric,
            n_classes=n_classes,
        )
    except Exception as err:  # noqa: BLE001
        raise EvalError(f"metric computation failed: {err}") from err


def feature_importance(model: LightGBMClassifierModel) -> list[dict[str, Any]]:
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


Model = LightGBMClassifierModel


def adopt(loaded: Any) -> LightGBMClassifierModel:
    """Wrap a raw ``lgb.LGBMClassifier`` into the registry's wrapper."""
    if isinstance(loaded, LightGBMClassifierModel):
        return loaded
    from ._adopt_helpers import (
        ensure_or_typeerror, extract_classes, extract_feature_names, synth_label_encoder,
    )
    ensure_or_typeerror(loaded, lgb.LGBMClassifier, "LightGBMClassifierModel")
    classes = extract_classes(loaded)
    return LightGBMClassifierModel(
        booster=loaded,
        label_encoder=synth_label_encoder(classes),
        classes=classes,
        feature_names=extract_feature_names(loaded),
    )


__all__ = [
    "Model", "LightGBMClassifierModel",
    "fit", "predict", "evaluate", "feature_importance", "adopt",
]
