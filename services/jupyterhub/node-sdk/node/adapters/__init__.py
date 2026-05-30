# adapters/__init__.py
#
# Public surface for the SDK's adapter layer. Two things live here:
#
#   • The four built-in adapters (Sklearn / XGBoost / PyTorch / Custom)
#     re-exported so callers can write `from node.adapters import
#     SklearnAdapter` without remembering the submodule layout.
#
#   • `wrap_model(model)` — the auto-detection helper that picks the
#     right built-in adapter for a raw model instance. This is what
#     lets `publish(trained_model, "name")` work with zero adapter
#     boilerplate for the common frameworks.
#
# The auto-detection is deliberately conservative:
#   * each `_is_*` check imports its framework lazily inside a try/
#     except so the SDK works fine when the user only has one of them
#     installed.
#   * checks run from most-specific to most-generic. XGBoost's sklearn
#     wrapper (XGBClassifier) inherits from sklearn.BaseEstimator, so
#     the xgboost check has to win before the sklearn check sees it.
#     Same for LightGBM's sklearn wrappers — we don't ship a LightGBM
#     adapter yet so they fall through to sklearn (joblib serialise is
#     a sane default for them).
#
# Unknown model types raise UnsupportedModelError with a clear pointer
# at the BaseAdapter escape hatch — never silently fall back to pickle.

from typing import Any

from .base import (
    AdapterKind,
    BaseAdapter,
    EgressClient,
    EgressError,
    EgressResponse,
    ExternalAdapter,
    ExternalConnection,
    ModelAdapter,
    RedactedConnection,
)
from .contract import CandidacyResult, validate_candidate
from .sklearn import SklearnAdapter
from .xgboost import XGBoostAdapter
from .pytorch import PyTorchAdapter
from .custom import CustomAdapter


__all__ = [
    "ModelAdapter",
    "BaseAdapter",
    "ExternalAdapter",
    "AdapterKind",
    "ExternalConnection",
    "RedactedConnection",
    "EgressClient",
    "EgressResponse",
    "EgressError",
    "CandidacyResult",
    "validate_candidate",
    "SklearnAdapter",
    "XGBoostAdapter",
    "PyTorchAdapter",
    "CustomAdapter",
    "UnsupportedModelError",
    "wrap_model",
]


class UnsupportedModelError(TypeError):
    """Raised by ``wrap_model`` when the model's type doesn't match any
    built-in adapter. The exception message includes the type's repr and
    a one-line pointer to the BaseAdapter escape hatch so users hit the
    docs in the same trace they hit the failure."""


# ──────────────────────────────────────────────────────────────────
# Framework detection
# ──────────────────────────────────────────────────────────────────


def _is_pytorch(obj: Any) -> bool:
    try:
        import torch  # type: ignore[import-not-found]
    except ImportError:
        return False
    return isinstance(obj, torch.nn.Module)


def _is_xgboost(obj: Any) -> bool:
    try:
        import xgboost as xgb  # type: ignore[import-not-found]
    except ImportError:
        return False
    # xgb.Booster is the low-level handle; xgb.XGBModel is the base for
    # the sklearn-compat estimators (XGBClassifier, XGBRegressor, ...).
    # XGBModel must be checked BEFORE the sklearn detector or it'd be
    # mis-routed (its parent class is sklearn.BaseEstimator).
    candidates: tuple[type, ...] = (xgb.Booster,)
    XGBModel = getattr(xgb, "XGBModel", None)
    if isinstance(XGBModel, type):
        candidates = candidates + (XGBModel,)
    return isinstance(obj, candidates)


def _is_sklearn(obj: Any) -> bool:
    try:
        from sklearn.base import BaseEstimator  # type: ignore[import-not-found]
    except ImportError:
        return False
    return isinstance(obj, BaseEstimator)


# ──────────────────────────────────────────────────────────────────
# Public: wrap_model
# ──────────────────────────────────────────────────────────────────


def wrap_model(model: Any) -> ModelAdapter:
    """Pick a built-in adapter for ``model`` based on its concrete type.

    Order: PyTorch → XGBoost → scikit-learn. Caller passes a fitted
    model object; we return an adapter ready to ``publish()``. If the
    model is already a ModelAdapter instance (either kind) we return it
    unchanged so users who DO want to write a custom adapter aren't
    forced through the auto-wrap.

    Raises ``UnsupportedModelError`` for everything else — never
    silently pickles. The escape hatch is documented in the message.
    """
    if isinstance(model, ModelAdapter):
        return model
    if _is_pytorch(model):
        return PyTorchAdapter(model)
    if _is_xgboost(model):
        return XGBoostAdapter(model)
    if _is_sklearn(model):
        return SklearnAdapter(model)

    type_repr = f"{type(model).__module__}.{type(model).__qualname__}"
    raise UnsupportedModelError(
        f"Don't know how to publish an object of type '{type_repr}'. "
        "Node ships built-in adapters for scikit-learn, XGBoost, and "
        "PyTorch — anything else needs an explicit wrapper. Either:\n"
        "  1. Train with a supported framework, or\n"
        "  2. Subclass node.adapters.BaseAdapter and implement "
        "serialize / deserialize / schema / predict, then pass that "
        "instance to publish()."
    )
