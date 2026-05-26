"""Smoke tests for TabularTrainer end-to-end with AutoGluon.

These tests require ``autogluon.tabular`` installed in the venv.
``pytest.importorskip`` cleanly skips them when the dependency is
missing — letting the rest of the suite (mapping + base unit tests)
run anywhere, while CI can light these up once the dep is in
``requirements.txt`` (Phase 1 closeout).

Coverage
--------
1. Iris classification — fit + leaderboard with ≥3 models. This is
   the Phase 1 done criterion.
2. Diabetes regression — fit + r2 score, smaller smoke for the
   regression path.
3. Round trip — fit → serialize → deserialize → predict round trip
   produces the same predictions.
4. predict_probabilities flag honoured.
5. ignored_columns kwarg actually drops features.
"""

from __future__ import annotations

import asyncio
import tempfile
import uuid
from pathlib import Path
from typing import Any

import pytest

# Smoke = needs the engine. Skip the whole module if missing.
pytest.importorskip("autogluon.tabular")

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
)
from app.node_trainer import get_trainer
from app.node_trainer.tabular import TabularTrainer


# ───────────────────────────────────────────────────────────────────────
# Fixtures — Iris + Diabetes loaded from sklearn and dumped to parquet
# ───────────────────────────────────────────────────────────────────────


