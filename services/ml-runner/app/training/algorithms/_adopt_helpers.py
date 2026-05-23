"""Shared helpers for adapter ``adopt()`` functions.

User-uploaded ``.pkl`` files contain raw library estimators
(``CatBoostClassifier``, ``XGBRegressor``, ``RandomForestClassifier``,
etc.) — not the wrapper dataclasses (``CatBoostClassifierModel``, …)
that our internal training pipeline produces. The serving cache calls
``adapter.adopt(loaded)`` whenever the loaded type doesn't match
``adapter.Model``; each adapter delegates here to keep its module
focused on training/predict semantics rather than wrapping ceremony.
"""

from __future__ import annotations

from typing import Any, Iterable

import numpy as np
from sklearn.preprocessing import LabelEncoder


def extract_feature_names(loaded: Any) -> list[str]:
    """Best-effort feature-name extraction.

    Mirrors the validate.py extractor (kept duplicated to avoid an
    import cycle from training → routers). Covers the patterns used
    by the 12 classical adapters; returns ``[]`` when the estimator
    doesn't expose names (caller treats absence as benign).
    """
    # Library-specific natives first.
    for attr in ('feature_names_', 'feature_name_'):
        v = getattr(loaded, attr, None)
        if isinstance(v, (list, tuple)) and v and all(isinstance(n, str) for n in v):
            return list(v)

    # LightGBM booster path.
    booster = getattr(loaded, 'booster_', None)
    if booster is not None:
        try:
            names = booster.feature_name()
            if isinstance(names, list) and names and all(isinstance(n, str) for n in names):
                return list(names)
        except Exception:  # noqa: BLE001
            pass

    # XGBoost booster path.
    if hasattr(loaded, 'get_booster'):
        try:
            booster = loaded.get_booster()
            names = getattr(booster, 'feature_names', None)
            if isinstance(names, (list, tuple)) and names and all(isinstance(n, str) for n in names):
                return list(names)
        except Exception:  # noqa: BLE001
            pass

    # sklearn estimators stamp feature_names_in_ when fit with a DataFrame.
    v = getattr(loaded, 'feature_names_in_', None)
    if isinstance(v, np.ndarray) and v.size > 0:
        return [str(n) for n in v.tolist()]
    if isinstance(v, (list, tuple)) and v:
        return [str(n) for n in v]

    return []


def extract_classes(loaded: Any) -> list:
    """Return ``loaded.classes_`` as a plain list, [] if absent."""
    raw = getattr(loaded, 'classes_', None)
    if raw is None:
        return []
    try:
        return list(raw)
    except Exception:  # noqa: BLE001
        return []


def synth_label_encoder(classes: Iterable) -> LabelEncoder:
    """Build a ``LabelEncoder`` whose ``classes_`` are the given values.

    Synthesised encoders only support inverse_transform of values that
    already appear in ``classes_``. Adapter ``predict()`` functions are
    expected to fall back to raw-passthrough on ``ValueError`` from
    ``inverse_transform`` — see catboost_classifier.predict() for the
    pattern used across all classifier adapters.
    """
    encoder = LabelEncoder()
    cls_list = list(classes)
    if cls_list:
        encoder.classes_ = np.asarray(cls_list)
    return encoder


def ensure_or_typeerror(loaded: Any, expected_raw: type, model_name: str) -> None:
    """Raise ``TypeError`` if ``loaded`` is neither ``Model`` (already
    handled by caller) nor an instance of the raw library class the
    adapter knows how to wrap. Keeps the error message uniform across
    adapters."""
    if not isinstance(loaded, expected_raw):
        raise TypeError(
            f"cannot adopt {type(loaded).__name__} as {model_name} — "
            f"expected {expected_raw.__name__}",
        )
