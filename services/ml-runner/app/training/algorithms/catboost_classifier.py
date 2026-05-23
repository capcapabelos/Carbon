"""CatBoost classifier adapter (binary + multiclass).

CatBoost uses different hyperparameter names than XGBoost / LightGBM:
``iterations`` ↔ n_estimators, ``depth`` ↔ max_depth, ``l2_leaf_reg``
↔ reg_lambda, ``rsm`` ↔ colsample_bytree. We translate the shared
:class:`TrainHyperparameters` shape to CatBoost names; fields that
have no CatBoost equivalent (``reg_alpha``, ``min_child_weight``) are
ignored — CatBoost has its own L1 + leaf-min-data analogues with
different semantics.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
import pandas as pd
from catboost import CatBoostClassifier
from sklearn.preprocessing import LabelEncoder

from ...schemas import TrainHyperparameters
from ..errors import EvalError, FitError
from ..metrics import compute_classification_metrics
from ..predict_results import ClassificationPredictResult
from ..search_spaces import boosting_search_space as SEARCH_SPACE  # noqa: F401


@dataclass(frozen=True)
class CatBoostClassifierModel:
    booster: CatBoostClassifier
    label_encoder: LabelEncoder
    classes: list
    feature_names: list[str]


def fit(
    X_train: pd.DataFrame,
    y_train: pd.Series,
    X_val: pd.DataFrame,
    y_val: pd.Series,
    hyperparameters: TrainHyperparameters,
) -> CatBoostClassifierModel:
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
        "iterations": hyperparameters.n_estimators,
        "depth": min(hyperparameters.max_depth, 16),  # CatBoost caps depth at 16
        "learning_rate": hyperparameters.learning_rate,
        "subsample": hyperparameters.subsample,
        "rsm": hyperparameters.colsample_bytree,
        "l2_leaf_reg": hyperparameters.reg_lambda,
        "bootstrap_type": "Bernoulli",  # required to enable subsample
        "verbose": False,
        "allow_writing_files": False,  # don't dump catboost_info/ to cwd
        "thread_count": -1,
    }
    if hyperparameters.early_stopping_rounds is not None:
        kwargs["early_stopping_rounds"] = hyperparameters.early_stopping_rounds

    booster = CatBoostClassifier(**kwargs)

    try:
        booster.fit(
            X_train,
            y_train_enc,
            eval_set=(X_val, y_val_enc),
            verbose=False,
        )
    except Exception as err:  # noqa: BLE001
        raise FitError(f"CatBoost fit failed: {err}") from err

    return CatBoostClassifierModel(
        booster=booster,
        label_encoder=encoder,
        classes=list(encoder.classes_),
        feature_names=feature_names,
    )


def predict(
    model: CatBoostClassifierModel,
    X: pd.DataFrame,
) -> ClassificationPredictResult:
    try:
        # CatBoost returns 2D shape (n, 1) for classifier predict.
        raw_pred = model.booster.predict(X)
        y_proba_2d = model.booster.predict_proba(X)
    except Exception as err:  # noqa: BLE001
        raise EvalError(f"prediction failed: {err}") from err

    flat = raw_pred.ravel() if hasattr(raw_pred, 'ravel') else np.asarray(raw_pred).ravel()

    # Two flows depending on how the model landed in the cache:
    #
    #   A) Internal training (`fit`) encodes labels with LabelEncoder
    #      before training, so the booster returns encoded ints. We
    #      cast to int and inverse_transform to recover original labels.
    #
    #   B) Upload via `adopt()` — booster was trained on the user's
    #      raw labels (strings, ints, whatever) and `.predict()` returns
    #      those labels verbatim. The synthesised encoder is built from
    #      `loaded.classes_`, so inverse_transform on raw labels would
    #      fail with "y contains previously unseen labels". Detect this
    #      by trying the int-cast path first and falling back to raw on
    #      ValueError/TypeError.
    try:
        y_pred_enc = flat.astype(int)
        decoded = model.label_encoder.inverse_transform(y_pred_enc)
        predictions = decoded.tolist()
    except (ValueError, TypeError):
        predictions = flat.tolist()

    return ClassificationPredictResult(
        predictions=predictions,
        probabilities=y_proba_2d.tolist(),
        classes=[c.item() if hasattr(c, "item") else c for c in model.classes],
    )


def evaluate(
    model: CatBoostClassifierModel,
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


def feature_importance(model: CatBoostClassifierModel) -> list[dict[str, Any]]:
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


Model = CatBoostClassifierModel


def adopt(loaded: Any) -> CatBoostClassifierModel:
    """Wrap a raw `CatBoostClassifier` (or pass-through an already-wrapped
    Model) so the serving cache can serve user-uploaded `.pkl` files.

    Internal training stores `CatBoostClassifierModel(booster, encoder,
    classes, feature_names)`; uploaded artifacts are typically the raw
    library class (`CatBoostClassifier`) that the user pickled directly
    after `model.fit(X, y)`. Synthesises the missing pieces from the
    booster's own attributes so `predict()` works in both cases.
    """
    if isinstance(loaded, CatBoostClassifierModel):
        return loaded
    if not isinstance(loaded, CatBoostClassifier):
        raise TypeError(
            f"cannot adopt {type(loaded).__name__} as CatBoostClassifierModel — "
            f"expected CatBoostClassifier",
        )

    raw_classes = list(getattr(loaded, 'classes_', []) or [])
    encoder = LabelEncoder()
    if raw_classes:
        encoder.classes_ = np.asarray(raw_classes)

    feat_names = list(getattr(loaded, 'feature_names_', []) or [])

    return CatBoostClassifierModel(
        booster=loaded,
        label_encoder=encoder,
        classes=raw_classes,
        feature_names=feat_names,
    )


__all__ = [
    "Model", "CatBoostClassifierModel",
    "fit", "predict", "evaluate", "feature_importance", "adopt",
]
