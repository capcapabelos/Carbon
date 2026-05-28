"""Algorithm registry.

Each algorithm exposes three module-level functions — ``fit``,
``evaluate``, ``feature_importance`` — keyed in :data:`ALGORITHMS`
by the value of :data:`SupportedAlgorithm` from :mod:`app.schemas`.

Coverage matrix as of PR4.5.3:

  Boosting (PR4.5.2):
    xgboost_classifier, xgboost_regressor,
    lightgbm_classifier, lightgbm_regressor,
    catboost_classifier, catboost_regressor

  sklearn fallbacks (PR4.5.3, auto-sampled):
    sklearn_logistic, sklearn_linear_regression,
    sklearn_random_forest_classifier, sklearn_random_forest_regressor

  Unsupervised (PR4.5.3):
    kmeans (clustering), isolation_forest (anomaly_detection)
"""

from __future__ import annotations

from types import ModuleType

from . import autogluon_tabular_classifier as _autogluon_tabular_classifier
from . import autogluon_tabular_regressor as _autogluon_tabular_regressor
from . import catboost_classifier as _catboost_classifier
from . import catboost_regressor as _catboost_regressor
from . import isolation_forest as _isolation_forest
from . import kmeans as _kmeans
from . import lightgbm_classifier as _lightgbm_classifier
from . import lightgbm_regressor as _lightgbm_regressor
from . import sklearn_linear_regression as _sklearn_linear_regression
from . import sklearn_logistic as _sklearn_logistic
from . import sklearn_random_forest_classifier as _sklearn_rf_classifier
from . import sklearn_random_forest_regressor as _sklearn_rf_regressor
from . import xgboost_classifier as _xgboost_classifier
from . import xgboost_regressor as _xgboost_regressor
from ..errors import FitError

ALGORITHMS: dict[str, ModuleType] = {
    # AutoGluon — Node Trainer / wizard
    "autogluon_tabular_classifier": _autogluon_tabular_classifier,
    "autogluon_tabular_regressor": _autogluon_tabular_regressor,
    # Boosting
    "xgboost_classifier": _xgboost_classifier,
    "xgboost_regressor": _xgboost_regressor,
    "lightgbm_classifier": _lightgbm_classifier,
    "lightgbm_regressor": _lightgbm_regressor,
    "catboost_classifier": _catboost_classifier,
    "catboost_regressor": _catboost_regressor,
    # sklearn fallbacks
    "sklearn_logistic": _sklearn_logistic,
    "sklearn_linear_regression": _sklearn_linear_regression,
    "sklearn_random_forest_classifier": _sklearn_rf_classifier,
    "sklearn_random_forest_regressor": _sklearn_rf_regressor,
    # Unsupervised
    "kmeans": _kmeans,
    "isolation_forest": _isolation_forest,
}


def get_algorithm(name: str) -> ModuleType:
    """Resolve an algorithm name to its adapter module.

    Raises :class:`FitError` if the name isn't registered — the
    /train router converts it into an SSE ``error`` event.
    """
    try:
        return ALGORITHMS[name]
    except KeyError as err:
        raise FitError(f"unknown algorithm: {name!r}") from err


__all__ = ["ALGORITHMS", "get_algorithm"]
