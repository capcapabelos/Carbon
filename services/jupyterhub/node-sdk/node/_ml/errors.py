# _ml/errors.py — Error classes + mapping from ML error codes
from typing import Any


# ── Error hierarchy ────────────────────────────────────────────

class NodeMLError(Exception):
    """Base exception for all node.ml errors."""
    def __init__(self, message: str = "", *, code: str = "UNKNOWN", request_id: str | None = None):
        super().__init__(message)
        self.code = code
        self.request_id = request_id


class InvalidInputError(NodeMLError):
    code = "INVALID_INPUT"


class ModelNotFoundError(NodeMLError):
    code = "MODEL_NOT_FOUND"


class ModelNotActiveError(NodeMLError):
    code = "MODEL_NOT_ACTIVE"


class ModelNameInvalidError(NodeMLError):
    code = "MODEL_NAME_INVALID"


class ModelNameTakenError(NodeMLError):
    code = "MODEL_NAME_TAKEN"


class VersionNotFoundError(NodeMLError):
    code = "VERSION_NOT_FOUND"


class VersionNotPublishedError(NodeMLError):
    code = "VERSION_NOT_PUBLISHED"


class VersionHasAliasesError(NodeMLError):
    code = "VERSION_HAS_ALIASES"


class RunNotFoundError(NodeMLError):
    code = "RUN_NOT_FOUND"


class ExperimentNotFoundError(NodeMLError):
    code = "EXPERIMENT_NOT_FOUND"


class DatasetNotFoundError(NodeMLError):
    code = "DATASET_NOT_FOUND"


class BranchNotFoundError(NodeMLError):
    code = "BRANCH_NOT_FOUND"


class ArtifactTooLargeError(NodeMLError):
    code = "ARTIFACT_TOO_LARGE"


class ChecksumMismatchError(NodeMLError):
    code = "ARTIFACT_CHECKSUM_MISMATCH"


class ArtifactUploadFailedError(NodeMLError):
    code = "ARTIFACT_UPLOAD_FAILED"


class WorkspaceMismatchError(NodeMLError):
    code = "WORKSPACE_MISMATCH"


class InternalError(NodeMLError):
    code = "INTERNAL_ERROR"


# ── Error code → class mapping ────────────────────────────────

_ERROR_MAP: dict[str, type[NodeMLError]] = {
    "INVALID_INPUT": InvalidInputError,
    "MODEL_NOT_FOUND": ModelNotFoundError,
    "MODEL_NOT_ACTIVE": ModelNotActiveError,
    "MODEL_NAME_INVALID": ModelNameInvalidError,
    "MODEL_NAME_TAKEN": ModelNameTakenError,
    "VERSION_NOT_FOUND": VersionNotFoundError,
    "VERSION_NOT_PUBLISHED": VersionNotPublishedError,
    "VERSION_HAS_ALIASES": VersionHasAliasesError,
    "RUN_NOT_FOUND": RunNotFoundError,
    "EXPERIMENT_NOT_FOUND": ExperimentNotFoundError,
    "DATASET_NOT_FOUND": DatasetNotFoundError,
    "BRANCH_NOT_FOUND": BranchNotFoundError,
    "ARTIFACT_TOO_LARGE": ArtifactTooLargeError,
    "ARTIFACT_CHECKSUM_MISMATCH": ChecksumMismatchError,
    "ARTIFACT_UPLOAD_FAILED": ArtifactUploadFailedError,
    "WORKSPACE_MISMATCH": WorkspaceMismatchError,
    "INTERNAL_ERROR": InternalError,
}


def translate_error(code: str, message: str = "", *, request_id: str | None = None) -> NodeMLError:
    """Map a server error code to the appropriate Python exception."""
    exc_cls = _ERROR_MAP.get(code, InternalError)
    return exc_cls(message, code=code, request_id=request_id)
