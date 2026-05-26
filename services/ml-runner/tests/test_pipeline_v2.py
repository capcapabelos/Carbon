"""Unit tests for app.training.pipeline_v2.train_run_v2.

The trainer, storage uploader, and PG client are all stubbed so the
tests stay sub-second and never touch AutoGluon, Supabase Storage, or
real Postgres. The focus is the orchestration contract:

- claim_run is awaited atomically; failed claim short-circuits
  without mark_failed.
- The trainer's fit() output is mapped 1:1 onto the artifact layout
  on disk + signed-URL uploads + ml_run_metrics/_artifacts rows.
- Cross-purpose invariants from the TrainRequestV2 contract are
  honoured (Pydantic enforces them at parse time; we don't re-check).
- mark_run_succeeded fires only after every persistence step.
- Any failure inside the try block triggers best-effort mark_failed.
- SHAP + predictions artifacts are only produced when the trainer
  emits them.
"""

from __future__ import annotations

import asyncio
import uuid
from pathlib import Path
from typing import Any

import pytest

from app.contracts.train_v2 import (
    ArtifactTarget,
    ArtifactUploadsV2,
    ClassificationTrainingConfig,
    DatasetColumn,
    DatasetRef,
    RegressionTrainingConfig,
    ResourceConfig,
    TabularColumnMapping,
    TrainRequestV2,
    TrainV2DoneEvent,
)
from app.node_trainer import (
    BaseTrainer,
    LeaderboardEntry,
    PredictResult,
    TrainerCapabilities,
    TrainResult,
)
from app.training.errors import ClaimRunError, TrainingError, UploadError
from app.training.pipeline_v2 import train_run_v2


# ───────────────────────────────────────────────────────────────────────
# Stubs — PG client, trainer, storage uploader, downloader
# ───────────────────────────────────────────────────────────────────────


class _FakePg:
    """In-memory replacement for AsyncPgClient. Records every call so
    individual tests can assert ordering + payload."""

    def __init__(self, claim_returns: bool = True) -> None:
        self._claim_returns = claim_returns
        self.claim_calls: list[uuid.UUID] = []
        self.metric_calls: list[tuple[uuid.UUID, list[Any]]] = []
        self.artifact_calls: list[tuple[uuid.UUID, list[Any]]] = []
        self.param_calls: list[tuple[uuid.UUID, list[Any]]] = []
        self.succeeded_calls: list[tuple[uuid.UUID, int]] = []
        self.failed_calls: list[dict[str, Any]] = []

    async def claim_run(self, run_id: uuid.UUID) -> bool:
        self.claim_calls.append(run_id)
        return self._claim_returns

    async def bulk_log_metrics(self, run_id: uuid.UUID, entries: list[Any]) -> None:
        self.metric_calls.append((run_id, list(entries)))

    async def bulk_log_artifacts(self, run_id: uuid.UUID, entries: list[Any]) -> None:
        self.artifact_calls.append((run_id, list(entries)))

    async def bulk_log_params(self, run_id: uuid.UUID, entries: list[Any]) -> None:
        self.param_calls.append((run_id, list(entries)))

    async def mark_run_succeeded(self, run_id: uuid.UUID, *, duration_ms: int) -> None:
        self.succeeded_calls.append((run_id, duration_ms))

    async def mark_run_failed(
        self,
        run_id: uuid.UUID,
        *,
        error_code: str,
        error_message: str,
        duration_ms: int,
    ) -> None:
        self.failed_calls.append({
            "run_id": run_id,
            "error_code": error_code,
            "error_message": error_message,
            "duration_ms": duration_ms,
        })


