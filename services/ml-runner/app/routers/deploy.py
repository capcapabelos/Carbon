"""Deploy probe endpoint (Foundry-parity Fase 2).

POST /deploy/probe runs a one-shot readiness check on a model version:
load the adapter, optionally invoke ``predict`` with a synthesised row
matching the signature, and return ``ok | failed | timeout`` so Node
can transition the alias's ``deployment_state`` atomically.

The probe shares the same ModelCache and user-adapter loader as the
real predict path, so a successful probe leaves the artifact warm for
the first real request that follows. This is intentional: probe →
predict latency drops from cold-load to in-memory.

Probe stages (exposed via :class:`DeployProbeResponse.stage`):
  adapter_resolve : built-in algorithm dispatch / user-adapter prep
  download        : pull model.joblib (+ adapter.py) from Storage
  load            : joblib.load / exec user adapter source
  predict         : synth-row .predict() call (skipped if signature empty)
  complete        : all stages passed

Stage is reported even on failure so the UI can surface "failed at
load" vs "failed at predict" without parsing the error string.
"""

from __future__ import annotations

import asyncio
import logging
import time
from pathlib import Path
from typing import Any
from uuid import UUID

import pandas as pd
from fastapi import APIRouter, Depends, HTTPException, Request, status

from ..auth import require_token
from ..config import get_settings
from ..schemas import (
    DeployProbeRequest,
    DeployProbeResponse,
    LiveHealthRecord,
    ObservabilityResponse,
    PredictSignatureField,
    UndeployRequest,
    UndeployResponse,
)
from ..serving.model_cache import ModelCache, ModelCacheKey
from ..serving.user_adapter import UserAdapterLoadError, load_user_adapter
from ..storage import StorageDownloadError, download_file_from_signed_url
from ..training.algorithms import get_algorithm
from ..training.errors import FitError

logger = logging.getLogger(__name__)

router = APIRouter()


# ──────────────────────────────────────────────────────────────────
# Synthesise a probe row from the version's signature
# ──────────────────────────────────────────────────────────────────


# Zero-value table for every DataType in
# :class:`ModelSignatureField`. Used to construct a single
# DataFrame row that satisfies the adapter's input shape without
# requiring the user to ship an explicit input_example at publish time.
#
# 'category' is a legacy MLflow-ish vocabulary that predates DataType;
# we map it to a string default so old versions still probe cleanly.
_TYPE_DEFAULTS: dict[str, Any] = {
    "boolean":  False,
    "integer":  0,
    "long":     0,
    "float":    0.0,
    "double":   0.0,
    "string":   "",
    "binary":   b"",
    "datetime": "2000-01-01T00:00:00Z",
    "category": "",
}


def _synth_row(signature_inputs: list[PredictSignatureField]) -> pd.DataFrame:
    """Build a single-row DataFrame with one column per signature field
    populated with a type-appropriate zero value. Unknown types fall
    through to ``None`` so the adapter sees a nullable value rather than
    a forced 0 that might mis-cast — the probe will fail loudly if the
    adapter rejects None for that column, which is what we want."""
    row: dict[str, Any] = {}
    for field in signature_inputs:
        row[field.name] = _TYPE_DEFAULTS.get(field.type.lower())
    return pd.DataFrame([row])


# ──────────────────────────────────────────────────────────────────
# Adapter resolution + load (shared between built-in and user paths)
# ──────────────────────────────────────────────────────────────────


async def _probe_builtin(
    *,
    body: DeployProbeRequest,
    cache: ModelCache,
) -> tuple[str, bool, Any]:
    """Built-in algorithm probe path. Returns
    ``(stage_reached, cache_hit, callable_predict)`` where
    ``callable_predict`` is ``lambda df: adapter.predict(model, df)``."""

    # adapter_resolve
    try:
        adapter = get_algorithm(body.algorithm)  # type: ignore[arg-type]
    except FitError as err:
        raise ProbeError("adapter_resolve", f"unknown algorithm: {err}") from err

    expected_class = getattr(adapter, "Model", None)
    if expected_class is None:
        raise ProbeError(
            "adapter_resolve",
            f"adapter '{body.algorithm}' has no Model class",
        )

    # download + load (combined inside ModelCache.get_or_load)
    key = ModelCacheKey(
        workspace_id=str(body.workspace_id),
        model_id=str(body.model_id),
        version=body.version,
    )
    cache_hit = cache.contains(key)
    try:
        entry = await cache.get_or_load(
            key,
            signed_url=body.model_download_url,
            expected_sha256=body.expected_sha256,
            expected_class=expected_class,
        )
    except StorageDownloadError as err:
        raise ProbeError("download", str(err)) from err
    except Exception as err:  # noqa: BLE001 — joblib/PersistError land here
        raise ProbeError("load", str(err)) from err

    def _call(df: pd.DataFrame) -> Any:
        return adapter.predict(entry.model, df)

    return ("load", cache_hit, _call)


