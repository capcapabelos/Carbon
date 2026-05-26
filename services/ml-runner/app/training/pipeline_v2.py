"""End-to-end /train/v2 pipeline orchestrator.

Node Trainer-driven training pipeline. Mirrors :mod:`pipeline` (v1)
but consumes :class:`TrainRequestV2` and dispatches to the
engine-agnostic :class:`BaseTrainer` produced by
:func:`app.node_trainer.get_trainer`.

Sequence:

  claim_run (atomic UPDATE pending → running)
       │
       ▼
  download_parquet  →  trainer.fit(request, parquet_path, …)
       │
       ▼
  write_artifacts_to_disk  →  upload_to_signed_urls
       │
       ▼
  bulk_log_metrics + bulk_log_artifacts  →  mark_run_succeeded

Differences vs. v1:

  - Engine selection is polymorphic via :class:`BaseTrainer`; the
    pipeline never reaches for an algorithm-specific kwarg surface.
  - Six artifact slots: model + metrics + leaderboard + (optionally)
    feature_importance + shap + predictions.
  - The trainer owns split + eval + leaderboard construction; the
    pipeline owns I/O and bookkeeping.

Errors are tagged with a ``code`` so the SSE layer can report them
verbatim. The pipeline never marks failed on :class:`ClaimRunError`
(we never owned the row); for every other failure inside the ``try``
block it best-effort marks the run failed before re-raising.
"""

from __future__ import annotations

import dataclasses
import json
import logging
import shutil
import time
from pathlib import Path
from typing import Any, Awaitable, Callable

from ..contracts.train_v2 import (
    ArtifactTarget,
    TrainRequestV2,
    TrainV2ArtifactKind,
    TrainV2DoneEvent,
    TrainV2LeaderboardRow,
    TrainV2ProgressEvent,
)
from ..node_trainer import (
    BaseTrainer,
    LeaderboardEntry,
    TrainResult,
    get_trainer,
)
from ..pg import ArtifactEntry, AsyncPgClient, MetricEntry, ParamEntry
from ..storage import upload_file_to_signed_url
from .data import download_parquet
from .errors import (
    ClaimRunError,
    PersistError,
    TrainingError,
    UploadError,
)
from .upload_artifacts import StorageUploader

logger = logging.getLogger(__name__)

ProgressCallback = Callable[[TrainV2ProgressEvent], Awaitable[None]]


# ───────────────────────────────────────────────────────────────────────
# Entry point
# ───────────────────────────────────────────────────────────────────────