class _FakeTrainer(BaseTrainer):
    """A minimal :class:`BaseTrainer` that records calls and returns a
    canned :class:`TrainResult`. No engine, no I/O."""

    capabilities = TrainerCapabilities(
        supported_purposes=frozenset({"regression", "classification"}),
        supports_predict_proba=True,
        supports_shap=True,
        supports_feature_importance=True,
    )

    def __init__(self, result: TrainResult, fail_with: Exception | None = None) -> None:
        self._result = result
        self._fail_with = fail_with
        self.fit_calls: list[dict[str, Any]] = []

    @property
    def engine(self) -> str:
        return "fake"

    @property
    def engine_version(self) -> str:
        return "0.0.1"

    async def fit(self, request, dataset_path, *, work_dir, progress=None) -> TrainResult:
        self.fit_calls.append({
            "request_purpose": request.purpose,
            "dataset_path": dataset_path,
            "work_dir": work_dir,
        })
        if progress is not None:
            await progress({"phase": "fit", "engine": "fake", "engine_version": "0.0.1"})
        if self._fail_with is not None:
            raise self._fail_with
        return self._result

    def predict(self, instances, *, with_probabilities=False) -> PredictResult:
        return PredictResult(task="regression", predictions=[0.0] * len(instances))

    def serialize(self) -> bytes:
        return self._result.model_bytes

    @classmethod
    def deserialize(cls, blob: bytes) -> "_FakeTrainer":
        return cls(TrainResult(model_bytes=blob, leaderboard=[], engine="fake", engine_version="0.0.1"))


async def _fake_downloader(url: str, dest_path: Path, *, on_progress=None) -> None:
    """Stand-in for app.training.data.download_parquet. Writes a tiny
    file at dest_path so the trainer can read it back (most trainers
    won't actually use the file in tests since we stub fit())."""
    dest_path.write_bytes(b"fake-parquet")


async def _fake_uploader(local_path: Path, signed_url: str, *, content_type: str, on_progress=None):
    """Stand-in for storage.upload_file_to_signed_url. Records the call;
    returns a sentinel-shaped upload result the pipeline ignores."""
    _fake_uploader.calls.append({  # type: ignore[attr-defined]
        "path": local_path,
        "url": signed_url,
        "content_type": content_type,
    })


_fake_uploader.calls = []  # type: ignore[attr-defined]


# ───────────────────────────────────────────────────────────────────────
# Fixtures — canonical request payload
# ───────────────────────────────────────────────────────────────────────


def _upload(name: str) -> ArtifactTarget:
    return ArtifactTarget(
        signed_url=f"https://storage/{name}?sig=x",
        object_path=f"ws/runs/{name}.bin",
        public_url=f"https://storage/{name}",
    )


def _uploads(*, with_shap: bool = False, with_predictions: bool = False) -> ArtifactUploadsV2:
    return ArtifactUploadsV2(
        model=_upload("model"),
        metrics=_upload("metrics"),
        leaderboard=_upload("leaderboard"),
        feature_importance=_upload("feature_importance"),
        shap=_upload("shap") if with_shap else None,
        predictions=_upload("predictions") if with_predictions else None,
    )


def _regression_request(**kwargs: Any) -> TrainRequestV2:
    return TrainRequestV2(
        config_version=2,
        run_id=uuid.uuid4(),
        workspace_id=uuid.uuid4(),
        purpose="regression",
        dataset=DatasetRef(
            dataset_id=uuid.uuid4(),
            snapshot_id=uuid.uuid4(),
            download_url="https://x.parquet",
            schema=[
                DatasetColumn(name="a", type="Double", nullable=False),
                DatasetColumn(name="b", type="Double", nullable=False),
                DatasetColumn(name="target", type="Double", nullable=False),
            ],
        ),
        tabular_column_mapping=TabularColumnMapping(target_col="target"),
        regression_training_config=RegressionTrainingConfig(),
        resource_config=ResourceConfig(),
        artifact_uploads=_uploads(**kwargs),
    )


