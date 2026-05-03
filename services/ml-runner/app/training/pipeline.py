"""End-to-end /train pipeline orchestrator.

Sequence:

  claim_run (atomic UPDATE pending → running)
       │
       ▼
  download_parquet  →  load_dataframe  →  validate_schema  →  split
       │
       ▼
  algorithm.fit  →  evaluate(val)  →  evaluate(test)  →  feature_importance
       │
       ▼
  write_artifacts (model.joblib + metrics.json + importance.json)
       │
       ▼
  upload_artifacts (3 chunked PUTs to signed URLs)
       │
       ▼
  bulk_log_metrics + bulk_log_artifacts  →  mark_run_succeeded

Errors are tagged with a ``code`` so the SSE layer can report them
verbatim. The pipeline never marks_failed on :class:`ClaimRunError`
(we never owned the row); for every other failure inside the ``try``
block it best-effort marks the run failed before re-raising.

Memory footprint is dominated by the in-memory DataFrame after load.
For the 10M-row hard cap we expect 1-3 GB resident; the materialize
side keeps Parquet on disk until load. PR4.5 will add a memory cap
+ feasibility check.
"""

from __future__ import annotations

import asyncio
import logging
import math
import shutil
import time
from pathlib import Path
from typing import Awaitable, Callable

from ..config import get_settings
from ..pg import ArtifactEntry, AsyncPgClient, MetricEntry
from ..schemas import (
    TrainArtifactKind,
    TrainDoneEvent,
    TrainProgressEvent,
    TrainRequest,
)
from ..storage import upload_file_to_signed_url
from .data import download_parquet, load_dataframe, validate_schema
from .errors import (
    ClaimRunError,
    PersistError,
    TrainingError,
)
from .feasibility import check_feasibility
from .hpo import sample_hyperparameters
from .persist import build_metrics_payload, write_artifacts
from .sentry_helpers import (
    breadcrumb,
    capture_training_error,
    set_run_context,
)
from .split import train_val_test_split
from .subprocess_runner import run_train_in_subprocess
from .upload_artifacts import StorageUploader, upload_artifacts

logger = logging.getLogger(__name__)

ProgressCallback = Callable[[TrainProgressEvent], Awaitable[None]]