async def train_run_v2(
    request: TrainRequestV2,
    pg: AsyncPgClient,
    *,
    progress: ProgressCallback | None = None,
    storage_uploader: StorageUploader = upload_file_to_signed_url,
    temp_dir: Path | None = None,
) -> TrainV2DoneEvent:
    """Run the full /train/v2 pipeline. Returns the terminal :class:`TrainV2DoneEvent`.

    Lifecycle invariants:
      - On :class:`ClaimRunError` the row was never owned; do not
        mark_failed.
      - On any other failure: best-effort mark_failed, then re-raise
        wrapped in :class:`TrainingError`.
    """
    started = time.monotonic()
    temp_dir = temp_dir or Path("/tmp")
    work_dir = temp_dir / f"train-v2-{request.run_id}"
    work_dir.mkdir(parents=True, exist_ok=True)
    parquet_path = work_dir / "snapshot.parquet"
    artifacts_dir = work_dir / "artifacts"
    artifacts_dir.mkdir(parents=True, exist_ok=True)

    # ── 1. Claim ─────────────────────────────────────────────────────
    if not await pg.claim_run(request.run_id):
        _cleanup_dir(work_dir)
        raise ClaimRunError(
            f"run {request.run_id} is not in 'pending' state",
        )

    if progress is not None:
        await progress(TrainV2ProgressEvent(phase="claim"))

    trainer: BaseTrainer | None = None

    try:
        # ── 2. Download snapshot Parquet ─────────────────────────────
        async def _download_progress(done: int, total: int) -> None:
            if progress is not None:
                await progress(TrainV2ProgressEvent(
                    phase="download",
                    bytes_downloaded=done,
                    bytes_total=total,
                ))

        await download_parquet(
            request.dataset.download_url,
            parquet_path,
            on_progress=_download_progress,
        )

        if progress is not None:
            await progress(TrainV2ProgressEvent(phase="load"))

        # ── 3. Pick the trainer ──────────────────────────────────────
        trainer = get_trainer(request.purpose)

        # ── 4. Fit (engine owns split, eval, leaderboard) ────────────
        async def _trainer_progress(event: dict[str, Any]) -> None:
            if progress is None:
                return
            phase = str(event.get("phase", "fit"))
            # The trainer emits a loose dict; coerce known keys into
            # the TrainV2 progress shape and drop the rest.
            await progress(TrainV2ProgressEvent(
                phase=_coerce_phase(phase),
                fit_stage=event.get("stage"),
                rows_loaded=event.get("rows_loaded"),
                models_fitted=event.get("models_fitted"),
                engine=event.get("engine") or trainer.engine if trainer else None,
                engine_version=event.get("engine_version") or (
                    trainer.engine_version if trainer else None
                ),
            ))

        result: TrainResult = await trainer.fit(
            request,
            parquet_path,
            work_dir=work_dir,
            progress=_trainer_progress,
        )

        # ── 5. Persist artifacts to local disk ──────────────────────
        if progress is not None:
            await progress(TrainV2ProgressEvent(phase="persist"))
        local_paths = _write_local_artifacts(
            result=result,
            request=request,
            out_dir=artifacts_dir,
        )

        # ── 6. Surface eval metrics per scope (for the SSE consumer) ──
        if progress is not None:
            for scope, metrics in (("val", result.val_metrics), ("test", result.test_metrics)):
                for key, value in metrics.items():
                    await progress(TrainV2ProgressEvent(
                        phase="eval",
                        metric_scope=scope,  # type: ignore[arg-type]
                        metric_key=key,
                        metric_value=float(value),
                    ))

        # ── 7. Upload to signed URLs ─────────────────────────────────
        uploaded = await _upload_artifacts(
            local_paths=local_paths,
            request=request,
            storage_uploader=storage_uploader,
            progress=progress,
        )

        # ── 8. Persist tracking rows + mark run succeeded ────────────
        timestamp_ms = int(time.time() * 1000)
        metric_entries = _build_metric_entries(result, timestamp_ms)
        artifact_entries = _build_artifact_entries(uploaded, local_paths, result)
        param_entries = _build_param_entries(result, request)

        try:
            if metric_entries:
                await pg.bulk_log_metrics(request.run_id, metric_entries)
            if artifact_entries:
                await pg.bulk_log_artifacts(request.run_id, artifact_entries)
            if param_entries:
                await pg.bulk_log_params(request.run_id, param_entries)
        except Exception as err:  # noqa: BLE001 — wrap as PersistError
            raise PersistError(f"tracking insert failed: {err}") from err

        duration_ms = int((time.monotonic() - started) * 1000)
        try:
            await pg.mark_run_succeeded(request.run_id, duration_ms=duration_ms)
        except RuntimeError as err:
            raise PersistError(f"mark_run_succeeded race: {err}") from err

        # ── 9. Build the terminal done event ─────────────────────────
        flat_metrics: dict[str, float] = {}
        for key, val in result.val_metrics.items():
            flat_metrics[f"val.{key}"] = float(val)
        for key, val in result.test_metrics.items():
            flat_metrics[f"test.{key}"] = float(val)

        done = TrainV2DoneEvent(
            run_id=request.run_id,
            purpose=request.purpose,
            engine=result.engine,
            engine_version=result.engine_version,
            best_model=result.best_model,
            model_uri=uploaded["model"],
            metrics_uri=uploaded["metrics"],
            leaderboard_uri=uploaded["leaderboard"],
            feature_importance_uri=uploaded.get("feature_importance"),
            shap_uri=uploaded.get("shap"),
            predictions_uri=uploaded.get("predictions"),
            metrics=flat_metrics,
            leaderboard=[_to_lb_row(e) for e in result.leaderboard],
            n_train=result.n_train,
            n_val=result.n_val,
            n_test=result.n_test,
            n_features=result.n_features,
            duration_ms=duration_ms,
        )
        logger.info(
            "train_v2 run done",
            extra={
                "run_id": str(request.run_id),
                "purpose": request.purpose,
                "engine": result.engine,
                "duration_ms": duration_ms,
                "best_model": result.best_model,
                "leaderboard_size": len(result.leaderboard),
            },
        )
        return done

    except TrainingError as err:
        duration_ms = int((time.monotonic() - started) * 1000)
        await _mark_failed_safe(pg, request, err.code, str(err), duration_ms)
        raise
    except Exception as err:  # noqa: BLE001 — wrap unknowns
        duration_ms = int((time.monotonic() - started) * 1000)
        wrapped = TrainingError("UNKNOWN", str(err))
        await _mark_failed_safe(pg, request, wrapped.code, str(err), duration_ms)
        raise wrapped from err
    finally:
        _cleanup_dir(work_dir)


