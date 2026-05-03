"""Schema parsing + validation for Train DTOs."""

from __future__ import annotations

from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.schemas import (
    TrainArtifactTarget,
    TrainArtifactUploads,
    TrainColumn,
    TrainDoneEvent,
    TrainErrorEvent,
    TrainHpo,
    TrainHyperparameters,
    TrainProgressEvent,
    TrainRequest,
    TrainSplit,
    TrainTarget,
)


def _artifact(suffix: str) -> TrainArtifactTarget:
    return TrainArtifactTarget(
        signed_url=f"https://example.com/upload/{suffix}?token=abc",
        object_path=f"ml-artifacts/run/{suffix}",
        public_url=f"https://example.com/public/run/{suffix}",
    )


def _valid_request_kwargs() -> dict:
    return {
        "run_id": uuid4(),
        "workspace_id": uuid4(),
        "dataset_id": uuid4(),
        "snapshot_id": uuid4(),
        "snapshot_download_url": "https://example.com/parquet?token=abc",
        "algorithm": "xgboost_classifier",
        "target": TrainTarget(column="label", task="binary_classification"),
        "feature_columns": [
            TrainColumn(name="age", type="number"),
            TrainColumn(name="country", type="string"),
        ],
        "artifact_uploads": TrainArtifactUploads(
            model=_artifact("model.joblib"),
            metrics=_artifact("metrics.json"),
            feature_importance=_artifact("importance.json"),
        ),
    }


# ──────────────────────────────────────────────────────────────────
# TrainRequest — happy path + validators
# ──────────────────────────────────────────────────────────────────


def test_train_request_parses_with_defaults() -> None:
    req = TrainRequest(**_valid_request_kwargs())
    # Defaults wired correctly.
    assert req.split.train_ratio == 0.6
    assert req.split.val_ratio == 0.2
    assert req.split.test_ratio == 0.2
    assert req.hyperparameters.max_depth == 6
    assert req.hyperparameters.n_estimators == 100
    assert req.hpo.enabled is False
    assert req.hpo.n_trials == 20


def test_train_request_rejects_target_in_features() -> None:
    kwargs = _valid_request_kwargs()
    kwargs["feature_columns"] = [
        TrainColumn(name="age", type="number"),
        TrainColumn(name="label", type="string"),  # collides with target
    ]
    with pytest.raises(ValidationError) as exc:
        TrainRequest(**kwargs)
    assert "target column" in str(exc.value).lower()


def test_train_request_rejects_empty_feature_columns() -> None:
    kwargs = _valid_request_kwargs()
    kwargs["feature_columns"] = []
    with pytest.raises(ValidationError):
        TrainRequest(**kwargs)


def test_train_request_rejects_invalid_algorithm() -> None:
    kwargs = _valid_request_kwargs()
    kwargs["algorithm"] = "random_forest"
    with pytest.raises(ValidationError):
        TrainRequest(**kwargs)


def test_train_request_is_frozen() -> None:
    req = TrainRequest(**_valid_request_kwargs())
    with pytest.raises(ValidationError):
        req.algorithm = "xgboost_classifier"  # type: ignore[misc]


# ──────────────────────────────────────────────────────────────────
# TrainSplit — ratios must sum to 1.0
# ──────────────────────────────────────────────────────────────────


def test_train_split_default_sums_to_one() -> None:
    s = TrainSplit()
    assert s.train_ratio + s.val_ratio + s.test_ratio == pytest.approx(1.0)


def test_train_split_rejects_ratios_that_dont_sum_to_one() -> None:
    with pytest.raises(ValidationError):
        TrainSplit(train_ratio=0.5, val_ratio=0.2, test_ratio=0.2)


def test_train_split_accepts_floating_point_tolerance() -> None:
    # 0.7 + 0.15 + 0.15 = 1.0 within 1e-6 even with float drift
    TrainSplit(train_ratio=0.7, val_ratio=0.15, test_ratio=0.15)


def test_train_split_rejects_zero_ratio() -> None:
    with pytest.raises(ValidationError):
        TrainSplit(train_ratio=0.0, val_ratio=0.5, test_ratio=0.5)


# ──────────────────────────────────────────────────────────────────
# TrainHyperparameters — bounds
# ──────────────────────────────────────────────────────────────────


def test_train_hyperparameters_rejects_out_of_range() -> None:
    with pytest.raises(ValidationError):
        TrainHyperparameters(max_depth=0)
    with pytest.raises(ValidationError):
        TrainHyperparameters(learning_rate=1.5)
    with pytest.raises(ValidationError):
        TrainHyperparameters(subsample=0.0)


def test_train_hyperparameters_early_stopping_optional() -> None:
    h = TrainHyperparameters(early_stopping_rounds=None)
    assert h.early_stopping_rounds is None


# ──────────────────────────────────────────────────────────────────
# TrainHpo
# ──────────────────────────────────────────────────────────────────


def test_train_hpo_defaults_disabled() -> None:
    h = TrainHpo()
    assert h.enabled is False
    assert h.timeout_seconds is None


def test_train_hpo_n_trials_bounds() -> None:
    with pytest.raises(ValidationError):
        TrainHpo(n_trials=0)
    with pytest.raises(ValidationError):
        TrainHpo(n_trials=999)


# ──────────────────────────────────────────────────────────────────
# SSE events
# ──────────────────────────────────────────────────────────────────


def test_progress_event_phase_only_is_valid() -> None:
    e = TrainProgressEvent(phase="claim")
    assert e.phase == "claim"
    assert e.bytes_downloaded is None


def test_progress_event_rejects_unknown_phase() -> None:
    with pytest.raises(ValidationError):
        TrainProgressEvent(phase="bogus")  # type: ignore[arg-type]


def test_progress_event_rejects_unknown_artifact_kind() -> None:
    with pytest.raises(ValidationError):
        TrainProgressEvent(phase="upload", artifact="weights")  # type: ignore[arg-type]


def test_done_event_round_trip() -> None:
    run_id = uuid4()
    e = TrainDoneEvent(
        run_id=run_id,
        model_uri="https://example.com/model.joblib",
        metrics_uri="https://example.com/metrics.json",
        feature_importance_uri="https://example.com/importance.json",
        metrics={"val_accuracy": 0.91, "test_roc_auc": 0.88},
        best_params=None,
        n_train=600,
        n_val=200,
        n_test=200,
        n_features=12,
        duration_ms=12_345,
    )
    assert e.run_id == run_id
    assert e.metrics["val_accuracy"] == pytest.approx(0.91)
    assert e.best_params is None


def test_done_event_rejects_negative_counts() -> None:
    with pytest.raises(ValidationError):
        TrainDoneEvent(
            run_id=uuid4(),
            model_uri="https://example.com/model",
            metrics_uri="https://example.com/metrics",
            feature_importance_uri="https://example.com/importance",
            metrics={},
            n_train=-1,
            n_val=0,
            n_test=0,
            n_features=1,
            duration_ms=0,
        )


def test_error_event_shape() -> None:
    e = TrainErrorEvent(code="FIT_FAILED", message="xgboost crashed")
    assert e.code == "FIT_FAILED"
    assert e.message == "xgboost crashed"


def test_done_event_is_frozen() -> None:
    e = TrainDoneEvent(
        run_id=uuid4(),
        model_uri="https://example.com/m",
        metrics_uri="https://example.com/m",
        feature_importance_uri="https://example.com/m",
        metrics={},
        n_train=1,
        n_val=1,
        n_test=1,
        n_features=1,
        duration_ms=0,
    )
    with pytest.raises(ValidationError):
        e.code = "X"  # type: ignore[misc, attr-defined]
