"""Tests for app.training.persist — save/load model, metrics, importance."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from sklearn.datasets import make_classification

from app.schemas import TrainHyperparameters
from app.training.algorithms.xgboost_classifier import (
    XGBoostClassifierModel,
    fit,
)
from app.training.errors import PersistError
from app.training.persist import (
    TrainingArtifacts,
    build_metrics_payload,
    load_model,
    save_feature_importance,
    save_metrics,
    save_model,
    write_artifacts,
)


# ──────────────────────────────────────────────────────────────────
# Fixtures
# ──────────────────────────────────────────────────────────────────


def _train_a_model() -> XGBoostClassifierModel:
    X, y = make_classification(
        n_samples=200,
        n_features=4,
        n_informative=3,
        n_redundant=0,
        n_repeated=0,
        random_state=0,
    )
    cols = [f"f{i}" for i in range(4)]
    df = pd.DataFrame(X, columns=cols)
    target = pd.Series(y, name="y")

    half = len(df) // 2
    return fit(
        df.iloc[:half].reset_index(drop=True),
        target.iloc[:half].reset_index(drop=True),
        df.iloc[half:].reset_index(drop=True),
        target.iloc[half:].reset_index(drop=True),
        TrainHyperparameters(
            n_estimators=5,
            max_depth=2,
            learning_rate=0.3,
            early_stopping_rounds=None,
        ),
    )


# ──────────────────────────────────────────────────────────────────
# save_model + load_model — round-trip
# ──────────────────────────────────────────────────────────────────


def test_save_then_load_preserves_predictions(tmp_path: Path) -> None:
    model = _train_a_model()
    rng = np.random.default_rng(7)
    sample = pd.DataFrame(rng.standard_normal((10, 4)), columns=model.feature_names)
    expected = model.booster.predict(sample)

    artifact = tmp_path / "model.joblib"
    save_model(model, artifact)
    loaded = load_model(artifact)

    assert isinstance(loaded, XGBoostClassifierModel)
    assert loaded.feature_names == model.feature_names
    assert sorted(loaded.classes) == sorted(model.classes)
    np.testing.assert_array_equal(loaded.booster.predict(sample), expected)


def test_load_model_raises_persisterror_on_missing_file(tmp_path: Path) -> None:
    with pytest.raises(PersistError):
        load_model(tmp_path / "nope.joblib")


def test_load_model_returns_payload_verbatim_when_no_expected_class(tmp_path: Path) -> None:
    import joblib

    bogus = tmp_path / "bogus.joblib"
    joblib.dump({"not": "a model"}, bogus)
    loaded = load_model(bogus)
    assert loaded == {"not": "a model"}


def test_load_model_validates_expected_class(tmp_path: Path) -> None:
    import joblib

    bogus = tmp_path / "bogus.joblib"
    joblib.dump({"not": "a model"}, bogus)
    with pytest.raises(PersistError, match="expected XGBoostClassifierModel"):
        load_model(bogus, expected_class=XGBoostClassifierModel)


def test_load_model_accepts_expected_class_when_match(tmp_path: Path) -> None:
    model = _train_a_model()
    artifact = tmp_path / "model.joblib"
    save_model(model, artifact)
    loaded = load_model(artifact, expected_class=XGBoostClassifierModel)
    assert isinstance(loaded, XGBoostClassifierModel)


def test_save_model_raises_persisterror_when_dir_missing(tmp_path: Path) -> None:
    model = _train_a_model()
    target = tmp_path / "missing_dir" / "model.joblib"
    with pytest.raises(PersistError):
        save_model(model, target)


# ──────────────────────────────────────────────────────────────────
# save_metrics + save_feature_importance
# ──────────────────────────────────────────────────────────────────


def test_save_metrics_writes_canonical_json(tmp_path: Path) -> None:
    payload = {"val": {"f1": 0.91}, "test": {"f1": 0.88}}
    out = tmp_path / "metrics.json"
    save_metrics(payload, out)

    parsed = json.loads(out.read_text("utf-8"))
    assert parsed == payload
    # sort_keys → deterministic order on disk.
    raw = out.read_text("utf-8")
    assert raw.index('"test"') < raw.index('"val"')


def test_save_metrics_handles_numpy_scalars(tmp_path: Path) -> None:
    payload = {"acc": float(np.float32(0.91))}
    out = tmp_path / "metrics.json"
    save_metrics(payload, out)
    parsed = json.loads(out.read_text("utf-8"))
    assert parsed["acc"] == pytest.approx(0.91, abs=1e-6)


def test_save_feature_importance_writes_list(tmp_path: Path) -> None:
    importance = [
        {"feature": "f0", "importance": 0.7, "rank": 1},
        {"feature": "f1", "importance": 0.3, "rank": 2},
    ]
    out = tmp_path / "importance.json"
    save_feature_importance(importance, out)
    parsed = json.loads(out.read_text("utf-8"))
    assert parsed == importance


def test_save_metrics_raises_persisterror_when_dir_missing(tmp_path: Path) -> None:
    out = tmp_path / "nope" / "metrics.json"
    with pytest.raises(PersistError):
        save_metrics({"a": 1}, out)


# ──────────────────────────────────────────────────────────────────
# build_metrics_payload
# ──────────────────────────────────────────────────────────────────


def test_build_metrics_payload_shape() -> None:
    payload = build_metrics_payload(
        val_metrics={"f1": 0.9},
        test_metrics={"f1": 0.85},
        best_params={"max_depth": 6},
        n_train=600,
        n_val=200,
        n_test=200,
        n_features=8,
        duration_ms=1234,
        algorithm="xgboost_classifier",
    )
    assert payload["algorithm"] == "xgboost_classifier"
    assert payload["val"] == {"f1": 0.9}
    assert payload["test"] == {"f1": 0.85}
    assert payload["best_params"] == {"max_depth": 6}
    assert payload["n_train"] == 600
    assert payload["n_features"] == 8


def test_build_metrics_payload_accepts_none_best_params() -> None:
    payload = build_metrics_payload(
        val_metrics={},
        test_metrics={},
        best_params=None,
        n_train=1,
        n_val=1,
        n_test=1,
        n_features=1,
        duration_ms=0,
        algorithm="xgboost_classifier",
    )
    assert payload["best_params"] is None


# ──────────────────────────────────────────────────────────────────
# write_artifacts — composes all 3 writes
# ──────────────────────────────────────────────────────────────────


def test_write_artifacts_creates_three_files(tmp_path: Path) -> None:
    model = _train_a_model()
    payload = build_metrics_payload(
        val_metrics={"f1": 0.9},
        test_metrics={"f1": 0.85},
        best_params=None,
        n_train=100,
        n_val=50,
        n_test=50,
        n_features=4,
        duration_ms=500,
        algorithm="xgboost_classifier",
    )
    importance = [{"feature": "f0", "importance": 0.5, "rank": 1}]

    paths = write_artifacts(
        model=model,
        metrics_payload=payload,
        importance=importance,
        out_dir=tmp_path,
    )

    assert isinstance(paths, TrainingArtifacts)
    assert paths.model_path.exists()
    assert paths.metrics_path.exists()
    assert paths.feature_importance_path.exists()
    assert paths.model_path.stat().st_size > 0
    assert json.loads(paths.metrics_path.read_text("utf-8")) == payload
    assert json.loads(paths.feature_importance_path.read_text("utf-8")) == importance


def test_write_artifacts_raises_when_out_dir_missing(tmp_path: Path) -> None:
    model = _train_a_model()
    with pytest.raises(PersistError, match="out_dir"):
        write_artifacts(
            model=model,
            metrics_payload={},
            importance=[],
            out_dir=tmp_path / "ghost",
        )
