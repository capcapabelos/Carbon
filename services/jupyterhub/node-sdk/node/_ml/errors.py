# _ml/errors.py — Error classes + mapping from ML error codes
from typing import Any


# ── Error hierarchy ────────────────────────────────────────────

class NodeMLError(Exception):
    """Base exception for all node.ml errors.

    Subclasses declare their stable error code as a class attribute
    (e.g. ``VersionNotFoundError.code = "VERSION_NOT_FOUND"``). The
    constructor honours that class-level value unless the caller passes
    an explicit ``code=`` keyword — used by :func:`translate_error` to
    instantiate the base class with a wire-fetched code.
    """
    code: str = "UNKNOWN"

    def __init__(self, message: str = "", *, code: str | None = None, request_id: str | None = None):
        super().__init__(message)
        if code is not None:
            self.code = code
        # else: inherit from the class attribute defined on the subclass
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


class AdapterSourceNotFoundError(NodeMLError):
    """Raised when ``ModelVersion.download_adapter_source()`` is called on
    a version that was published from a built-in algorithm (no user
    ``.py`` was uploaded)."""
    code = "ADAPTER_SOURCE_NOT_FOUND"


# ── Deploy lifecycle (Fase 6 — DeploymentClient surface) ──────


class AliasNotFoundError(NodeMLError):
    """Raised when an alias (`@production`, etc.) doesn't resolve to any
    bound version for the model — typically when calling
    ``DeploymentClient.is_ready()`` before ``Model.deploy()``."""
    code = "ALIAS_NOT_FOUND"


class DeployFailedError(NodeMLError):
    """Raised when the deploy RPC itself rejected the call — usually
    because the version isn't in ``status='ready'`` or is archived."""
    code = "DEPLOY_FAILED"


class DeployDisabledError(NodeMLError):
    """Raised by ``DeploymentClient.predict()`` when the deployment is
    in the disabled state. The operator must call ``.enable()`` (or hit
    the Studio Enable button) before predictions resume."""
    code = "DEPLOY_DISABLED"


class DeployNotReadyError(NodeMLError):
    """Raised when /predict is called against a deployment that's still
    ``starting`` (probe in flight). Callers should poll
    ``is_ready()`` / ``wait_for_readiness()`` first."""
    code = "DEPLOY_NOT_READY"


class DeployProbeFailedError(NodeMLError):
    """Raised by ``Model.deploy()`` / ``.enable()`` when the readiness
    probe completed but returned a failure status (broken adapter,
    missing dep, schema mismatch, etc.). The server-side error message
    is propagated through ``args[0]`` so users can read what blew up."""
    code = "DEPLOY_FAILED_PROBE"


class DeployTimeoutError(NodeMLError):
    """Raised by ``DeploymentClient.wait_for_readiness()`` when the
    deployment doesn't reach ``ready`` within the budget. Not a server
    error — the deployment may still be probing; retrying with a longer
    budget is valid."""
    code = "DEPLOY_TIMEOUT"


class RunnerUnavailableError(NodeMLError):
    """Raised when the Node API can't reach the Python ml-runner
    (config missing, network failure between Vercel and Railway, etc.).
    A retry after a backoff is the right user reaction."""
    code = "RUNNER_UNAVAILABLE"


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
    "ADAPTER_SOURCE_NOT_FOUND": AdapterSourceNotFoundError,
    "WORKSPACE_MISMATCH": WorkspaceMismatchError,
    "INTERNAL_ERROR": InternalError,
    # Deploy lifecycle
    "ALIAS_NOT_FOUND": AliasNotFoundError,
    "DEPLOY_FAILED": DeployFailedError,
    "DEPLOY_DISABLED": DeployDisabledError,
    "DEPLOY_NOT_READY": DeployNotReadyError,
    "DEPLOY_FAILED_PROBE": DeployProbeFailedError,
    "DEPLOY_TIMEOUT": DeployTimeoutError,
    "RUNNER_UNAVAILABLE": RunnerUnavailableError,
}


def translate_error(code: str, message: str = "", *, request_id: str | None = None) -> NodeMLError:
    """Map a server error code to the appropriate Python exception."""
    exc_cls = _ERROR_MAP.get(code, InternalError)
    return exc_cls(message, code=code, request_id=request_id)