def _train_result(**overrides: Any) -> TrainResult:
    """Build a canned TrainResult. Any field can be overridden via
    kwargs (we merge into the defaults dict before constructing so
    callers can pass shap_json/predictions_json without colliding
    with the explicit keyword args)."""
    defaults: dict[str, Any] = {
        "model_bytes": b"fake-model",
        "leaderboard": [
            LeaderboardEntry(
                model="GBM",
                score_val=0.95, score_test=0.93,
                pred_time_val=0.01, pred_time_test=0.01,
                fit_time=1.0, stack_level=1, can_infer=True,
            ),
            LeaderboardEntry(
                model="XGB",
                score_val=0.92, score_test=0.91,
                pred_time_val=0.02, pred_time_test=0.02,
                fit_time=2.0, stack_level=1, can_infer=True,
            ),
        ],
        "val_metrics": {"score": 0.95},
        "test_metrics": {"score": 0.93},
        "feature_importance": {"a": 0.7, "b": 0.3},
        "n_train": 80,
        "n_val": 10,
        "n_test": 10,
        "n_features": 2,
        "best_model": "GBM",
        "engine": "fake",
        "engine_version": "0.0.1",
    }
    defaults.update(overrides)
    return TrainResult(**defaults)


# ───────────────────────────────────────────────────────────────────────
# Patch the downloader at import path used by pipeline_v2
# ───────────────────────────────────────────────────────────────────────


