"""Training subsystem.

Splits the /train pipeline into focused modules:

  - :mod:`app.training.errors`     — tagged exception hierarchy.
  - :mod:`app.training.data`       — download + load + validate (PR4.3.2).
  - :mod:`app.training.split`      — train/val/test split (PR4.3.2).
  - :mod:`app.training.algorithms` — algorithm registry + adapters (PR4.3.3).
  - :mod:`app.training.persist`    — model.joblib + metrics.json + importance.json (PR4.3.4).
  - :mod:`app.training.upload_artifacts` — chunked upload of the 3 artifacts (PR4.3.4).
  - :mod:`app.training.hpo`        — Optuna HPO sampling (PR4.3.7).
"""

from .algorithms import ALGORITHMS, get_algorithm
from .data import (
    DownloadResult,
    ProgressCallback,
    download_parquet,
    load_dataframe,
    validate_schema,
)
from .errors import (
    ClaimRunError,
    DataLoadError,
    DownloadError,
    EvalError,
    FeasibilityError,
    FitError,
    HpoError,
    PersistError,
    TrainingError,
    UploadError,
)
from .feasibility import (
    DEFAULT_MAX_CATEGORICAL_CARDINALITY,
    DEFAULT_MAX_DATAFRAME_BYTES,
    FeasibilityResult,
    check_feasibility,
)
from .hpo import HpoResult, sample_hyperparameters
from .metrics import (
    compute_anomaly_metrics,
    compute_classification_metrics,
    compute_clustering_metrics,
    compute_regression_metrics,
)
from .persist import (
    TrainingArtifacts,
    build_metrics_payload,
    load_model,
    save_feature_importance,
    save_metrics,
    save_model,
    write_artifacts,
)
from .split import SplitResult, train_val_test_split
from .upload_artifacts import UploadedArtifacts, upload_artifacts

__all__ = [
    # errors
    "TrainingError",
    "ClaimRunError",
    "DownloadError",
    "DataLoadError",
    "FitError",
    "EvalError",
    "UploadError",
    "PersistError",
    "HpoError",
    "FeasibilityError",
    # feasibility
    "FeasibilityResult",
    "check_feasibility",
    "DEFAULT_MAX_DATAFRAME_BYTES",
    "DEFAULT_MAX_CATEGORICAL_CARDINALITY",
    # data
    "ProgressCallback",
    "DownloadResult",
    "download_parquet",
    "load_dataframe",
    "validate_schema",
    # split
    "SplitResult",
    "train_val_test_split",
    # algorithms
    "ALGORITHMS",
    "get_algorithm",
    # persist
    "TrainingArtifacts",
    "save_model",
    "load_model",
    "save_metrics",
    "save_feature_importance",
    "build_metrics_payload",
    "write_artifacts",
    # upload
    "UploadedArtifacts",
    "upload_artifacts",
    # hpo
    "HpoResult",
    "sample_hyperparameters",
    # metrics
    "compute_classification_metrics",
    "compute_regression_metrics",
    "compute_clustering_metrics",
    "compute_anomaly_metrics",
]