async def train_run(
    request: TrainRequest,
    pg: AsyncPgClient,
    *,
    progress: ProgressCallback | None = None,
    storage_uploader: StorageUploader = upload_file_to_signed_url,
    temp_dir: Path | None = None,
) -> TrainDoneEvent:
    """Run the full /train pipeline. Returns the terminal :class:`TrainDoneEvent`.

    On success: run row is ``succeeded``, 3 artifacts uploaded, metrics
    + artifact rows persisted in ``ml_run_metrics`` / ``ml_run_artifacts``.

    On failure (anything except :class:`ClaimRunError`): run row is
    ``failed`` with ``error_code`` set; partial uploads in Storage are
    tolerable (no consumer reads them).
    """
    started = time.monotonic()
    temp_dir = temp_dir or Path("/tmp")
    work_dir = temp_dir / f"train-{request.run_id}"
    work_dir.mkdir(parents=True, exist_ok=True)
    parquet_path = work_dir / "snapshot.parquet"
    artifacts_dir = work_dir / "artifacts"
    artifacts_dir.mkdir(parents=True, exist_ok=True)

    # Tag the current Sentry scope so any breadcrumb / capture
    # downstream carries this run's identity.
    set_run_context(
        run_id=request.run_id,
        algorithm=request.algorithm,
        task=request.target.task,
        hpo_enabled=request.hpo.enabled,
    )

    # ── 1. Claim. Outside the try block: if claim returns False, we
    #    never owned the run, so we must NOT mark_failed.
    if not await pg.claim_run(request.run_id):
        _cleanup_dir(work_dir)
        raise ClaimRunError(
            f"run {request.run_id} is not in 'pending' state",
        )

    if progress is not None:
        await progress(TrainProgressEvent(phase="claim"))
    breadcrumb("claim")

    try:
        # ── 2. Download snapshot Parquet ────────────────────────
        async def _download_progress(done: int, total: int) -> None:
            if progress is not None:
                await progress(TrainProgressEvent(
                    phase="download",
                    bytes_downloaded=done,
                    bytes_total=total,
                ))

        await download_parquet(
            request.snapshot_download_url,
            parquet_path,
            on_progress=_download_progress,
        )

        # ── 3. Load DataFrame + validate schema ─────────────────
        breadcrumb("download", url_present=bool(request.snapshot_download_url))
        df = await load_dataframe(parquet_path)
        if progress is not None:
            await progress(TrainProgressEvent(phase="load", rows_loaded=len(df)))
        breadcrumb("load", rows=len(df), columns=len(df.columns))

        validate_schema(df, list(request.feature_columns), request.target)

        # ── 3b. Feasibility checks (PR4.5.5) ────────────────────
        # Hard rejections raise FeasibilityError before we burn cycles
        # on a split + fit that's doomed.
        settings = get_settings()
        feasibility = check_feasibility(
            df,
            request,
            max_dataframe_bytes=settings.max_dataframe_bytes,
            max_categorical_cardinality=settings.max_categorical_cardinality,
        )
        if feasibility.warnings:
            breadcrumb(
                "feasibility_warnings",
                count=len(feasibility.warnings),
                first=feasibility.warnings[0],
            )

        # ── 4. Split ────────────────────────────────────────────
        feature_names = [c.name for c in request.feature_columns]
        split = train_val_test_split(
            df,
            feature_names,
            request.target,
            request.split,
        )
        if progress is not None:
            await progress(TrainProgressEvent(
                phase="split",
                n_train=split.n_train,
                n_val=split.n_val,
                n_test=split.n_test,
            ))
        breadcrumb(
            "split",
            n_train=split.n_train,
            n_val=split.n_val,
            n_test=split.n_test,
        )

        # ── 5a. Optional HPO ────────────────────────────────────
        effective_hp = request.hyperparameters
        best_params: dict | None = None
        if request.hpo.enabled:
            if progress is not None:
                await progress(TrainProgressEvent(
                    phase="hpo", trial_number=0, total_trials=request.hpo.n_trials,
                ))
            breadcrumb("hpo", n_trials=request.hpo.n_trials)

            async def _hpo_trial_progress(trial: int, total: int) -> None:
                if progress is not None:
                    await progress(TrainProgressEvent(
                        phase="hpo", trial_number=trial, total_trials=total,
                    ))

            hpo_result = await sample_hyperparameters(
                request.algorithm,
                split.X_train,
                split.y_train,
                split.X_val,
                split.y_val,
                task=request.target.task,
                n_trials=request.hpo.n_trials,
                timeout_seconds=request.hpo.timeout_seconds,
                seed=request.split.seed,
                on_trial_complete=_hpo_trial_progress,
            )
            effective_hp = hpo_result.best_hyperparameters
            best_params = dict(hpo_result.best_params)

        # ── 5b. Fit + eval + importance in a child process ──────
        # Subprocess gives us real cancellation (process.terminate()
        # on disconnect) and a hard memory cap (RLIMIT_AS on Linux).
        # All four operations happen in one spawn to amortize the
        # ~1s cold-start cost.
        if progress is not None:
            await progress(TrainProgressEvent(phase="fit"))
        breadcrumb("fit", subprocess=True)

        sub_result = await run_train_in_subprocess(
            request.algorithm,
            split.X_train, split.y_train,
            split.X_val, split.y_val,
            split.X_test, split.y_test,
            effective_hp,
            memory_limit_bytes=settings.max_train_memory_bytes,
            timeout_seconds=settings.train_subprocess_timeout_seconds,
            terminate_grace_seconds=settings.subprocess_terminate_grace_seconds,
        )
        model = sub_result.model
        val_metrics = sub_result.val_metrics
        test_metrics = sub_result.test_metrics
        importance = sub_result.feature_importance

        if progress is not None:
            await progress(TrainProgressEvent(phase="eval"))
        breadcrumb("eval")

        if progress is not None:
            for key, value in val_metrics.items():
                if not math.isnan(value):
                    await progress(TrainProgressEvent(
                        phase="eval", metric_key=f"val.{key}", metric_value=value,
                    ))
            for key, value in test_metrics.items():
                if not math.isnan(value):
                    await progress(TrainProgressEvent(
                        phase="eval", metric_key=f"test.{key}", metric_value=value,
                    ))

        # ── 7. Persist artifacts to local disk ──────────────────
        if progress is not None:
            await progress(TrainProgressEvent(phase="persist"))
        breadcrumb("persist")
        local_duration_ms = int((time.monotonic() - started) * 1000)
        metrics_payload = build_metrics_payload(
            val_metrics=val_metrics,
            test_metrics=test_metrics,
            best_params=best_params,
            n_train=split.n_train,
            n_val=split.n_val,
            n_test=split.n_test,
            n_features=len(feature_names),
            duration_ms=local_duration_ms,
            algorithm=request.algorithm,
        )
        local_artifacts = write_artifacts(
            model=model,
            metrics_payload=metrics_payload,
            importance=importance,
            out_dir=artifacts_dir,
        )

        # ── 8. Upload to signed URLs ────────────────────────────
        async def _upload_progress(
            kind: TrainArtifactKind, done: int, total: int,
        ) -> None:
            if progress is not None:
                await progress(TrainProgressEvent(
                    phase="upload",
                    artifact=kind,
                    bytes_uploaded=done,
                    bytes_total=total,
                ))

        uploaded = await upload_artifacts(
            local_artifacts,
            request.artifact_uploads,
            storage_uploader=storage_uploader,
            on_progress=_upload_progress,
        )

        # ── 9. Persist tracking rows + mark run succeeded ───────
        timestamp_ms = int(time.time() * 1000)
        metric_entries: list[MetricEntry] = []
        for key, value in val_metrics.items():
            if not math.isnan(value):
                metric_entries.append(MetricEntry(
                    key=f"val.{key}", value=float(value), timestamp_ms=timestamp_ms,
                ))
        for key, value in test_metrics.items():
            if not math.isnan(value):
                metric_entries.append(MetricEntry(
                    key=f"test.{key}", value=float(value), timestamp_ms=timestamp_ms,
                ))

        artifact_entries = [
            ArtifactEntry(
                name="model.joblib",
                uri=uploaded.model_uri,
                artifact_kind="other",
                hash=uploaded.model_sha256,
                content_type="application/octet-stream",
            ),
            ArtifactEntry(
                name="metrics.json",
                uri=uploaded.metrics_uri,
                artifact_kind="metric",
                hash=uploaded.metrics_sha256,
                content_type="application/json",
            ),
            ArtifactEntry(
                name="feature_importance.json",
                uri=uploaded.feature_importance_uri,
                artifact_kind="metric",
                hash=uploaded.feature_importance_sha256,
                content_type="application/json",
            ),
        ]

        try:
            await pg.bulk_log_metrics(request.run_id, metric_entries)
            await pg.bulk_log_artifacts(request.run_id, artifact_entries)
        except Exception as err:  # noqa: BLE001 — wrap as PersistError
            raise PersistError(f"tracking insert failed: {err}") from err

        final_duration_ms = int((time.monotonic() - started) * 1000)
        try:
            await pg.mark_run_succeeded(request.run_id, duration_ms=final_duration_ms)
        except RuntimeError as err:
            raise PersistError(f"mark_run_succeeded race: {err}") from err

        flat_metrics: dict[str, float] = {}
        for key, value in val_metrics.items():
            flat_metrics[f"val.{key}"] = value
        for key, value in test_metrics.items():
            flat_metrics[f"test.{key}"] = value

        result = TrainDoneEvent(
            run_id=request.run_id,
            model_uri=uploaded.model_uri,
            metrics_uri=uploaded.metrics_uri,
            feature_importance_uri=uploaded.feature_importance_uri,
            metrics=flat_metrics,
            best_params=best_params,
            n_train=split.n_train,
            n_val=split.n_val,
            n_test=split.n_test,
            n_features=len(feature_names),
            duration_ms=final_duration_ms,
        )
        logger.info(
            "train run done",
            extra={
                "run_id": str(request.run_id),
                "duration_ms": final_duration_ms,
                "n_train": split.n_train,
                "n_features": len(feature_names),
                "uploaded_bytes": uploaded.total_bytes,
            },
        )
        return result

    except TrainingError as err:
        duration_ms = int((time.monotonic() - started) * 1000)
        capture_training_error(err)
        await _mark_failed_safe(pg, request, err.code, str(err), duration_ms)
        raise
    except Exception as err:  # noqa: BLE001 — wrap unknowns
        duration_ms = int((time.monotonic() - started) * 1000)
        wrapped = TrainingError("UNKNOWN", str(err))
        capture_training_error(wrapped)
        await _mark_failed_safe(pg, request, wrapped.code, str(err), duration_ms)
        raise wrapped from err
    finally:
        _cleanup_dir(work_dir)


# ──────────────────────────────────────────────────────────────────
# Internals
# ──────────────────────────────────────────────────────────────────


async def _mark_failed_safe(
    pg: AsyncPgClient,
    request: TrainRequest,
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
            "failed to mark run failed",
            extra={"run_id": str(request.run_id), "err": str(err)},
        )


def _cleanup_dir(path: Path) -> None:
    if not path.exists():
        return
    try:
        shutil.rmtree(path)
    except OSError as err:
        logger.warning(
            "failed to cleanup train work dir",
            extra={"path": str(path), "err": str(err)},
        )


__all__ = ["ProgressCallback", "train_run"]
