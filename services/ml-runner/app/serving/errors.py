"""Tagged error hierarchy for the /predict path.

Each error carries a ``code`` so the router maps to HTTP status without
``isinstance`` chains everywhere. Mirrors the pattern already used for
training errors (``app/training/errors.py``).

Status code mapping happens in the router (``predict.py``), not here —
the codes are the contract, the HTTP layer is the consumer.
"""

from __future__ import annotations


class PredictError(Exception):
    """Base for every /predict-specific failure mode."""

    code: str = "UNKNOWN"

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class InstancesInvalidError(PredictError):
    """Caller-side payload problem: missing column, wrong shape, etc."""

    code = "INSTANCES_INVALID"


class UnknownAlgorithmError(PredictError):
    """``algorithm`` field doesn't resolve in the registry. Typically
    a typo or a runner version that doesn't carry the requested adapter."""

    code = "UNKNOWN_ALGORITHM"


class TaskMismatchError(PredictError):
    """``task`` field doesn't match what the algorithm produces (e.g.
    request says ``regression`` but algorithm is a classifier)."""

    code = "TASK_MISMATCH"


class ModelDownloadFailedError(PredictError):
    """Cache couldn't fetch the registry artifact from Storage. Wraps
    upstream :class:`StorageDownloadError` family."""

    code = "MODEL_DOWNLOAD_FAILED"


class ModelLoadFailedError(PredictError):
    """joblib.load raised, or the loaded class doesn't match the
    algorithm's expected ``Model``. Indicates a corrupt / mistyped
    registry artifact."""

    code = "MODEL_LOAD_FAILED"


class PredictDispatchError(PredictError):
    """The adapter's ``predict()`` raised. Caller cannot recover
    without operator intervention."""

    code = "PREDICT_FAILED"


class AliasNotFoundError(PredictError):
    """Alias string did not resolve to any registered model version.

    Returned as HTTP 404 by the /predict/alias route so callers can
    distinguish a missing alias from a server-side failure.
    """

    code = "ALIAS_NOT_FOUND"


class SchemaMismatchError(PredictError):
    """Instance schema doesn't match the stored signature (strict mode).

    The ``message`` field contains a human-readable summary of all
    detected violations.  HTTP 400.
    """

    code = "SCHEMA_MISMATCH"


__all__ = [
    "PredictError",
    "InstancesInvalidError",
    "UnknownAlgorithmError",
    "TaskMismatchError",
    "ModelDownloadFailedError",
    "ModelLoadFailedError",
    "PredictDispatchError",
    "AliasNotFoundError",
    "SchemaMismatchError",
]