async def _probe_user_adapter(
    *,
    body: DeployProbeRequest,
    settings: Any,
) -> tuple[str, bool, Any]:
    """User-adapter probe path. Cache-hit detection is best-effort: the
    user-adapter cache lives inside ``routers/predict`` as a private
    module-level dict; we don't share it from here, so probes always
    download + exec fresh. The trade-off is acceptable — probes are
    rare (deploy / re-probe events, not per-request) and avoiding cross-
    module coupling keeps the probe handler self-contained."""

    if not settings.supabase_url or not settings.supabase_service_role_key:
        raise ProbeError(
            "adapter_resolve",
            "SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not configured",
        )

    cache_dir = Path(settings.model_cache_dir)
    cache_dir.mkdir(parents=True, exist_ok=True)
    slug = (
        f"probe__{body.workspace_id}__{body.model_id}__v{body.version}"
    )
    source_path = cache_dir / f"{slug}.adapter.py"
    model_path = cache_dir / f"{slug}.bin"

    try:
        await download_file_from_signed_url(body.adapter_source_url, source_path)  # type: ignore[arg-type]
        await download_file_from_signed_url(
            body.model_download_url,
            model_path,
            expected_sha256=body.expected_sha256,
        )
    except StorageDownloadError as err:
        raise ProbeError("download", str(err)) from err

    try:
        instance = load_user_adapter(
            source_path=source_path,
            model_path=model_path,
            class_name=body.adapter_class_name,  # type: ignore[arg-type]
        )
    except UserAdapterLoadError as err:
        raise ProbeError("load", str(err)) from err

    def _call(df: pd.DataFrame) -> Any:
        # User adapters take ``list[dict]`` per the BaseAdapter
        # contract — same as /predict/alias does.
        return instance.predict(df.to_dict(orient="records"))

    # User-adapter probe always counts as a miss — we don't reach into
    # the predict module's private cache from here.
    return ("load", False, _call)


# ──────────────────────────────────────────────────────────────────
# Probe error
# ──────────────────────────────────────────────────────────────────


class ProbeError(Exception):
    """Raised by the probe helpers with the stage where the failure
    happened. The handler maps it to a clean ``DeployProbeResponse``."""

    def __init__(self, stage: str, message: str) -> None:
        super().__init__(message)
        self.stage = stage
        self.message = message


# ──────────────────────────────────────────────────────────────────
# Route
# ──────────────────────────────────────────────────────────────────


