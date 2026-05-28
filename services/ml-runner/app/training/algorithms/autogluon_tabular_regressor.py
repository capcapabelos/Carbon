"""AutoGluon tabular regressor adapter.

Sibling of :mod:`autogluon_tabular_classifier`. The two are split so
the response shape (``RegressionPredictResult`` vs
``ClassificationPredictResult``) is selected by the
:data:`SupportedAlgorithm` literal.

Both share the same on-disk format (gzipped tarball of a saved
:class:`TabularPredictor`). Detection + extraction is handled by
:func:`app.training.persist.load_model`; this module only owns the
post-load `Model` dataclass + `predict` function.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pandas as pd

from ..predict_results import RegressionPredictResult


@dataclass(frozen=True)
class AutoGluonTabularRegressorModel:
    """Wrapper around a loaded regression :class:`TabularPredictor`."""

    predictor: Any
    feature_names: list[str]
    predictor_dir: Path | None = None


# ──────────────────────────────────────────────────────────────────
# Predict
# ──────────────────────────────────────────────────────────────────


def predict(
    model: AutoGluonTabularRegressorModel,
    X: pd.DataFrame,
) -> RegressionPredictResult:
    """Run inference. AutoGluon owns preprocessing — we hand X over
    verbatim and return the numeric predictions."""
    predictor = model.predictor

    raw = predictor.predict(X)
    predictions = [float(v) for v in (raw.tolist() if hasattr(raw, "tolist") else list(raw))]

    return RegressionPredictResult(predictions=predictions)


Model = AutoGluonTabularRegressorModel


__all__ = [
    "AutoGluonTabularRegressorModel",
    "Model",
    "predict",
]
