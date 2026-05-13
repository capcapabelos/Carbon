# _ml/errors.py

_ERROR_MAP: dict[str, type["NodeMLError"]] = {}


class NodeMLError(Exception):
    """Base error for all node.ml errors."""

    code: str = "INTERNAL_ERROR"

    def __init__(self, code: str, message: str = ""):
        self.code = code
        self.message = message
        super().__init__(f"{code}: {message}")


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


# Build mapping — exhaustive, covers all M1 error codes
_ERROR_MAP.update({
    cls.code: cls  # type: ignore[attr-defined]
    for cls in [
        InvalidInputError,
        ModelNotFoundError,
        ModelNotActiveError,
        ModelNameInvalidError,
        ModelNameTakenError,
        VersionNotFoundError,
        VersionNotPublishedError,
        VersionHasAliasesError,
        RunNotFoundError,
        ExperimentNotFoundError,
        DatasetNotFoundError,
        BranchNotFoundError,
        ArtifactTooLargeError,
        ChecksumMismatchError,
        ArtifactUploadFailedError,
        WorkspaceMismatchError,
        InternalError,
    ]
})


def translate_error(code: str, message: str = "") -> NodeMLError:
    """Map a server error code string to the appropriate exception.

    Falls back to NodeMLError if code is unknown. Never crashes.
    """
    cls = _ERROR_MAP.get(code, NodeMLError)
    return cls(code=code, message=message)