@router.post(
    "/deploy/probe",
    dependencies=[Depends(require_token)],
    response_model=DeployProbeResponse,
    status_code=status.HTTP_200_OK,
    summary="Readiness probe for a deployed model version",
)
async def post_deploy_probe(
    body: DeployProbeRequest,
    request: Request,
) -> DeployProbeResponse:
    """Run a one-shot load + (optional) predict against a model version.

    Always returns HTTP 200 with the result in the body — Node treats
    ``status='failed'`` as a normal probe outcome (records it via
    ``ml_record_deployment_health``), not a transport error. A non-200
    here would indicate a runner-level fault (no cache, auth failure)
    and is reserved for genuinely broken state.
    """
    cache: ModelCache | None = getattr(request.app.state, "model_cache", None)
    if cache is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="model_cache_unavailable",
        )

    settings = get_settings()
    start = time.monotonic()

    async def _run_probe() -> tuple[str, bool]:
        is_user_adapter = bool(body.adapter_source_url)
        if is_user_adapter:
            return await _probe_user_adapter(body=body, settings=settings)
        return await _probe_builtin(body=body, cache=cache)

    # Wall-clock budget for the whole probe. Timeout still returns 200
    # — the body carries status='timeout' so Node can persist that
    # outcome via ml_record_deployment_health.
    try:
        load_stage, cache_hit, call_predict = await asyncio.wait_for(
            _run_probe(),
            timeout=body.timeout_seconds,
        )
    except asyncio.TimeoutError:
        latency_ms = round((time.monotonic() - start) * 1000)
        logger.warning(
            "deploy probe timed out during load",
            extra={
                "workspace_id": str(body.workspace_id),
                "model_id": str(body.model_id),
                "version": body.version,
                "timeout_seconds": body.timeout_seconds,
            },
        )
        return DeployProbeResponse(
            status="timeout",
            error=f"probe exceeded {body.timeout_seconds}s during load",
            stage="load",
            latency_ms=latency_ms,
            cache_hit=False,
        )
    except ProbeError as err:
        latency_ms = round((time.monotonic() - start) * 1000)
        logger.info(
            "deploy probe failed",
            extra={
                "workspace_id": str(body.workspace_id),
                "model_id": str(body.model_id),
                "version": body.version,
                "stage": err.stage,
                "error": err.message[:200],
            },
        )
        return DeployProbeResponse(
            status="failed",
            error=err.message[:500],
            stage=err.stage,  # type: ignore[arg-type]
            latency_ms=latency_ms,
            cache_hit=False,
        )

    # ── Optional predict stage ──
    # No signature → load is the only signal we can give. Return ok at
    # the load stage; the operator sees "predict skipped (no signature)"
    # in the UI via the absence of stage='predict'.
    if not body.signature_inputs:
        latency_ms = round((time.monotonic() - start) * 1000)
        _pin_on_probe_ok(cache=cache, body=body)
        return DeployProbeResponse(
            status="ok",
            error=None,
            stage="load",
            latency_ms=latency_ms,
            cache_hit=cache_hit,
        )

    df = _synth_row(body.signature_inputs)

    # Wrap predict in a thread-pool (sklearn/joblib are sync) under the
    # remaining time budget.
    elapsed_so_far = time.monotonic() - start
    remaining = max(0.5, body.timeout_seconds - elapsed_so_far)

    try:
        await asyncio.wait_for(
            asyncio.to_thread(call_predict, df),
            timeout=remaining,
        )
    except asyncio.TimeoutError:
        latency_ms = round((time.monotonic() - start) * 1000)
        return DeployProbeResponse(
            status="timeout",
            error=f"predict exceeded remaining budget ({remaining:.1f}s)",
            stage="predict",
            latency_ms=latency_ms,
            cache_hit=cache_hit,
        )
    except Exception as err:  # noqa: BLE001 — adapter is user code / 3rd-party
        latency_ms = round((time.monotonic() - start) * 1000)
        logger.info(
            "deploy probe predict failed",
            extra={
                "workspace_id": str(body.workspace_id),
                "model_id": str(body.model_id),
                "version": body.version,
                "error": str(err)[:200],
            },
        )
        return DeployProbeResponse(
            status="failed",
            error=str(err)[:500],
            stage="predict",
            latency_ms=latency_ms,
            cache_hit=cache_hit,
        )

    latency_ms = round((time.monotonic() - start) * 1000)
    _pin_on_probe_ok(cache=cache, body=body)
    return DeployProbeResponse(
        status="ok",
        error=None,
        stage="complete",
        latency_ms=latency_ms,
        cache_hit=cache_hit,
    )


# ──────────────────────────────────────────────────────────────────
# H1 — Pin helper (probe ok → mark cache entry as LRU-immune)
# ──────────────────────────────────────────────────────────────────


# ──────────────────────────────────────────────────────────────────
# Undeploy — H1 close-the-loop on stop/disable
# ──────────────────────────────────────────────────────────────────


@router.post(
    "/undeploy",
    dependencies=[Depends(require_token)],
    response_model=UndeployResponse,
    status_code=status.HTTP_200_OK,
    summary="Release pin on a model version (called after disable)",
)
async def post_undeploy(
    body: UndeployRequest,
    request: Request,
) -> UndeployResponse:
    """Drop the cache pin so the slot becomes available for other
    deployments and the LRU may reclaim the entry.

    Idempotent: a no-op when the key was never pinned. Always returns
    200 — callers treat this endpoint as advisory, not a hard gate
    (the DB state is already authoritative when this is invoked)."""
    cache: ModelCache | None = getattr(request.app.state, "model_cache", None)
    if cache is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="model_cache_unavailable",
        )

    key = ModelCacheKey(
        workspace_id=str(body.workspace_id),
        model_id=str(body.model_id),
        version=body.version,
    )
    was_pinned = cache.is_pinned(key)
    cache.unpin(key)
    logger.info(
        "undeploy",
        extra={
            "workspace_id": str(body.workspace_id),
            "model_id": str(body.model_id),
            "version": body.version,
            "was_pinned": was_pinned,
        },
    )
    return UndeployResponse(
        was_pinned=was_pinned,
        pinned_count=len(cache.pinned_keys()),
    )