# ───────────────────────────────────────────────────────────────────────
# Artifact persistence — local disk
# ───────────────────────────────────────────────────────────────────────


def _write_local_artifacts(
    *,
    result: TrainResult,
    request: TrainRequestV2,
    out_dir: Path,
) -> dict[TrainV2ArtifactKind, Path]:
    """Write every available artifact to disk, return the path map.

    Model is always written (bytes from the trainer). Metrics +
    leaderboard are always written. Feature importance / SHAP /
    predictions are written only when the trainer produced them.
    """
    paths: dict[TrainV2ArtifactKind, Path] = {}

    # model — engine bytes (e.g. tarball of AutoGluon predictor dir)
    model_path = out_dir / "model.bin"
    model_path.write_bytes(result.model_bytes)
    paths["model"] = model_path

    # metrics
    metrics_payload = {
        "val": result.val_metrics,
        "test": result.test_metrics,
        "n_train": result.n_train,
        "n_val": result.n_val,
        "n_test": result.n_test,
        "n_features": result.n_features,
        "best_model": result.best_model,
        "engine": result.engine,
        "engine_version": result.engine_version,
        "purpose": request.purpose,
    }
    metrics_path = out_dir / "metrics.json"
    metrics_path.write_text(json.dumps(metrics_payload, indent=2))
    paths["metrics"] = metrics_path

    # leaderboard
    leaderboard_payload = [dataclasses.asdict(e) for e in result.leaderboard]
    leaderboard_path = out_dir / "leaderboard.json"
    leaderboard_path.write_text(json.dumps(leaderboard_payload, indent=2))
    paths["leaderboard"] = leaderboard_path

    # feature_importance (optional)
    if result.feature_importance:
        fi_path = out_dir / "feature_importance.json"
        fi_path.write_text(json.dumps(result.feature_importance, indent=2))
        paths["feature_importance"] = fi_path

    # shap (optional)
    if result.shap_json is not None:
        shap_path = out_dir / "shap.json"
        shap_path.write_text(json.dumps(result.shap_json, indent=2))
        paths["shap"] = shap_path

    # predictions (optional)
    if result.predictions_json is not None:
        pred_path = out_dir / "predictions.json"
        pred_path.write_text(json.dumps(result.predictions_json, indent=2))
        paths["predictions"] = pred_path

    return paths


# ───────────────────────────────────────────────────────────────────────
# Artifact uploads — signed URLs
# ───────────────────────────────────────────────────────────────────────


