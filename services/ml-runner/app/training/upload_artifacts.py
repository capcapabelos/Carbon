"""Upload the three /train artifacts to their pre-signed Storage URLs.

Sequential PUTs: model → metrics → importance. Aborting on first
failure keeps the run row consistent (caller marks failed; partial
uploads in Storage are tolerable since the run never reads them).
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Awaitable, Callable

from ..schemas import TrainArtifactKind, TrainArtifactUploads
from ..storage import (
    StorageUploadError,
    UploadResult,
    upload_file_to_signed_url,
)
from .errors import UploadError
from .persist import TrainingArtifacts

logger = logging.getLogger(__name__)

ProgressCallback = Callable[[TrainArtifactKind, int, int], Awaitable[None]]
"""``async (artifact_kind, bytes_uploaded_so_far, bytes_total) -> None``."""

StorageUploader = Callable[..., Awaitable[UploadResult]]


CONTENT_TYPE_BY_KIND: dict[TrainArtifactKind, str] = {
    "model": "application/octet-stream",
    "metrics": "application/json",
    "feature_importance": "application/json",
}


@dataclass(frozen=True)
class UploadedArtifacts:
    """Persisted public URLs + sha256 + cumulative size after upload.

    The orchestrator (PR4.3.6) writes ``*_uri`` fields into the
    ``ml_run_artifacts`` rows for the run, and surfaces ``model_uri``
    on the SSE ``done`` event.
    """

    model_uri: str
    metrics_uri: str
    feature_importance_uri: str
    model_sha256: str
    metrics_sha256: str
    feature_importance_sha256: str
    total_bytes: int


# ──────────────────────────────────────────────────────────────────
# Public API
# ──────────────────────────────────────────────────────────────────


async def upload_artifacts(
    artifacts: TrainingArtifacts,
    targets: TrainArtifactUploads,
    *,
    storage_uploader: StorageUploader = upload_file_to_signed_url,
    on_progress: ProgressCallback | None = None,
) -> UploadedArtifacts:
    """PUT the three artifacts and return their public URIs + sha256s.

    Aborts on the first failure, raising :class:`UploadError` with the
    underlying storage error chained as ``__cause__``.
    """
    model_result = await _put_artifact(
        kind="model",
        local_path=artifacts.model_path,
        target=targets.model,
        storage_uploader=storage_uploader,
        on_progress=on_progress,
    )

    metrics_result = await _put_artifact(
        kind="metrics",
        local_path=artifacts.metrics_path,
        target=targets.metrics,
        storage_uploader=storage_uploader,
        on_progress=on_progress,
    )

    importance_result = await _put_artifact(
        kind="feature_importance",
        local_path=artifacts.feature_importance_path,
        target=targets.feature_importance,
        storage_uploader=storage_uploader,
        on_progress=on_progress,
    )

    total_bytes = (
        model_result.bytes_uploaded
        + metrics_result.bytes_uploaded
        + importance_result.bytes_uploaded
    )

    logger.info(
        "training artifacts uploaded",
        extra={"total_bytes": total_bytes},
    )

    return UploadedArtifacts(
        model_uri=targets.model.public_url,
        metrics_uri=targets.metrics.public_url,
        feature_importance_uri=targets.feature_importance.public_url,
        model_sha256=model_result.sha256,
        metrics_sha256=metrics_result.sha256,
        feature_importance_sha256=importance_result.sha256,
        total_bytes=total_bytes,
    )


# ──────────────────────────────────────────────────────────────────
# Internals
# ──────────────────────────────────────────────────────────────────


async def _put_artifact(
    *,
    kind: TrainArtifactKind,
    local_path,
    target,
    storage_uploader: StorageUploader,
    on_progress: ProgressCallback | None,
) -> UploadResult:
    async def _wrapped_progress(done: int, total: int) -> None:
        if on_progress is not None:
            await on_progress(kind, done, total)

    try:
        return await storage_uploader(
            local_path,
            target.signed_url,
            content_type=CONTENT_TYPE_BY_KIND[kind],
            on_progress=_wrapped_progress,
        )
    except StorageUploadError as err:
        raise UploadError(f"{kind} upload failed: {err}") from err
    except FileNotFoundError as err:
        raise UploadError(f"{kind} artifact missing on disk: {err}") from err
    except ValueError as err:
        # Storage layer raises ValueError for empty files. The metrics
        # JSON is always non-empty, but importance.json could be empty
        # for an algorithm with no importance support — fail loudly.
        raise UploadError(f"{kind} artifact rejected: {err}") from err


__all__ = ["ProgressCallback", "UploadedArtifacts", "upload_artifacts"]
