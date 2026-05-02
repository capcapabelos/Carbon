"""Tests for app.training.pipeline.train_run.

Strategy: stub :func:`download_parquet` so we can drive the pipeline
through synthetic data without spinning real HTTP. ``FakePgClient``
records lifecycle calls so we can assert on the run-state transitions.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq
import pytest

from app.schemas import (
    TrainArtifactTarget,
    TrainArtifactUploads,
    TrainColumn,
    TrainHpo,
    TrainHyperparameters,
    TrainProgressEvent,
    TrainRequest,
    TrainSplit,
    TrainTarget,
)
from app.storage import RemoteRejected, UploadResult
from app.training.errors import (
    ClaimRunError,
    DataLoadError,
    DownloadError,
    UploadError,
)
from app.training.pipeline import train_run


# ──────────────────────────────────────────────────────────────────
# Fake collaborators
# ──────────────────────────────────────────────────────────────────


class FakePgClient:
    def __init__(self, *, claim_returns: bool = True) -> None:
        self._claim_returns = claim_returns
        self.claim_calls: list[UUID] = []
        self.succeeded_calls: list[dict] = []
        self.failed_calls: list[dict] = []
        self.metric_inserts: list[tuple[UUID, list]] = []
        self.artifact_inserts: list[tuple[UUID, list]] = []

    async def claim_run(self, run_id: UUID) -> bool:
        self.claim_calls.append(run_id)
        return self._claim_returns

    async def mark_run_succeeded(self, run_id: UUID, *, duration_ms: int) -> None:
        self.succeeded_calls.append({"run_id": run_id, "duration_ms": duration_ms})

    async def mark_run_failed(
        self,
        run_id: UUID,
        *,
        error_code: str,
        error_message: str,
        duration_ms: int | None = None,
    ) -> None:
        self.failed_calls.append({
            "run_id": run_id,
            "error_code": error_code,
            "error_message": error_message,
            "duration_ms": duration_ms,
        })

    async def bulk_log_metrics(self, run_id: UUID, metrics: list) -> None:
        self.metric_inserts.append((run_id, list(metrics)))

    async def bulk_log_artifacts(self, run_id: UUID, artifacts: list) -> None:
        self.artifact_inserts.append((run_id, list(artifacts)))


def _build_request(
    *,
    n_features: int = 4,
    artifact_uploads: TrainArtifactUploads | None = None,
) -> TrainRequest:
    if artifact_uploads is None:
        def _t(name: str) -> TrainArtifactTarget:
            return TrainArtifactTarget(
                signed_url=f"https://example.com/upload/{name}?token=abc",
                object_path=f"ml-artifacts/run/{name}",
                public_url=f"https://example.com/public/run/{name}",
            )

        artifact_uploads = TrainArtifactUploads(
            model=_t("model.joblib"),
            metrics=_t("metrics.json"),
            feature_importance=_t("importance.json"),
        )

    return TrainRequest(
        run_id=uuid4(),
        workspace_id=uuid4(),
        dataset_id=uuid4(),
        snapshot_id=uuid4(),
        snapshot_download_url="https://example.com/parquet?token=xyz",
        algorithm="xgboost_classifier",
        target=TrainTarget(column="y", task="binary_classification"),
        feature_columns=[TrainColumn(name=f"f{i}", type="number") for i in range(n_features)],
        split=TrainSplit(),
        hyperparameters=TrainHyperparameters(
            n_estimators=10,
            max_depth=2,
            learning_rate=0.3,
            early_stopping_rounds=None,
        ),
        artifact_uploads=artifact_uploads,
    )


def _write_synthetic_parquet(path: Path, n: int = 600, n_features: int = 4) -> None:
    rng = np.random.default_rng(42)
    data = {f"f{i}": rng.standard_normal(n) for i in range(n_features)}
    data["y"] = rng.integers(0, 2, size=n)
    table = pa.Table.from_pandas(pd.DataFrame(data), preserve_index=False)
    pq.write_table(table, path)


@pytest.fixture
def stub_download(monkeypatch, tmp_path: Path):
    """Replace download_parquet with a function that writes a synthetic
    parquet to the destination, simulating a successful download."""

    async def fake_download(signed_url: str, dest: Path, **kwargs: Any) -> Any:
        _write_synthetic_parquet(dest)
        on_progress = kwargs.get("on_progress")
        size = dest.stat().st_size
        if on_progress is not None:
            await on_progress(size, size)

        from app.training.data import DownloadResult

        return DownloadResult(bytes_downloaded=size, sha256="0" * 64, duration_ms=1)

    monkeypatch.setattr("app.training.pipeline.download_parquet", fake_download)


@pytest.fixture
def fake_uploader():
    captured: list[dict] = []

    async def upload(local_path: Path, signed_url: str, **kwargs: Any) -> UploadResult:
        size = local_path.stat().st_size
        on_progress = kwargs.get("on_progress")
        if on_progress is not None:
            await on_progress(size, size)
        captured.append({
            "path": local_path,
            "signed_url": signed_url,
            "size": size,
        })
        return UploadResult(bytes_uploaded=size, sha256="x" * 64, duration_ms=1)

    upload.captured = captured  # type: ignore[attr-defined]
    return upload


# ──────────────────────────────────────────────────────────────────
# Happy path
# ──────────────────────────────────────────────────────────────────


async def test_train_run_completes_and_marks_succeeded(
    stub_download, fake_uploader, tmp_path: Path,
) -> None:
    pg = FakePgClient()
    req = _build_request()
    events: list[TrainProgressEvent] = []

    async def progress(e: TrainProgressEvent) -> None:
        events.append(e)

    done = await train_run(
        req,
        pg,  # type: ignore[arg-type]
        progress=progress,
        storage_uploader=fake_uploader,
        temp_dir=tmp_path,
    )

    # Run lifecycle
    assert pg.claim_calls == [req.run_id]
    assert len(pg.succeeded_calls) == 1
    assert pg.succeeded_calls[0]["run_id"] == req.run_id
    assert pg.succeeded_calls[0]["duration_ms"] == done.duration_ms
    assert not pg.failed_calls

    # Tracking inserts
    assert len(pg.metric_inserts) == 1
    assert len(pg.artifact_inserts) == 1
    metric_keys = {m.key for m in pg.metric_inserts[0][1]}
    assert any(k.startswith("val.") for k in metric_keys)
    assert any(k.startswith("test.") for k in metric_keys)

    artifact_kinds = [a.artifact_kind for a in pg.artifact_inserts[0][1]]
    assert artifact_kinds == ["other", "metric", "metric"]

    # Done event
    assert done.run_id == req.run_id
    assert done.model_uri == req.artifact_uploads.model.public_url
    assert done.n_train + done.n_val + done.n_test == 600
    assert done.n_features == 4
    assert "val.accuracy" in done.metrics
    assert "test.accuracy" in done.metrics

    # Progress phases
    phases = [e.phase for e in events]
    assert phases[0] == "claim"
    assert "download" in phases
    assert "load" in phases
    assert "split" in phases
    assert "fit" in phases
    assert "eval" in phases
    assert "upload" in phases
    assert "persist" in phases


async def test_train_run_uploads_three_artifacts_to_correct_urls(
    stub_download, fake_uploader, tmp_path: Path,
) -> None:
    pg = FakePgClient()
    req = _build_request()

    await train_run(
        req,
        pg,  # type: ignore[arg-type]
        storage_uploader=fake_uploader,
        temp_dir=tmp_path,
    )

    captured = fake_uploader.captured
    assert [c["signed_url"] for c in captured] == [
        req.artifact_uploads.model.signed_url,
        req.artifact_uploads.metrics.signed_url,
        req.artifact_uploads.feature_importance.signed_url,
    ]


async def test_train_run_cleans_up_workdir_on_success(
    stub_download, fake_uploader, tmp_path: Path,
) -> None:
    pg = FakePgClient()
    req = _build_request()

    await train_run(
        req,
        pg,  # type: ignore[arg-type]
        storage_uploader=fake_uploader,
        temp_dir=tmp_path,
    )

    assert not (tmp_path / f"train-{req.run_id}").exists()


# ──────────────────────────────────────────────────────────────────
# Failure paths
# ──────────────────────────────────────────────────────────────────


async def test_claim_run_returning_false_raises_claim_run_error(
    stub_download, fake_uploader, tmp_path: Path,
) -> None:
    pg = FakePgClient(claim_returns=False)
    req = _build_request()

    with pytest.raises(ClaimRunError):
        await train_run(
            req,
            pg,  # type: ignore[arg-type]
            storage_uploader=fake_uploader,
            temp_dir=tmp_path,
        )

    # Must NOT mark_failed — we never owned the row.
    assert not pg.failed_calls
    assert not pg.succeeded_calls


async def test_download_failure_marks_run_failed(
    monkeypatch, fake_uploader, tmp_path: Path,
) -> None:
    pg = FakePgClient()
    req = _build_request()

    async def boom(*_a: Any, **_kw: Any) -> Any:
        raise DownloadError("network rebooted")

    monkeypatch.setattr("app.training.pipeline.download_parquet", boom)

    with pytest.raises(DownloadError):
        await train_run(
            req,
            pg,  # type: ignore[arg-type]
            storage_uploader=fake_uploader,
            temp_dir=tmp_path,
        )

    assert pg.claim_calls == [req.run_id]
    assert len(pg.failed_calls) == 1
    assert pg.failed_calls[0]["error_code"] == "SNAPSHOT_DOWNLOAD_FAILED"
    assert "network rebooted" in pg.failed_calls[0]["error_message"]
    assert not pg.succeeded_calls


async def test_upload_failure_marks_run_failed(
    stub_download, tmp_path: Path,
) -> None:
    pg = FakePgClient()
    req = _build_request()

    async def failing_upload(*_a: Any, **_kw: Any) -> UploadResult:
        raise RemoteRejected("HTTP 500")

    with pytest.raises(UploadError):
        await train_run(
            req,
            pg,  # type: ignore[arg-type]
            storage_uploader=failing_upload,
            temp_dir=tmp_path,
        )

    assert pg.failed_calls
    assert pg.failed_calls[0]["error_code"] == "ARTIFACT_UPLOAD_FAILED"
    # Tracking inserts must not have run if upload failed.
    assert not pg.metric_inserts
    assert not pg.artifact_inserts


async def test_validate_schema_failure_marks_run_failed(
    monkeypatch, fake_uploader, tmp_path: Path,
) -> None:
    pg = FakePgClient()
    # Build a request whose target column is missing from the parquet.
    req = _build_request(n_features=4)

    async def fake_download_missing_target(signed_url: str, dest: Path, **kw: Any) -> Any:
        # Write a parquet that DOESN'T have a "y" column.
        rng = np.random.default_rng(0)
        df = pd.DataFrame({f"f{i}": rng.standard_normal(100) for i in range(4)})
        # Add a placeholder target with one class only — this triggers
        # validate_schema to reject (fewer than 2 classes).
        df["y"] = [0] * 100
        pq.write_table(pa.Table.from_pandas(df, preserve_index=False), dest)
        size = dest.stat().st_size
        from app.training.data import DownloadResult
        return DownloadResult(bytes_downloaded=size, sha256="0" * 64, duration_ms=1)

    monkeypatch.setattr("app.training.pipeline.download_parquet", fake_download_missing_target)

    with pytest.raises(DataLoadError):
        await train_run(
            req,
            pg,  # type: ignore[arg-type]
            storage_uploader=fake_uploader,
            temp_dir=tmp_path,
        )

    assert pg.failed_calls
    assert pg.failed_calls[0]["error_code"] == "DATA_LOAD_FAILED"


# ──────────────────────────────────────────────────────────────────
# HPO-enabled flow
# ──────────────────────────────────────────────────────────────────


async def test_train_run_with_hpo_enabled_propagates_best_params(
    stub_download, fake_uploader, tmp_path: Path,
) -> None:
    pg = FakePgClient()
    req = _build_request().model_copy(update={
        "hpo": TrainHpo(enabled=True, n_trials=2),
    })
    seen_phases: list[str] = []

    async def progress(e: TrainProgressEvent) -> None:
        seen_phases.append(e.phase)

    done = await train_run(
        req,
        pg,  # type: ignore[arg-type]
        progress=progress,
        storage_uploader=fake_uploader,
        temp_dir=tmp_path,
    )

    assert "hpo" in seen_phases
    assert done.best_params is not None
    assert "max_depth" in done.best_params
    # Tracking inserts must include the run + best_params got into metrics.json
    assert len(pg.succeeded_calls) == 1


async def test_workdir_cleaned_up_on_failure(
    monkeypatch, fake_uploader, tmp_path: Path,
) -> None:
    pg = FakePgClient()
    req = _build_request()

    async def boom(*_a: Any, **_kw: Any) -> Any:
        raise DownloadError("nope")

    monkeypatch.setattr("app.training.pipeline.download_parquet", boom)

    with pytest.raises(DownloadError):
        await train_run(
            req,
            pg,  # type: ignore[arg-type]
            storage_uploader=fake_uploader,
            temp_dir=tmp_path,
        )

    assert not (tmp_path / f"train-{req.run_id}").exists()