_CONTENT_TYPE_BY_KIND: dict[TrainV2ArtifactKind, str] = {
    "model":              "application/octet-stream",
    "metrics":            "application/json",
    "leaderboard":        "application/json",
    "feature_importance": "application/json",
    "shap":               "application/json",
    "predictions":        "application/json",
}


async def _upload_artifacts(
    *,
    local_paths: dict[TrainV2ArtifactKind, Path],
    request: TrainRequestV2,
    storage_uploader: StorageUploader,
    progress: ProgressCallback | None,
) -> dict[TrainV2ArtifactKind, str]:
    """Upload each present artifact to its signed URL. Returns the
    public_url per kind for ml_run_artifacts persistence."""
    uploads = request.artifact_uploads

    targets: dict[TrainV2ArtifactKind, ArtifactTarget | None] = {
        "model":              uploads.model,
        "metrics":            uploads.metrics,
        "leaderboard":        uploads.leaderboard,
        "feature_importance": uploads.feature_importance,
        "shap":               uploads.shap,
        "predictions":        uploads.predictions,
    }

    result_uris: dict[TrainV2ArtifactKind, str] = {}

    for kind, path in local_paths.items():
        target = targets.get(kind)
        if target is None:
            # No upload slot was minted for this artifact (e.g. shap
            # produced unexpectedly). Skip — the artifact stays in the
            # work_dir until cleanup.
            logger.warning(
                "no upload target for artifact",
                extra={"kind": kind, "run_id": str(request.run_id)},
            )
            continue

        async def _upload_progress(done: int, total: int, _kind: TrainV2ArtifactKind = kind) -> None:
            if progress is not None:
                await progress(TrainV2ProgressEvent(
                    phase="upload",
                    artifact=_kind,
                    bytes_uploaded=done,
                    bytes_total=total,
                ))

        try:
            await storage_uploader(
                path,
                target.signed_url,
                content_type=_CONTENT_TYPE_BY_KIND.get(kind, "application/octet-stream"),
                on_progress=_upload_progress,
            )
        except Exception as err:  # noqa: BLE001 — typed errors live in storage.py
            raise UploadError(
                f"upload failed for artifact={kind}: {err}",
            ) from err

        result_uris[kind] = target.public_url

    return result_uris


# ───────────────────────────────────────────────────────────────────────
# PG row construction
# ───────────────────────────────────────────────────────────────────────


def _build_metric_entries(result: TrainResult, timestamp_ms: int) -> list[MetricEntry]:
    """Flatten val + test scalars into ml_run_metrics rows.

    Keys are tagged with scope (``val.score``, ``test.score``). Per-
    model rows from the leaderboard are deferred to Phase 4 (the
    ml_run_leaderboard table).
    """
    entries: list[MetricEntry] = []
    for key, val in result.val_metrics.items():
        entries.append(MetricEntry(
            key=f"val.{key}", value=float(val), timestamp_ms=timestamp_ms,
        ))
    for key, val in result.test_metrics.items():
        entries.append(MetricEntry(
            key=f"test.{key}", value=float(val), timestamp_ms=timestamp_ms,
        ))
    return entries


def _build_param_entries(
    result: TrainResult,
    request: TrainRequestV2,
) -> list[ParamEntry]:
    """Persist run-level identity as ``ml_run_params`` rows.

    Closes the Phase 4.3 "best_model: —" placeholder on the Overview
    tab. Frontend helpers `deriveBestModel` and `deriveEngineIdentity`
    read these keys directly. Numeric values are stringified per the
    MLflow contract (text-only ml_run_params).
    """
    rows: list[ParamEntry] = [
        ParamEntry(key="purpose", value=str(request.purpose)),
        ParamEntry(key="engine", value=str(result.engine)),
        ParamEntry(key="n_train", value=str(result.n_train)),
        ParamEntry(key="n_val", value=str(result.n_val)),
        ParamEntry(key="n_test", value=str(result.n_test)),
        ParamEntry(key="n_features", value=str(result.n_features)),
    ]
    if result.engine_version:
        rows.append(ParamEntry(key="engine_version", value=str(result.engine_version)))
    if result.best_model:
        rows.append(ParamEntry(key="best_model", value=str(result.best_model)))
    return rows