@pytest.fixture(autouse=True)
def _patch_download(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.training.pipeline_v2.download_parquet", _fake_downloader)
    # Reset uploader call recorder between tests.
    _fake_uploader.calls = []  # type: ignore[attr-defined]


@pytest.fixture
def fake_pg() -> _FakePg:
    return _FakePg()


@pytest.fixture
def fake_trainer() -> _FakeTrainer:
    return _FakeTrainer(_train_result())


@pytest.fixture(autouse=True)
def _patch_trainer_factory(
    monkeypatch: pytest.MonkeyPatch,
    fake_trainer: _FakeTrainer,
) -> None:
    monkeypatch.setattr(
        "app.training.pipeline_v2.get_trainer",
        lambda purpose: fake_trainer,
    )


# ───────────────────────────────────────────────────────────────────────
# Happy path
# ───────────────────────────────────────────────────────────────────────


async def test_happy_path_returns_done_event(
    fake_pg: _FakePg, fake_trainer: _FakeTrainer, tmp_path: Path,
) -> None:
    request = _regression_request()
    done = await train_run_v2(
        request,
        fake_pg,  # type: ignore[arg-type]
        storage_uploader=_fake_uploader,  # type: ignore[arg-type]
        temp_dir=tmp_path,
    )

    assert isinstance(done, TrainV2DoneEvent)
    assert done.run_id == request.run_id
    assert done.purpose == "regression"
    assert done.engine == "fake"
    assert done.engine_version == "0.0.1"
    assert done.best_model == "GBM"
    assert len(done.leaderboard) == 2
    assert done.leaderboard[0].model == "GBM"
    assert done.n_train == 80
    assert done.n_test == 10
    assert done.metrics == {"val.score": 0.95, "test.score": 0.93}

    # Lifecycle: claim → bulk_log_* → mark_succeeded, in that order.
    assert fake_pg.claim_calls == [request.run_id]
    assert len(fake_pg.metric_calls) == 1
    assert len(fake_pg.artifact_calls) == 1
    assert len(fake_pg.succeeded_calls) == 1
    assert fake_pg.failed_calls == []

    # Trainer was invoked once with the request purpose and a parquet
    # path on disk in our tmp_path.
    assert len(fake_trainer.fit_calls) == 1
    assert fake_trainer.fit_calls[0]["request_purpose"] == "regression"

    # Four artifacts uploaded (model + metrics + leaderboard + feature_importance).
    uploaded_kinds = [c["content_type"] for c in _fake_uploader.calls]
    assert uploaded_kinds.count("application/octet-stream") == 1   # model
    assert uploaded_kinds.count("application/json") == 3            # metrics + leaderboard + FI


async def test_metric_entries_are_scope_tagged(
    fake_pg: _FakePg, tmp_path: Path,
) -> None:
    request = _regression_request()
    await train_run_v2(
        request,
        fake_pg,  # type: ignore[arg-type]
        storage_uploader=_fake_uploader,  # type: ignore[arg-type]
        temp_dir=tmp_path,
    )
    run_id, entries = fake_pg.metric_calls[0]
    assert run_id == request.run_id
    keys = {e.key for e in entries}
    assert keys == {"val.score", "test.score"}


async def test_artifact_entries_include_correct_kinds_and_uris(
    fake_pg: _FakePg, tmp_path: Path,
) -> None:
    request = _regression_request()
    await train_run_v2(
        request,
        fake_pg,  # type: ignore[arg-type]
        storage_uploader=_fake_uploader,  # type: ignore[arg-type]
        temp_dir=tmp_path,
    )
    _, entries = fake_pg.artifact_calls[0]
    kinds = {e.artifact_kind for e in entries}
    assert kinds == {"model", "metrics", "leaderboard", "feature_importance"}
    uris = {e.uri for e in entries}
    assert all(u.startswith("https://storage/") for u in uris)


async def test_run_params_persist_identity_metadata(
    fake_pg: _FakePg, tmp_path: Path,
) -> None:
    """Phase 4.5: pipeline_v2 should write best_model + engine + engine_version
    + sample counts to ml_run_params so the Overview tab can render them
    without a leaderboard.json fetch."""
    request = _regression_request()
    await train_run_v2(
        request,
        fake_pg,  # type: ignore[arg-type]
        storage_uploader=_fake_uploader,  # type: ignore[arg-type]
        temp_dir=tmp_path,
    )
    assert len(fake_pg.param_calls) == 1
    _, params = fake_pg.param_calls[0]
    by_key = {p.key: p.value for p in params}

    # Mandatory identity fields the Overview reads.
    assert by_key["purpose"] == "regression"
    assert by_key["engine"] == "fake"
    assert by_key["engine_version"] == "0.0.1"
    assert by_key["best_model"] == "GBM"

    # Sample counts so the Foundry Parameters table can show training scale.
    assert by_key["n_train"] == "80"
    assert by_key["n_val"] == "10"
    assert by_key["n_test"] == "10"
    assert by_key["n_features"] == "2"


async def test_run_params_omit_nullable_identity_when_missing(
    fake_pg: _FakePg, tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """When the trainer doesn't report best_model / engine_version,
    those keys are simply not written (the UI degrades to '—')."""
    minimal_trainer = _FakeTrainer(_train_result(
        best_model=None,
        engine_version="",  # empty string treated as unknown
    ))
    monkeypatch.setattr("app.training.pipeline_v2.get_trainer", lambda p: minimal_trainer)

    request = _regression_request()
    await train_run_v2(
        request,
        fake_pg,  # type: ignore[arg-type]
        storage_uploader=_fake_uploader,  # type: ignore[arg-type]
        temp_dir=tmp_path,
    )
    _, params = fake_pg.param_calls[0]
    keys = {p.key for p in params}
    # Required mandatory fields always present.
    assert "purpose" in keys
    assert "engine" in keys
    assert "n_train" in keys
    # Optional ones omitted when empty.
    assert "best_model" not in keys
    assert "engine_version" not in keys


# ───────────────────────────────────────────────────────────────────────
# Optional artifacts: SHAP + predictions only when the trainer emits them
# ───────────────────────────────────────────────────────────────────────


async def test_shap_artifact_uploaded_when_trainer_produces_it(
    fake_pg: _FakePg, tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    shap_trainer = _FakeTrainer(_train_result(shap_json={"values": {"a": 0.1, "b": -0.2}}))
    monkeypatch.setattr("app.training.pipeline_v2.get_trainer", lambda p: shap_trainer)

    request = _regression_request(with_shap=True)
    await train_run_v2(
        request,
        fake_pg,  # type: ignore[arg-type]
        storage_uploader=_fake_uploader,  # type: ignore[arg-type]
        temp_dir=tmp_path,
    )
    _, entries = fake_pg.artifact_calls[0]
    kinds = {e.artifact_kind for e in entries}
    assert "shap" in kinds


async def test_predictions_artifact_uploaded_when_trainer_produces_it(
    fake_pg: _FakePg, tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    pred_trainer = _FakeTrainer(_train_result(predictions_json={"y_pred": [1.0, 2.0]}))
    monkeypatch.setattr("app.training.pipeline_v2.get_trainer", lambda p: pred_trainer)

    request = _regression_request(with_predictions=True)
    await train_run_v2(
        request,
        fake_pg,  # type: ignore[arg-type]
        storage_uploader=_fake_uploader,  # type: ignore[arg-type]
        temp_dir=tmp_path,
    )
    _, entries = fake_pg.artifact_calls[0]
    kinds = {e.artifact_kind for e in entries}
    assert "predictions" in kinds


# ───────────────────────────────────────────────────────────────────────
# Failure paths
# ───────────────────────────────────────────────────────────────────────


async def test_claim_returns_false_raises_without_mark_failed(
    tmp_path: Path,
) -> None:
    pg = _FakePg(claim_returns=False)
    request = _regression_request()
    with pytest.raises(ClaimRunError):
        await train_run_v2(
            request, pg,  # type: ignore[arg-type]
            storage_uploader=_fake_uploader,  # type: ignore[arg-type]
            temp_dir=tmp_path,
        )
    # No mark_failed for runs we never owned.
    assert pg.failed_calls == []
    assert pg.succeeded_calls == []


async def test_trainer_failure_triggers_mark_failed(
    fake_pg: _FakePg, tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    failing_trainer = _FakeTrainer(_train_result(), fail_with=ValueError("OOM"))
    monkeypatch.setattr("app.training.pipeline_v2.get_trainer", lambda p: failing_trainer)

    request = _regression_request()
    with pytest.raises(TrainingError):
        await train_run_v2(
            request, fake_pg,  # type: ignore[arg-type]
            storage_uploader=_fake_uploader,  # type: ignore[arg-type]
            temp_dir=tmp_path,
        )

    assert len(fake_pg.failed_calls) == 1
    failed = fake_pg.failed_calls[0]
    assert failed["run_id"] == request.run_id
    assert "OOM" in failed["error_message"]
    assert fake_pg.succeeded_calls == []


async def test_upload_failure_is_wrapped_and_marks_failed(
    fake_pg: _FakePg, tmp_path: Path,
) -> None:
    request = _regression_request()

    async def _broken_uploader(*args, **kwargs):  # noqa: ANN001, ARG001
        raise RuntimeError("storage went away")

    with pytest.raises(TrainingError):
        await train_run_v2(
            request, fake_pg,  # type: ignore[arg-type]
            storage_uploader=_broken_uploader,  # type: ignore[arg-type]
            temp_dir=tmp_path,
        )
    assert len(fake_pg.failed_calls) == 1


# ───────────────────────────────────────────────────────────────────────
# Work directory cleanup
# ───────────────────────────────────────────────────────────────────────


async def test_work_dir_is_cleaned_up_after_success(
    fake_pg: _FakePg, tmp_path: Path,
) -> None:
    request = _regression_request()
    await train_run_v2(
        request, fake_pg,  # type: ignore[arg-type]
        storage_uploader=_fake_uploader,  # type: ignore[arg-type]
        temp_dir=tmp_path,
    )
    # tmp_path itself stays; the per-run work dir inside it is gone.
    work_dirs = [p for p in tmp_path.iterdir() if p.name.startswith("train-v2-")]
    assert work_dirs == [], f"work dirs not cleaned: {work_dirs}"


async def test_work_dir_is_cleaned_up_after_failure(
    tmp_path: Path,
) -> None:
    pg = _FakePg(claim_returns=False)
    request = _regression_request()
    with pytest.raises(ClaimRunError):
        await train_run_v2(
            request, pg,  # type: ignore[arg-type]
            storage_uploader=_fake_uploader,  # type: ignore[arg-type]
            temp_dir=tmp_path,
        )
    work_dirs = [p for p in tmp_path.iterdir() if p.name.startswith("train-v2-")]
    assert work_dirs == []
