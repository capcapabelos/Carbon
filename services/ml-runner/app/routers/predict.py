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
import time
from typing import Any

import pandas as pd
from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import JSONResponse

from ..config import get_settings
from ..auth import require_token
from ..schemas import (
    PredictByAliasRequest,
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
from ..serving.metrics import (
    cache_hit as metrics_cache_hit,
    legacy_registry_hits,
    predict_latency,
    predict_requests,
)
from ..serving.errors import (
    AliasNotFoundError,
    InstancesInvalidError,
    ModelDownloadFailedError,
    ModelLoadFailedError,
    PredictDispatchError,
    PredictError,
    SchemaMismatchError,
    TaskMismatchError,
    UnknownAlgorithmError,
)
from ..serving.alias_resolver import AliasResolver
from ..serving.model_cache import ModelCache, ModelCacheKey
from ..serving.schema_validator import SchemaMismatchError as ValidatorSchemaMismatch
from ..serving.schema_validator import ValidationMode, validate_instances
from ..serving.signed_url import SignedUrlError, mint_signed_download_url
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
# Module-level helper types (moved here from inside the handler to
# avoid per-request class creation — fixes M4 audit finding RR-3)
# ──────────────────────────────────────────────────────────────────

import dataclasses as _dc


@_dc.dataclass
class _AliasBody:
    """Minimal PredictRequest-like object for _build_dataframe on the alias path."""
    signature_inputs: list
    instances: list


@_dc.dataclass
class _AliasReq:
    """Synthetic PredictRequest-like object for _predict_response on the alias path."""
    workspace_id: object
    model_id: object
    version: int
    algorithm: str
    task: str
    instances: list
    signature_inputs: list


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
    # M4 additions
    "ALIAS_NOT_FOUND":        404,
    "SCHEMA_MISMATCH":        400,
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
    """Project ``instances`` into a DataFrame.

    With ``signature_inputs`` populated, projects to those columns in
    order and raises :class:`InstancesInvalidError` on missing ones.
    Surplus columns are silently dropped (forward-compatible with
    callers that always send every dataset column).

    With ``signature_inputs`` empty (no schema available — see
    schemas.py:PredictRequest), passes ``instances`` through unchanged
    and lets the adapter sort itself out. Trade-off: errors surface
    as adapter-level exceptions instead of clean 400s, but it unblocks
    serving `.pkl` files that don't expose feature_names_ post-load.
    """
    if not req.instances:
        raise InstancesInvalidError("instances is empty")

    df = pd.DataFrame(req.instances)

    expected_cols = [field.name for field in req.signature_inputs]
    if not expected_cols:
        return df

    missing = [c for c in expected_cols if c not in df.columns]
    if missing:
        raise InstancesInvalidError(
            f"instances are missing required columns: {missing}",
        )

    return df.loc[:, list(expected_cols)]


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
# Response helpers
# ──────────────────────────────────────────────────────────────────


def _build_body(
    *,
    req: PredictRequest,
    result: PredictResult,
    model_info: PredictModelInfo,
    cache_info: PredictCacheInfo,
) -> PredictResponse:
    """Assemble the per-task response body without wrapping in JSONResponse."""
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


def _predict_response(
    *,
    req,
    result: PredictResult,
    model_info: PredictModelInfo,
    cache_info: PredictCacheInfo,
    alias: str | None = None,
    model_name: str | None = None,
    adapter_class: str | None = None,
    start_time: float,
) -> JSONResponse:
    """Wrap :func:`_build_body` in a :class:`JSONResponse` with
    observability headers.

    Headers injected (M4 §9)
    -------------------------
    ``X-Model-Name``
        Model name string (alias path only).
    ``X-Model-Version``
        Plain integer version number (spec §9).
    ``X-Model-Alias``
        The alias string that resolved to this version (alias path only).
    ``X-Model-Adapter``
        Adapter/algorithm class name.
    ``X-Cache-Hit``
        ``"true"`` or ``"false"``.
    ``X-Predict-Duration-Ms``
        Wall-clock millisecond duration of the full predict handler.
    """
    body = _build_body(
        req=req,
        result=result,
        model_info=model_info,
        cache_info=cache_info,
    )
    duration_ms = round((time.monotonic() - start_time) * 1000)

    headers: dict[str, str] = {
        "X-Model-Version": str(model_info.version),  # integer only per M4 §9
        "X-Cache-Hit": "true" if cache_info.hit else "false",
        "X-Predict-Duration-Ms": str(duration_ms),
    }
    if alias is not None:
        headers["X-Model-Alias"] = alias
    if model_name is not None:
        headers["X-Model-Name"] = model_name
    if adapter_class is not None:
        headers["X-Model-Adapter"] = adapter_class

    return JSONResponse(
        status_code=200,
        content=body.model_dump(mode="json"),
        headers=headers,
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

    _start = time.monotonic()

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

    # ── 2. Mark as legacy hit (dual-read tracking) ─────────────
    # Incremented on every /predict call (the legacy / old path).
    # When this metric stays at zero for a full deploy cycle after
    # all SDK versions have migrated to /predict/alias, the legacy
    # path can be retired together with this counter.
    legacy_registry_hits.inc()

    # ── 3. Build feature DataFrame ──────────────────────────────
    try:
        X = _build_dataframe(body)
    except PredictError as err:
        return _error_response(err)

    # ── 4. Cache lookup + load ─────────────────────────────────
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
            adopt_fn=getattr(adapter, "adopt", None),
        )
    except StorageDownloadError as err:
        return _error_response(ModelDownloadFailedError(str(err)))
    except Exception as err:  # noqa: BLE001 — joblib/PersistError land here
        return _error_response(ModelLoadFailedError(str(err)))

    # ── 5. Predict via adapter ──────────────────────────────────
    # ── M4.3 metrics: cache hit/miss ──────────────────────────────
    metrics_cache_hit.labels(hit="true" if hit else "false").inc()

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
        predict_requests.labels(path="legacy", task=body.task, code="PREDICT_FAILED").inc()
        predict_latency.labels(path="legacy").observe(time.monotonic() - _start)
        return _error_response(PredictDispatchError(str(err)))

    # ── 5. Cross-check task alignment ───────────────────────────
    try:
        _validate_task_matches_result(body.task, result)
    except PredictError as err:
        predict_requests.labels(path="legacy", task=body.task, code=err.code).inc()
        predict_latency.labels(path="legacy").observe(time.monotonic() - _start)
        return _error_response(err)

    # ── 6. Metrics: success + latency ────────────────────────────
    elapsed = time.monotonic() - _start
    predict_requests.labels(path="legacy", task=body.task, code="ok").inc()
    predict_latency.labels(path="legacy").observe(elapsed)

    return _predict_response(
        req=body,
        result=result,
        model_info=PredictModelInfo(
            id=body.model_id,
            version=body.version,
            sha256=entry.sha256,
            size_bytes=entry.size_bytes,
        ),
        cache_info=PredictCacheInfo(hit=hit),
        model_name=None,         # legacy path: no model name available
        adapter_class=str(body.algorithm),
        start_time=_start,
    )


# ──────────────────────────────────────────────────────────────────
# M4 — POST /predict/alias
# ──────────────────────────────────────────────────────────────────


@router.post(
    "/predict/alias",
    status_code=status.HTTP_200_OK,
    response_model=PredictResponse,
    responses={
        200: {"description": "Prediction complete."},
        400: {"model": PredictErrorBody, "description": "Bad request or schema mismatch."},
        404: {"model": PredictErrorBody, "description": "Alias not found in registry."},
        500: {"model": PredictErrorBody, "description": "Internal model error."},
        502: {"model": PredictErrorBody, "description": "Storage download failed."},
        503: {"model": PredictErrorBody, "description": "Alias resolver not configured."},
    },
    summary="Predict via registry alias",
    description=(
        "Resolves the given (workspace_id, model_name, alias) triple from the"
        " in-memory alias cache and runs inference. Supports schema validation"
        " in off / soft / strict modes."
    ),
)
async def predict_via_alias(
    body: PredictByAliasRequest,
    request: Request,
    _: None = Depends(require_token),
) -> PredictResponse | JSONResponse:
    """M4 alias-based prediction endpoint.

    Full pipeline (happy path):

    1. Verify alias resolver is available (503 if DATABASE_URL_READER not set).
    2. Resolve ``(workspace_id, model_name, alias)`` via :class:`AliasResolver`
       (LRU cache; DB query on miss — single flight dedupes concurrent misses).
    3. Validate ``instances`` schema (mode from ``X-ML-Validate`` header; falls
       back to body ``validate`` field for backward compatibility).
    4. Dispatch the resolved algorithm to the adapter registry.
    5. Mint a signed download URL from Supabase Storage on model cache miss.
    6. Load model via :class:`ModelCache` (single-flight; skips download on hit).
    7. Run ``adapter.predict`` and return the standard :class:`PredictResponse`.

    Backward compatible: the existing ``POST /predict`` route is unmodified.
    """
    settings = get_settings()  # cached singleton

    _start = time.monotonic()
    alias_label = f"{body.model_name}@{body.alias}"

    # ── 0. Guard — alias resolver must be wired ──────────────────────
    resolver: AliasResolver | None = getattr(request.app.state, "alias_resolver", None)
    if resolver is None:
        return JSONResponse(
            status_code=503,
            content={
                "code": "SERVICE_UNAVAILABLE",
                "message": (
                    "Alias resolver is not configured. "
                    "Set DATABASE_URL_READER to enable /predict/alias."
                ),
            },
        )

    cache: ModelCache = request.app.state.model_cache

    # ── 1. Resolve alias → version metadata ─────────────────────────
    try:
        resolved = await resolver.resolve(
            workspace_id=str(body.workspace_id),
            model_name=body.model_name,
            alias=body.alias,
        )
    except Exception as err:  # noqa: BLE001 — psycopg errors on pool exhaustion etc.
        logger.error(
            "alias resolution DB error",
            extra={"model_name": body.model_name, "alias": body.alias, "err": str(err)},
        )
        predict_requests.labels(path="alias", task="unknown", code="RESOLUTION_FAILED").inc()
        return _error_response(ModelDownloadFailedError(
            f"Alias resolution failed: {err}"
        ))

    if resolved is None:
        return _error_response(AliasNotFoundError(
            f"Alias '{body.alias}' not found for model '{body.model_name}' "
            f"in workspace '{body.workspace_id}'."
        ))

    # ── 2. Schema validation (signature-aware) ───────────────────────
    # M4 §8: read validation mode from X-ML-Validate header first;
    # fall back to body.validate for backward compatibility.
    raw_validate_header = request.headers.get("X-ML-Validate")
    if raw_validate_header is not None:
        validate_mode_str = raw_validate_header.strip().lower()
        if validate_mode_str not in ("off", "soft", "strict"):
            validate_mode_str = "soft"
    else:
        # Backward-compat: body field still accepted; emit a deprecation
        # warning so operators know to migrate to the header.
        validate_mode_str = body.validate
        if validate_mode_str != "soft":  # only warn when non-default
            logger.warning(
                "X-ML-Validate header not set; using body.validate field "
                "(deprecated — use the X-ML-Validate HTTP header instead)",
                extra={"validate": validate_mode_str},
            )

    try:
        validate_instances(
            instances=list(body.instances),
            signature_inputs=resolved.signature_inputs,
            mode=ValidationMode(validate_mode_str),
        )
    except ValidatorSchemaMismatch as err:
        return _error_response(SchemaMismatchError(str(err)))

    # ── 3. Adapter lookup ──────────────────────────────────────────
    algorithm = resolved.algorithm
    try:
        adapter = get_algorithm(algorithm)  # type: ignore[arg-type]
    except (ValueError, KeyError, FitError):
        return _error_response(UnknownAlgorithmError(
            f"Algorithm '{algorithm}' resolved from alias is not supported "
            f"by this runner version."
        ))

    expected_class = getattr(adapter, "Model", None)
    adapter_class_name = type(adapter).__name__ if not isinstance(adapter, type) else adapter.__name__

    # ── 4. Build feature DataFrame ───────────────────────────────────
    from ..schemas import PredictSignatureField  # local import to avoid circular

    signature = [
        PredictSignatureField(  # type: ignore[call-arg]
            name=f["name"],
            type=f.get("type", "string"),
            nullable=f.get("nullable", True),
        )
        for f in resolved.signature_inputs
    ]
    # Use module-level _AliasBody (defined at top of module, not per-request).
    alias_body_obj = _AliasBody(signature_inputs=signature, instances=list(body.instances))
    try:
        X = _build_dataframe(alias_body_obj)  # type: ignore[arg-type]
    except PredictError as err:
        return _error_response(err)

    # ── 5. Signed URL + model cache ─────────────────────────────────
    key = ModelCacheKey(
        workspace_id=str(body.workspace_id),
        model_id=resolved.model_id,
        version=resolved.version_number,
    )
    hit = cache.contains(key)

    # Only mint a signed URL when we actually need to download.
    if not hit:
        if not settings.supabase_url or not settings.supabase_service_role_key:
            return JSONResponse(
                status_code=503,
                content={
                    "code": "SERVICE_UNAVAILABLE",
                    "message": (
                        "SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set. "
                        "Cannot mint download URL for cache miss."
                    ),
                },
            )
        try:
            signed_url = await mint_signed_download_url(
                supabase_url=settings.supabase_url,
                service_key=settings.supabase_service_role_key,
                bucket=settings.ml_models_bucket,
                object_path=resolved.artifact_uri,
                ttl_seconds=settings.signed_url_ttl_seconds,
            )
        except SignedUrlError as err:
            logger.error(
                "signed URL minting failed",
                extra={
                    "artifact_uri": resolved.artifact_uri,
                    "status": err.status,
                },
            )
            return _error_response(ModelDownloadFailedError(
                f"Failed to mint download URL: {err}"
            ))
    else:
        signed_url = ""  # cache hit — ModelCache will skip download

    try:
        entry = await cache.get_or_load(
            key,
            signed_url=signed_url,
            expected_sha256=resolved.artifact_hash,
            expected_class=expected_class,
            adopt_fn=getattr(adapter, "adopt", None),
            version_id=resolved.version_id,   # threads through for evict_by_version_id
        )
    except StorageDownloadError as err:
        return _error_response(ModelDownloadFailedError(str(err)))
    except Exception as err:  # noqa: BLE001
        return _error_response(ModelLoadFailedError(str(err)))

    # ── M4.3 metrics: cache hit/miss ──────────────────────────────
    metrics_cache_hit.labels(hit="true" if hit else "false").inc()

    # ── 6. Predict ───────────────────────────────────────────────────
    try:
        result: PredictResult = adapter.predict(entry.model, X)
    except Exception as err:  # noqa: BLE001
        logger.exception(
            "adapter.predict failed (alias path)",
            extra={
                "algorithm": algorithm,
                "model_name": body.model_name,
                "alias": body.alias,
                "version": resolved.version_number,
            },
        )
        predict_requests.labels(path="alias", task=resolved.task, code="PREDICT_FAILED").inc()
        predict_latency.labels(path="alias").observe(time.monotonic() - _start)
        return _error_response(PredictDispatchError(str(err)))

    # ── 7. Task alignment check ────────────────────────────────────
    try:
        _validate_task_matches_result(resolved.task, result)  # type: ignore[arg-type]
    except PredictError as err:
        predict_requests.labels(path="alias", task=resolved.task, code=err.code).inc()
        predict_latency.labels(path="alias").observe(time.monotonic() - _start)
        return _error_response(err)

    # ── 8. Assemble response ─────────────────────────────────────────
    # Use module-level _AliasReq (not per-request — fixes M4 audit RR-3).
    alias_req = _AliasReq(
        workspace_id=body.workspace_id,
        model_id=resolved.model_id,
        version=resolved.version_number,
        algorithm=algorithm,
        task=resolved.task,
        instances=list(body.instances),
        signature_inputs=signature,
    )

    # ── M4.3 metrics: success + latency ────────────────────────────
    elapsed = time.monotonic() - _start
    predict_requests.labels(path="alias", task=resolved.task, code="ok").inc()
    predict_latency.labels(path="alias").observe(elapsed)

    return _predict_response(
        req=alias_req,  # type: ignore[arg-type]
        result=result,
        model_info=PredictModelInfo(
            id=resolved.model_id,  # type: ignore[arg-type]
            version=resolved.version_number,
            sha256=entry.sha256,
            size_bytes=entry.size_bytes,
        ),
        cache_info=PredictCacheInfo(hit=hit),
        alias=alias_label,
        model_name=body.model_name,
        adapter_class=adapter_class_name,
        start_time=_start,
    )