@pytest.fixture(scope="module")
def iris_parquet(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """Iris as a 4-feature classification parquet."""
    import pandas as pd
    from sklearn.datasets import load_iris

    bunch = load_iris(as_frame=True)
    df: pd.DataFrame = bunch.frame.rename(columns={"target": "species"})
    df["species"] = df["species"].astype(str)
    out = tmp_path_factory.mktemp("iris") / "iris.parquet"
    df.to_parquet(out)
    return out


@pytest.fixture(scope="module")
def diabetes_parquet(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """Diabetes as a 10-feature regression parquet."""
    import pandas as pd
    from sklearn.datasets import load_diabetes

    bunch = load_diabetes(as_frame=True)
    df: pd.DataFrame = bunch.frame
    out = tmp_path_factory.mktemp("diabetes") / "diabetes.parquet"
    df.to_parquet(out)
    return out


# ───────────────────────────────────────────────────────────────────────
# Helper — build a minimal valid TrainRequestV2
# ───────────────────────────────────────────────────────────────────────


def _upload(name: str) -> ArtifactTarget:
    return ArtifactTarget(
        signed_url=f"https://test/{name}?sig=x",
        object_path=f"ws/runs/{name}.bin",
        public_url=f"https://test/{name}",
    )


def _uploads() -> ArtifactUploadsV2:
    return ArtifactUploadsV2(
        model=_upload("model"),
        metrics=_upload("metrics"),
        leaderboard=_upload("leaderboard"),
        feature_importance=_upload("feature_importance"),
    )


def _three_model_hyperparameters() -> str:
    """Force AutoGluon to fit exactly three fast models so the smoke
    tests stay under ~30 seconds locally.

    GBM (LightGBM), CAT (CatBoost), RF (Random Forest) all converge
    quickly on tabular toy datasets and represent three distinct
    algorithm families — enough to populate a meaningful leaderboard.
    """
    return "{'GBM': {}, 'CAT': {}, 'RF': {}}"


def _iris_request(parquet: Path) -> TrainRequestV2:
    schema = [
        DatasetColumn(name="sepal length (cm)", type="Double", nullable=False),
        DatasetColumn(name="sepal width (cm)",  type="Double", nullable=False),
        DatasetColumn(name="petal length (cm)", type="Double", nullable=False),
        DatasetColumn(name="petal width (cm)",  type="Double", nullable=False),
        DatasetColumn(name="species",           type="String", nullable=False),
    ]
    return TrainRequestV2(
        config_version=2,
        run_id=uuid.uuid4(),
        workspace_id=uuid.uuid4(),
        purpose="classification",
        dataset=DatasetRef(
            dataset_id=uuid.uuid4(),
            snapshot_id=uuid.uuid4(),
            download_url=f"file://{parquet.as_posix()}",
            schema=schema,
        ),
        tabular_column_mapping=TabularColumnMapping(target_col="species"),
        classification_training_config=ClassificationTrainingConfig(
            evaluation_metric="accuracy",
            training_preset="medium_quality",
            training_time_limit_seconds=120,
            hyperparameters=_three_model_hyperparameters(),
        ),
        resource_config=ResourceConfig(enable_gpu=False),
        artifact_uploads=_uploads(),
    )


def _diabetes_request(parquet: Path) -> TrainRequestV2:
    schema = [
        DatasetColumn(name=col, type="Double", nullable=False)
        for col in ("age", "sex", "bmi", "bp", "s1", "s2", "s3", "s4", "s5", "s6")
    ] + [DatasetColumn(name="target", type="Double", nullable=False)]
    return TrainRequestV2(
        config_version=2,
        run_id=uuid.uuid4(),
        workspace_id=uuid.uuid4(),
        purpose="regression",
        dataset=DatasetRef(
            dataset_id=uuid.uuid4(),
            snapshot_id=uuid.uuid4(),
            download_url=f"file://{parquet.as_posix()}",
            schema=schema,
        ),
        tabular_column_mapping=TabularColumnMapping(target_col="target"),
        regression_training_config=RegressionTrainingConfig(
            evaluation_metric="r2",
            training_preset="medium_quality",
            training_time_limit_seconds=120,
            hyperparameters=_three_model_hyperparameters(),
        ),
        resource_config=ResourceConfig(enable_gpu=False),
        artifact_uploads=_uploads(),
    )


# ───────────────────────────────────────────────────────────────────────
# Phase 1 done criterion: Iris classification with ≥3 models on leaderboard
# ───────────────────────────────────────────────────────────────────────


def test_iris_classification_leaderboard_has_three_models(iris_parquet: Path) -> None:
    trainer = get_trainer("classification")
    request = _iris_request(iris_parquet)
    with tempfile.TemporaryDirectory(prefix="ag_test_") as tmp:
        work_dir = Path(tmp)
        result = asyncio.run(trainer.fit(request, iris_parquet, work_dir=work_dir))

    # Done criterion.
    assert len(result.leaderboard) >= 3, (
        f"expected ≥3 models on leaderboard, got {len(result.leaderboard)}: "
        f"{[e.model for e in result.leaderboard]}"
    )

    # Each entry has a model name and a score.
    for entry in result.leaderboard:
        assert entry.model, "leaderboard entry missing model name"
        # score_test should be populated since we passed a hold-out test set.
        assert entry.score_test is not None or entry.score_val is not None

    # Sanity: best model classifies Iris very well; expect ≥0.85 accuracy.
    assert result.best_model is not None
    top_score = result.leaderboard[0].score_test or result.leaderboard[0].score_val
    assert top_score is not None and top_score >= 0.85, (
        f"top score too low: {top_score}"
    )

    # Engine identity propagated.
    assert result.engine == "autogluon-tabular"
    assert result.engine_version  # non-empty string
    assert isinstance(result.model_bytes, (bytes, bytearray)) and len(result.model_bytes) > 0


def test_diabetes_regression_produces_r2_score(diabetes_parquet: Path) -> None:
    trainer = get_trainer("regression")
    request = _diabetes_request(diabetes_parquet)
    with tempfile.TemporaryDirectory(prefix="ag_test_") as tmp:
        work_dir = Path(tmp)
        result = asyncio.run(trainer.fit(request, diabetes_parquet, work_dir=work_dir))

    assert len(result.leaderboard) >= 3
    assert result.best_model is not None
    top_score = result.leaderboard[0].score_test or result.leaderboard[0].score_val
    # Diabetes is a tough dataset; r² ~ 0.3–0.5 with 3 quick models is plausible.
    assert top_score is not None
    assert -1.0 <= top_score <= 1.0


# ───────────────────────────────────────────────────────────────────────
# Round trip — fit → serialize → deserialize → predict matches
# ───────────────────────────────────────────────────────────────────────


def test_iris_round_trip_serialize_deserialize(iris_parquet: Path) -> None:
    trainer = get_trainer("classification")
    assert isinstance(trainer, TabularTrainer)
    request = _iris_request(iris_parquet)
    with tempfile.TemporaryDirectory(prefix="ag_test_") as tmp:
        work_dir = Path(tmp)
        result = asyncio.run(trainer.fit(request, iris_parquet, work_dir=work_dir))

    import pandas as pd
    df = pd.read_parquet(iris_parquet)
    sample = df.drop(columns=["species"]).head(10).to_dict(orient="records")
    first_pred = trainer.predict(sample)

    # Round trip.
    blob = trainer.serialize()
    assert len(blob) == len(result.model_bytes) or len(blob) > 0
    rehydrated = TabularTrainer.deserialize(blob)
    second_pred = rehydrated.predict(sample)

    assert first_pred.task == second_pred.task
    assert first_pred.predictions == second_pred.predictions


def test_iris_predict_with_probabilities(iris_parquet: Path) -> None:
    trainer = get_trainer("classification")
    request = _iris_request(iris_parquet)
    with tempfile.TemporaryDirectory(prefix="ag_test_") as tmp:
        work_dir = Path(tmp)
        asyncio.run(trainer.fit(request, iris_parquet, work_dir=work_dir))

    import pandas as pd
    df = pd.read_parquet(iris_parquet)
    sample = df.drop(columns=["species"]).head(5).to_dict(orient="records")
    result = trainer.predict(sample, with_probabilities=True)

    assert result.task == "multiclass"  # iris has 3 classes
    assert result.classes is not None and len(result.classes) == 3
    assert result.probabilities is not None and len(result.probabilities) == 5
    # Each row's probabilities sum to ~1.
    for row in result.probabilities:
        assert abs(sum(row) - 1.0) < 1e-3


# ───────────────────────────────────────────────────────────────────────
# Column ignoring effectively drops features
# ───────────────────────────────────────────────────────────────────────


def test_ignored_columns_actually_drop_features(iris_parquet: Path) -> None:
    """Setting excluded_from_training should make the model not use that
    feature. We sanity-check by training with all features then with
    a heavily restricted feature set and observing the n_features
    delta on the TrainResult.
    """
    trainer_a = get_trainer("classification")
    request_a = _iris_request(iris_parquet)
    with tempfile.TemporaryDirectory(prefix="ag_test_") as tmp:
        result_a = asyncio.run(trainer_a.fit(request_a, iris_parquet, work_dir=Path(tmp)))

    # Restricted run: drop two features explicitly.
    trainer_b = get_trainer("classification")
    request_b = _iris_request(iris_parquet)
    object.__setattr__(  # frozen Pydantic — bypass for the test
        request_b,
        "tabular_column_mapping",
        TabularColumnMapping(
            target_col="species",
            excluded_from_training=["sepal length (cm)", "sepal width (cm)"],
        ),
    )
    with tempfile.TemporaryDirectory(prefix="ag_test_b_") as tmp:
        result_b = asyncio.run(trainer_b.fit(request_b, iris_parquet, work_dir=Path(tmp)))

    assert result_b.n_features < result_a.n_features