def _build_artifact_entries(
    uploaded: dict[TrainV2ArtifactKind, str],
    local_paths: dict[TrainV2ArtifactKind, Path],
    result: TrainResult,
) -> list[ArtifactEntry]:
    """One ml_run_artifacts row per uploaded artifact.

    The ``artifact_kind`` enum was widened in migration
    ``20261101_ml_node_trainer_phase0.sql`` to include the five
    Node Trainer kinds. ``hash`` is left None for now; Phase 4 wires
    sha256 from the uploader's :class:`UploadResult`.
    """
    rows: list[ArtifactEntry] = []
    for kind, public_url in uploaded.items():
        path = local_paths.get(kind)
        size = path.stat().st_size if path and path.exists() else None
        rows.append(ArtifactEntry(
            name=f"{kind}{_default_extension(kind)}",
            uri=public_url,
            artifact_kind=_kind_to_db(kind),
            content_type=_CONTENT_TYPE_BY_KIND.get(kind, "application/octet-stream"),
            size_bytes=size,
            hash=None,
        ))
    return rows


def _kind_to_db(kind: TrainV2ArtifactKind) -> str:
    """Map the TrainV2 artifact kind onto the ml_run_artifacts.artifact_kind enum."""
    # Phase 0 migration widened the enum with all six kinds; the
    # mapping is 1:1 today. Kept as a function so a future legacy
    # bucket fallback ('other') is a one-liner.
    return kind


def _default_extension(kind: TrainV2ArtifactKind) -> str:
    if kind == "model":
        return ".bin"
    return ".json"


# ───────────────────────────────────────────────────────────────────────
# Misc helpers
# ───────────────────────────────────────────────────────────────────────


def _coerce_phase(phase: str) -> Any:
    """Map an engine-emitted phase string to a TrainV2 phase.

    Anything we don't recognise gets bucketed under ``"fit"`` so the
    consumer keeps streaming. Adding a new phase = one literal here
    and one in :class:`TrainV2ProgressEvent`.
    """
    known = {"claim", "download", "load", "fit", "leaderboard",
             "eval", "shap", "persist", "upload"}
    return phase if phase in known else "fit"


def _to_lb_row(entry: LeaderboardEntry) -> TrainV2LeaderboardRow:
    return TrainV2LeaderboardRow(
        model=entry.model,
        score_val=entry.score_val,
        score_test=entry.score_test,
        pred_time_val=entry.pred_time_val,
        pred_time_test=entry.pred_time_test,
        fit_time=entry.fit_time,
        stack_level=entry.stack_level,
        can_infer=entry.can_infer,
    )


async def _mark_failed_safe(
    pg: AsyncPgClient,
    request: TrainRequestV2,
    error_code: str,
    error_message: str,
    duration_ms: int,
) -> None:
    """Best-effort failure persistence — logs but never raises so the
    original exception keeps propagating."""
    try:
        await pg.mark_run_failed(
            request.run_id,
            error_code=error_code,
            error_message=error_message,
            duration_ms=duration_ms,
        )
    except Exception as err:  # noqa: BLE001
        logger.exception(
            "failed to mark run failed (v2)",
            extra={"run_id": str(request.run_id), "err": str(err)},
        )


def _cleanup_dir(path: Path) -> None:
    if not path.exists():
        return
    try:
        shutil.rmtree(path)
    except OSError as err:
        logger.warning(
            "failed to cleanup train v2 work dir",
            extra={"path": str(path), "err": str(err)},
        )


__all__ = ["ProgressCallback", "train_run_v2"]
