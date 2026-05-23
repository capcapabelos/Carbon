"""scikit-learn LogisticRegression adapter (binary + multiclass).

Reads ``C``, ``max_iter``, ``penalty``, ``solver`` from
:attr:`TrainHyperparameters.extra` with sane defaults. Auto-samples
above ``DEFAULT_MAX_ROWS`` so lbfgs doesn't blow up on 10M rows.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import LabelEncoder

from ...schemas import TrainHyperparameters
from ..auto_sample import auto_sample
from ..errors import EvalError, FitError
from ..metrics import compute_classification_metrics
from ..predict_results import ClassificationPredictResult
from ..search_spaces import sklearn_logistic_search_space as SEARCH_SPACE  # noqa: F401


@dataclass(frozen=True)
class SklearnLogisticModel:
    estimator: LogisticRegression
    label_encoder: LabelEncoder
    classes: list
    feature_names: list[str]
    sampled: bool


def fit(
    X_train: pd.DataFrame,
    y_train: pd.Series,
    X_val: pd.DataFrame,
    y_val: pd.Series,
    hyperparameters: TrainHyperparameters,
) -> SklearnLogisticModel:
    if X_train.shape[1] == 0:
        raise FitError("X_train has no columns")
    if len(X_train) == 0:
        raise FitError("X_train is empty")
    if y_train is None:
        raise FitError("LogisticRegression requires y_train (supervised)")

    feature_names = list(X_train.columns)
    X_train, y_train, sampled = auto_sample(X_train, y_train)

    encoder = LabelEncoder()
    try:
        y_train_enc = encoder.fit_transform(y_train)
    except Exception as err:  # noqa: BLE001
        raise FitError(f"label encoding failed: {err}") from err

    if len(encoder.classes_) < 2:
        raise FitError(
            f"need at least 2 classes, got {len(encoder.classes_)}",
        )

    extra = hyperparameters.extra or {}
    estimator = LogisticRegression(
        C=float(extra.get("C", 1.0)),
        max_iter=int(extra.get("max_iter", 1000)),
        penalty=str(extra.get("penalty", "l2")),
        solver=str(extra.get("solver", "lbfgs")),
        n_jobs=-1,
        random_state=42,
    )

    try:
        estimator.fit(X_train, y_train_enc)
    except Exception as err:  # noqa: BLE001
        raise FitError(f"LogisticRegression fit failed: {err}") from err

    return SklearnLogisticModel(
        estimator=estimator,
        label_encoder=encoder,
        classes=list(encoder.classes_),
        feature_names=feature_names,
        sampled=sampled,
    )


def predict(
    model: SklearnLogisticModel,
    X: pd.DataFrame,
) -> ClassificationPredictResult:
    try:
        y_pred_enc = model.estimator.predict(X)
        y_proba_2d = model.estimator.predict_proba(X)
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
    model: SklearnLogisticModel,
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


def feature_importance(model: SklearnLogisticModel) -> list[dict[str, Any]]:
    """Mean absolute coefficient across classes — a coarse "importance"
    surrogate for linear models. For binary, ``coef_`` is shape (1, n);
    for multiclass it's (n_classes, n)."""
    try:
        coef = np.asarray(model.estimator.coef_)
    except Exception as err:  # noqa: BLE001
        raise EvalError(f"coefficient extraction failed: {err}") from err

    importances = np.abs(coef).mean(axis=0)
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


Model = SklearnLogisticModel


def adopt(loaded: Any) -> SklearnLogisticModel:
    """Wrap a raw ``LogisticRegression`` into the registry's wrapper."""
    if isinstance(loaded, SklearnLogisticModel):
        return loaded
    from ._adopt_helpers import (
        ensure_or_typeerror, extract_classes, extract_feature_names, synth_label_encoder,
    )
    ensure_or_typeerror(loaded, LogisticRegression, "SklearnLogisticModel")
    classes = extract_classes(loaded)
    return SklearnLogisticModel(
        estimator=loaded,
        label_encoder=synth_label_encoder(classes),
        classes=classes,
        feature_names=extract_feature_names(loaded),
        sampled=False,  # uploads bypass our auto-sample path
    )


__all__ = [
    "Model", "SklearnLogisticModel",
    "fit", "predict", "evaluate", "feature_importance", "adopt",
]
