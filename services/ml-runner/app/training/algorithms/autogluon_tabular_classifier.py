"""AutoGluon tabular classifier adapter (binary + multiclass).

Bridges the Node Trainer (wizard-driven `TabularTrainer`) and the
serving stack. The training side produces a tar.gz of a saved
:class:`autogluon.tabular.TabularPredictor` directory; this module
exposes the matching `Model` dataclass + `predict` function so the
serving cache + predict pipeline can host it.

Unlike the boosting adapters (xgboost / lightgbm / catboost) the model
file is NOT a joblib pickle — it's a gzipped tarball produced by
:meth:`TabularTrainer.serialize`. The custom unpickling lives in
:func:`app.training.persist.load_model` which dispatches by file
magic; this module is consumed once the predictor is loaded.

Both regression and classification share the same Python class — the
``problem_type`` is encoded in the predictor itself. The
:data:`SupportedAlgorithm` literal is split (``classifier`` vs
``regressor``) so the response wrapper picks the right shape.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pandas as pd

from ..predict_results import ClassificationPredictResult


@dataclass(frozen=True)
class AutoGluonTabularClassifierModel:
    """Wrapper around a loaded :class:`TabularPredictor`.

    Stored in the serving model cache as the return value of
    :func:`app.training.persist.load_model` when the on-disk file is
    detected as an AutoGluon tarball (see load_model magic-byte
    detection).
    """

    predictor: Any
    """The deserialised TabularPredictor instance. Typed as Any to keep
    the import lazy (AutoGluon adds ~1s of import time)."""
    classes: list
    """Ordered class labels as known by the predictor. Used to build the
    classification response payload."""
    feature_names: list[str]
    """Columns the predictor was trained on. Used for dataframe column
    validation pre-predict."""
    predictor_dir: Path | None = None
    """The temp dir the tarball was unpacked into. Kept alive for the
    lifetime of the cache entry — AutoGluon lazy-loads child models
    from this path on the first predict call."""


# ──────────────────────────────────────────────────────────────────
# Predict
# ──────────────────────────────────────────────────────────────────


def predict(
    model: AutoGluonTabularClassifierModel,
    X: pd.DataFrame,
) -> ClassificationPredictResult:
    """Run inference through the AutoGluon predictor.

    AutoGluon handles its own DataFrame preprocessing (imputation,
    encoding, etc.) — we hand X over verbatim. Output is the predicted
    class per row + per-class probabilities.
    """
    predictor = model.predictor

    # Per-row predicted class
    raw_predictions = predictor.predict(X)
    predictions = raw_predictions.tolist() if hasattr(raw_predictions, "tolist") else list(raw_predictions)

    # Per-row, per-class probabilities. AutoGluon returns a DataFrame
    # indexed by class label.
    try:
        proba_df = predictor.predict_proba(X)
        classes = list(proba_df.columns) if hasattr(proba_df, "columns") else model.classes
        probabilities = proba_df.values.tolist() if hasattr(proba_df, "values") else []
    except Exception:  # noqa: BLE001 — some AG configs disable proba
        classes = model.classes
        probabilities = [[] for _ in predictions]

    return ClassificationPredictResult(
        predictions=predictions,
        probabilities=probabilities,
        classes=[str(c) for c in classes],
    )


# Module-level alias for the persisted model class. PR6.2's generic
# ``load_model(expected_class=...)`` discovers it via ``mod.Model``.
Model = AutoGluonTabularClassifierModel


__all__ = [
    "AutoGluonTabularClassifierModel",
    "Model",
    "predict",
]
