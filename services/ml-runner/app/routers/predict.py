"""POST /predict — JSON 1-shot, no SSE.

Pipeline:
  1. Bearer token validated by :func:`app.auth.require_token`.
  2. Body parsed/validated into :class:`PredictRequest` (Pydantic).
  3. Resolve the algorithm adapter from ``algorithm`` field.
  4. Validate ``task`` matches the adapter's predict-result family
     (e.g. classifier algorithm requires a classification task).
  5. Cache lookup (``ModelCache.contains`` for hit reporting) +
     ``get_or_load`` (downloads + joblib.loads on miss, dedupes
     concurrent misses on the same key per PR6.3).
  6. Validate ``instances`` against ``signature_inputs`` and project
     to a DataFrame with columns in signature order.
  7. Dispatch ``adapter.predict(model, X)`` → assemble the per-task
     response variant.

Errors map to HTTP status via :func:`_status_for`. The body is always
``{ "code": <PredictErrorCode>, "message": <str> }`` so callers can
branch without parsing the human-readable message.
"""

from __future__ import annotations

import logging
from typing import Any

import pandas as pd
from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import JSONResponse

from ..auth import require_token
from ..schemas import (
    PredictCacheInfo,
    PredictErrorBody,
    PredictModelInfo,
    PredictRequest,
    PredictResponse,
    PredictResponseAnomaly,
    PredictResponseClassification,
    PredictResponseClustering,
    PredictResponseRegression,
    SupportedAlgorithm,
    SupportedTask,
)
from ..serving.errors import (
    InstancesInvalidError,
    ModelDownloadFailedError,
    ModelLoadFailedError,
    PredictDispatchError,
    PredictError,
    TaskMismatchError,
    UnknownAlgorithmError,
)
from ..serving.model_cache import ModelCache, ModelCacheKey
from ..storage import StorageDownloadError
from ..training.algorithms import get_algorithm
from ..training.errors import FitError
from ..training.predict_results import (
    AnomalyPredictResult,
    ClassificationPredictResult,
    ClusteringPredictResult,
    PredictResult,
    RegressionPredictResult,
)

logger = logging.getLogger(__name__)

router = APIRouter()


# ──────────────────────────────────────────────────────────────────
# HTTP status mapping
# ──────────────────────────────────────────────────────────────────


_STATUS_BY_CODE: dict[str, int] = {
    "INSTANCES_INVALID":      400,
    "UNKNOWN_ALGORITHM":      400,
    "TASK_MISMATCH":          400,
    "MODEL_DOWNLOAD_FAILED":  502,
    "MODEL_LOAD_FAILED":      500,
    "PREDICT_FAILED":         500,
}


def _status_for(code: str) -> int:
    return _STATUS_BY_CODE.get(code, 500)


def _error_response(err: PredictError) -> JSONResponse:
    return JSONResponse(
        status_code=_status_for(err.code),
        content=PredictErrorBody(code=err.code, message=err.message).model_dump(),
    )


# ──────────────────────────────────────────────────────────────────
# Task ↔ result-type matrix
# ──────────────────────────────────────────────────────────────────


def _validate_task_matches_result(
    task: SupportedTask,
    result: PredictResult,
) -> None:
    """Cross-check the request's declared task against the dataclass
    the adapter actually returned. Catches algorithm/task mismatches
    that signature inference can't (e.g. a request with task=regression
    pointing at a classifier model)."""

    classification_tasks = {"binary_classification", "multiclass_classification"}

    if isinstance(result, ClassificationPredictResult):
        if task not in classification_tasks:
            raise TaskMismatchError(
                f"adapter produced classification result but task='{task}'",
            )
        if task == "binary_classification" and len(result.classes) != 2:
            raise TaskMismatchError(
                f"task='binary_classification' but model has {len(result.classes)} classes",
            )
    elif isinstance(result, RegressionPredictResult):
        if task != "regression":
            raise TaskMismatchError(
                f"adapter produced regression result but task='{task}'",
            )
    elif isinstance(result, ClusteringPredictResult):
        if task != "clustering":
            raise TaskMismatchError(
                f"adapter produced clustering result but task='{task}'",
            )
    elif isinstance(result, AnomalyPredictResult):
        if task != "anomaly_detection":
            raise TaskMismatchError(
                f"adapter produced anomaly result but task='{task}'",
            )
    else:  # pragma: no cover — defensive against future result types
        raise PredictDispatchError(
            f"adapter returned unrecognised result type: {type(result).__name__}",
        )


# ──────────────────────────────────────────────────────────────────
# Instance → DataFrame
# ──────────────────────────────────────────────────────────────────


def _build_dataframe(req: PredictRequest) -> pd.DataFrame:
    """Project ``instances`` into a DataFrame with columns in the
    signature order. Raises :class:`InstancesInvalidError` on missing
    columns, surplus columns are silently dropped (forward-compatible
    with caller code that always sends every dataset column)."""

    expected_cols = [field.name for field in req.signature_inputs]
    if not expected_cols:
        raise InstancesInvalidError("signature_inputs is empty")

    if not req.instances:
        raise InstancesInvalidError("instances is empty")

    df = pd.DataFrame(req.instances)

    missing = [c for c in expected_cols if c not in df.columns]
    if missing:
        raise InstancesInvalidError(
            f"instances are missing required columns: {missing}",
        )

    return df[expected_cols]


