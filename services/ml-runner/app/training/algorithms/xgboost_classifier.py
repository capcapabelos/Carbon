"""XGBoost classifier adapter (binary + multiclass).

Stateless module: each call to :func:`fit` produces a fresh
:class:`XGBoostClassifierModel` (booster + label encoder + metadata).
The /train router (PR4.3.6) and HPO loop (PR4.3.7) call ``fit`` and
``evaluate`` directly; persistence (PR4.3.4) joblib-dumps the whole
:class:`XGBoostClassifierModel`.

Multiclass support (PR4.5.2): XGBClassifier auto-detects the number
of classes from ``y`` and switches to ``multi:softprob`` internally —
we keep the adapter free of explicit objective/eval_metric overrides
so binary and multiclass use the same code path.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import pandas as pd
from sklearn.preprocessing import LabelEncoder
from xgboost import XGBClassifier

import numpy as np

from ...schemas import TrainHyperparameters
from ..errors import EvalError, FitError
from ..metrics import compute_classification_metrics
from ..predict_results import ClassificationPredictResult
from ..search_spaces import boosting_search_space as SEARCH_SPACE  # noqa: F401  re-exported for HPO


@dataclass(frozen=True)
class XGBoostClassifierModel:
    """Trained XGBoost classifier + label encoder + metadata.

    Persisted as a single joblib file; the encoder + ``classes`` field
    let inference (PR6) round-trip arbitrary binary label types
    (strings, ints, bools).
    """

    booster: XGBClassifier
    label_encoder: LabelEncoder
    classes: list
    feature_names: list[str]


# ──────────────────────────────────────────────────────────────────
# Fit
# ──────────────────────────────────────────────────────────────────


def fit(
    X_train: pd.DataFrame,
    y_train: pd.Series,
    X_val: pd.DataFrame,
    y_val: pd.Series,
    hyperparameters: TrainHyperparameters,
) -> XGBoostClassifierModel:
    """Train an XGBoost classifier with early stopping on val.

    Supports binary AND multiclass — XGBClassifier infers the
    objective from the encoded ``y`` (binary:logistic for 2 classes,
    multi:softprob for ≥3).
    """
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
        "colsample_bytree": hyperparameters.colsample_bytree,
        "min_child_weight": hyperparameters.min_child_weight,
        "reg_alpha": hyperparameters.reg_alpha,
        "reg_lambda": hyperparameters.reg_lambda,
        # ``hist`` is the fastest tree method on tabular data; it's also
        # what xgboost's docs recommend as the new default.
        "tree_method": "hist",
        "verbosity": 0,
        "n_jobs": -1,
    }
    if hyperparameters.early_stopping_rounds is not None:
        kwargs["early_stopping_rounds"] = hyperparameters.early_stopping_rounds

    booster = XGBClassifier(**kwargs)

    try:
        booster.fit(
            X_train,
            y_train_enc,
            eval_set=[(X_val, y_val_enc)],
            verbose=False,
        )
    except Exception as err:  # noqa: BLE001
        raise FitError(f"XGBoost fit failed: {err}") from err

    return XGBoostClassifierModel(
        booster=booster,
        label_encoder=encoder,
        classes=list(encoder.classes_),
        feature_names=feature_names,
    )


# ──────────────────────────────────────────────────────────────────
# Predict
# ──────────────────────────────────────────────────────────────────


def predict(
    model: XGBoostClassifierModel,
    X: pd.DataFrame,
) -> ClassificationPredictResult:
    """Inference: returns decoded class labels + per-class probabilities.

    The serving router (PR6.4) consumes this directly; ``evaluate``
    re-encodes the predictions to compute metrics.
    """
    try:
        y_pred_enc = model.booster.predict(X)
        y_proba_2d = model.booster.predict_proba(X)
    except Exception as err:  # noqa: BLE001
        raise EvalError(f"prediction failed: {err}") from err

    # See catboost_classifier.predict() for the two-mode rationale:
    # internal training encoded labels (inverse_transform works), uploads
    # via adopt() use a synthesised encoder where booster predictions are
    # already decoded — fall back to raw on ValueError/TypeError.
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


# ──────────────────────────────────────────────────────────────────
# Evaluate
# ──────────────────────────────────────────────────────────────────


def evaluate(
    model: XGBoostClassifierModel,
    X: pd.DataFrame,
    y: pd.Series,
) -> dict[str, float]:
    """Compute classification metrics via :func:`compute_classification_metrics`.

    Re-uses :func:`predict` so the predict path is the single source of
    truth for inference. Re-encoding the decoded predictions is O(n) and
    cheap compared to the booster call.
    """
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
            y_enc,
            y_pred_enc,
            y_proba=y_proba_for_metric,
            n_classes=n_classes,
        )
    except Exception as err:  # noqa: BLE001
        raise EvalError(f"metric computation failed: {err}") from err


# ──────────────────────────────────────────────────────────────────
# Feature importance
# ──────────────────────────────────────────────────────────────────


def feature_importance(model: XGBoostClassifierModel) -> list[dict[str, Any]]:
    """Extract feature importances sorted descending. Each entry:
    ``{"feature": name, "importance": float, "rank": int}`` (rank starts at 1)."""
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


# Module-level alias for the persisted model class. PR6.2's generic
# ``load_model(expected_class=...)`` discovers it via ``mod.Model``.
Model = XGBoostClassifierModel


def adopt(loaded: Any) -> XGBoostClassifierModel:
    """Wrap a raw ``XGBClassifier`` into the registry's wrapper."""
    if isinstance(loaded, XGBoostClassifierModel):
        return loaded
    from ._adopt_helpers import (
        ensure_or_typeerror, extract_classes, extract_feature_names, synth_label_encoder,
    )
    ensure_or_typeerror(loaded, XGBClassifier, "XGBoostClassifierModel")
    classes = extract_classes(loaded)
    return XGBoostClassifierModel(
        booster=loaded,
        label_encoder=synth_label_encoder(classes),
        classes=classes,
        feature_names=extract_feature_names(loaded),
    )


__all__ = [
    "Model",
    "XGBoostClassifierModel",
    "fit",
    "predict",
    "evaluate",
    "feature_importance",
    "adopt",
]
