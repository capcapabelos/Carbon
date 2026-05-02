"""Tagged exception hierarchy for the /train pipeline.

Each error carries a ``code`` the SSE layer emits on the terminal
``error`` event. Codes are part of the Node bridge contract — do NOT
rename them.
"""

from __future__ import annotations


class TrainingError(Exception):
    """Base for /train pipeline errors. Subclasses fix ``code``."""

    code: str

    def __init__(self, code: str, message: str) -> None:
        self.code = code
        super().__init__(message)


class ClaimRunError(TrainingError):
    def __init__(self, message: str) -> None:
        super().__init__("RUN_NOT_PENDING", message)


class DownloadError(TrainingError):
    def __init__(self, message: str) -> None:
        super().__init__("SNAPSHOT_DOWNLOAD_FAILED", message)


class DataLoadError(TrainingError):
    def __init__(self, message: str) -> None:
        super().__init__("DATA_LOAD_FAILED", message)


class FitError(TrainingError):
    def __init__(self, message: str) -> None:
        super().__init__("FIT_FAILED", message)


class EvalError(TrainingError):
    def __init__(self, message: str) -> None:
        super().__init__("EVAL_FAILED", message)


class UploadError(TrainingError):
    def __init__(self, message: str) -> None:
        super().__init__("ARTIFACT_UPLOAD_FAILED", message)


class PersistError(TrainingError):
    def __init__(self, message: str) -> None:
        super().__init__("RUN_PERSIST_FAILED", message)


class HpoError(TrainingError):
    def __init__(self, message: str) -> None:
        super().__init__("HPO_FAILED", message)


class FeasibilityError(TrainingError):
    """Pre-fit feasibility check rejected the request.

    Carries an optional ``hint`` separate from the message so the
    UI / Node bridge can surface remediation steps independently
    of the technical reason.
    """

    hint: str

    def __init__(self, reason: str, hint: str = "") -> None:
        message = f"{reason}. Hint: {hint}" if hint else reason
        super().__init__("FEASIBILITY_FAILED", message)
        self.hint = hint


__all__ = [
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
]