# ──────────────────────────────────────────────────────────────────
# Observability (H4) — snapshot of runner-side serving state
# ──────────────────────────────────────────────────────────────────


@router.get(
    "/serving/observability/{workspace_id}/{model_id}/v{version}",
    dependencies=[Depends(require_token)],
    response_model=ObservabilityResponse,
    summary="Serving-side snapshot (cache + live health) for one version",
)
async def get_serving_observability(
    workspace_id: str,
    model_id: str,
    version: int,
    request: Request,
) -> ObservabilityResponse:
    """Return cache residency + last live health probe for one model
    version. Always 200 — when the runner has no record of this triple,
    we report cache_status='absent' with null health (vs 404), so the
    Node UI can render a "cold" state without a second round-trip.

    No DB access — everything reported here comes from in-memory state
    populated by the deploy probe + warmup + health loop. Node joins
    with the DB-persisted ``ml_model_aliases.last_health_*`` columns
    for the durable record."""
    cache: ModelCache | None = getattr(request.app.state, "model_cache", None)
    if cache is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="model_cache_unavailable",
        )

    key = ModelCacheKey(
        workspace_id=workspace_id,
        model_id=model_id,
        version=int(version),
    )

    entry = cache.get_entry(key)
    if entry is None:
        return ObservabilityResponse(cache_status="absent")

    cache_status = "pinned" if cache.is_pinned(key) else "warm"

    # Pull the latest health-loop record (may be None — the first tick
    # hasn't fired yet, or this is a meta-less pin).
    from ..serving.health_loop import HealthState

    state: HealthState | None = getattr(request.app.state, "health_state", None)
    live_health: LiveHealthRecord | None = None
    if state is not None:
        rec = state.get(key)
        if rec is not None:
            live_health = LiveHealthRecord(
                checked_at_ms=rec.checked_at_ms,
                status=rec.status,  # type: ignore[arg-type]
                latency_ms=rec.latency_ms,
                error=rec.error,
            )

    return ObservabilityResponse(
        cache_status=cache_status,  # type: ignore[arg-type]
        loaded_at_ms=entry.cached_at_ms,
        size_bytes=entry.size_bytes,
        sha256=entry.sha256 or None,
        live_health=live_health,
    )


def _pin_on_probe_ok(
    *,
    cache: ModelCache,
    body: DeployProbeRequest,
) -> None:
    """Mark the cache entry as pinned so the live deployment survives
    LRU pressure from one-shot /predict callers.

    User-adapter probes are skipped here — their loaded instance lives
    in a separate cache inside ``routers/predict`` keyed on the same
    (workspace, model, version) triple but storing a different object
    shape. Pinning that path will land with H1.4 once the user-adapter
    cache adopts the same surface.

    Pin failure (``DeploymentCapacityExceeded``) is logged but does not
    fail the probe. The caller still sees status='ok' and the alias
    state flips to 'ready' — the trade-off is that under capacity the
    deployment can be evicted; an operator must raise ``max_pinned`` or
    archive an old deployment. A separate metric makes this visible
    (added in H4).

    H3: stamps the pin with ProbeMeta so the background health loop can
    re-run synth-row predicts. We don't carry a version_id here (the
    probe request doesn't know it — Node has it), so the meta sets it
    empty; the observability endpoint surfaces what it has."""
    if body.adapter_source_url:
        return

    from ..serving.model_cache import DeploymentCapacityExceeded, ProbeMeta

    pin_key = ModelCacheKey(
        workspace_id=str(body.workspace_id),
        model_id=str(body.model_id),
        version=body.version,
    )
    meta: ProbeMeta | None = None
    if body.algorithm is not None:
        # Serialise PredictSignatureField → plain dicts so the health
        # loop's _synth_row sees the same shape the warmup path uses.
        sig = [
            {
                "name": f.name,
                "type": f.type,
                "nullable": getattr(f, "nullable", True),
            }
            for f in body.signature_inputs
        ]
        meta = ProbeMeta(
            algorithm=str(body.algorithm),
            signature_inputs=sig,
            version_id="",  # not exposed by the deploy probe contract
        )
    try:
        cache.pin(pin_key, probe_meta=meta)
    except DeploymentCapacityExceeded as err:
        logger.warning(
            "deploy probe ok but pin failed",
            extra={
                "workspace_id": str(body.workspace_id),
                "model_id": str(body.model_id),
                "version": body.version,
                "pinned": err.pinned,
                "max_pinned": err.max_pinned,
            },
        )