# ──────────────────────────────────────────────────────────────────
# Algorithm resolution
# ──────────────────────────────────────────────────────────────────


def _resolve_adapter(algorithm: SupportedAlgorithm):
    try:
        return get_algorithm(algorithm)
    except FitError as err:
        # ``get_algorithm`` raises FitError for unknown names. The
        # /predict path renames it for clearer client UX.
        raise UnknownAlgorithmError(str(err)) from err


# ──────────────────────────────────────────────────────────────────
# Response assembly
# ──────────────────────────────────────────────────────────────────


def _assemble_response(
    *,
    req: PredictRequest,
    result: PredictResult,
    model_info: PredictModelInfo,
    cache_info: PredictCacheInfo,
) -> PredictResponse:
    n = len(req.instances)
    if isinstance(result, ClassificationPredictResult):
        return PredictResponseClassification(
            task=req.task,  # type: ignore[arg-type]  validated by _validate_task_matches_result
            n_instances=n,
            model=model_info,
            cache=cache_info,
            predictions=result.predictions,
            probabilities=result.probabilities,
            classes=result.classes,
        )
    if isinstance(result, RegressionPredictResult):
        return PredictResponseRegression(
            task="regression",
            n_instances=n,
            model=model_info,
            cache=cache_info,
            predictions=result.predictions,
        )
    if isinstance(result, ClusteringPredictResult):
        return PredictResponseClustering(
            task="clustering",
            n_instances=n,
            model=model_info,
            cache=cache_info,
            clusters=result.clusters,
        )
    if isinstance(result, AnomalyPredictResult):
        return PredictResponseAnomaly(
            task="anomaly_detection",
            n_instances=n,
            model=model_info,
            cache=cache_info,
            anomaly_scores=result.anomaly_scores,
            is_anomaly=result.is_anomaly,
        )
    raise PredictDispatchError(  # pragma: no cover — guarded by validate
        f"unhandled result type {type(result).__name__}",
    )


# ──────────────────────────────────────────────────────────────────
# Route
# ──────────────────────────────────────────────────────────────────


@router.post(
    "/predict",
    dependencies=[Depends(require_token)],
    responses={
        200: {"model": PredictResponse},
        400: {"model": PredictErrorBody},
        500: {"model": PredictErrorBody},
        502: {"model": PredictErrorBody},
        503: {"model": PredictErrorBody},
    },
)
async def post_predict(body: PredictRequest, request: Request) -> Any:
    cache: ModelCache | None = getattr(request.app.state, "model_cache", None)
    if cache is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="model_cache_unavailable",
        )

    # ── 1. Resolve adapter + early task gate ────────────────────
    try:
        adapter = _resolve_adapter(body.algorithm)
    except PredictError as err:
        return _error_response(err)

    expected_class = getattr(adapter, "Model", None)
    if expected_class is None:  # pragma: no cover — every adapter exposes Model
        return _error_response(ModelLoadFailedError(
            f"adapter '{body.algorithm}' does not expose Model class",
        ))

    # ── 2. Build feature DataFrame ──────────────────────────────
    try:
        X = _build_dataframe(body)
    except PredictError as err:
        return _error_response(err)

    # ── 3. Cache lookup + load ─────────────────────────────────
    key = ModelCacheKey(
        workspace_id=str(body.workspace_id),
        model_id=str(body.model_id),
        version=body.version,
    )
    hit = cache.contains(key)
    try:
        entry = await cache.get_or_load(
            key,
            signed_url=body.model_download_url,
            expected_sha256=body.expected_sha256,
            expected_class=expected_class,
        )
    except StorageDownloadError as err:
        return _error_response(ModelDownloadFailedError(str(err)))
    except Exception as err:  # noqa: BLE001 — joblib/PersistError land here
        return _error_response(ModelLoadFailedError(str(err)))

    # ── 4. Predict via adapter ──────────────────────────────────
    try:
        result: PredictResult = adapter.predict(entry.model, X)
    except Exception as err:  # noqa: BLE001 — adapter may raise EvalError or library specifics
        logger.exception(
            "adapter.predict failed",
            extra={
                "algorithm": body.algorithm,
                "model_id": str(body.model_id),
                "version": body.version,
            },
        )
        return _error_response(PredictDispatchError(str(err)))

    # ── 5. Cross-check task alignment ───────────────────────────
    try:
        _validate_task_matches_result(body.task, result)
    except PredictError as err:
        return _error_response(err)

    # ── 6. Assemble response ────────────────────────────────────
    response = _assemble_response(
        req=body,
        result=result,
        model_info=PredictModelInfo(
            id=body.model_id,
            version=body.version,
            sha256=entry.sha256,
            size_bytes=entry.size_bytes,
        ),
        cache_info=PredictCacheInfo(hit=hit),
    )
    return response
