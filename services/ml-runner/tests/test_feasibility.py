"""Tests for app.training.feasibility.check_feasibility."""

from __future__ import annotations

from uuid import uuid4

import numpy as np
import pandas as pd
import pytest

from app.schemas import (
    SupportedAlgorithm,
    SupportedTask,
    TrainArtifactTarget,
    TrainArtifactUploads,
    TrainColumn,
    TrainHpo,
    TrainHyperparameters,
    TrainRequest,
    TrainTarget,
)
from app.training.errors import FeasibilityError
from app.training.feasibility import (
    DEFAULT_MAX_CATEGORICAL_CARDINALITY,
    DEFAULT_MAX_DATAFRAME_BYTES,
    FeasibilityResult,
    check_feasibility,
)


# ──────────────────────────────────────────────────────────────────
# Helpers
# ──────────────────────────────────────────────────────────────────


def _artifacts() -> TrainArtifactUploads:
    def _t(n: str) -> TrainArtifactTarget:
        return TrainArtifactTarget(
            signed_url=f"https://x/{n}",
            object_path=f"p/{n}",
            public_url=f"https://p/{n}",
        )
    return TrainArtifactUploads(
        model=_t("model.joblib"),
        metrics=_t("metrics.json"),
        feature_importance=_t("importance.json"),
    )


def _request(
    *,
    algorithm: SupportedAlgorithm = "xgboost_classifier",
    task: SupportedTask = "binary_classification",
    target_column: str | None = "y",
    feature_columns: list[TrainColumn] | None = None,
    hpo: TrainHpo | None = None,
    extra: dict | None = None,
) -> TrainRequest:
    if feature_columns is None:
        feature_columns = [TrainColumn(name="f0", type="number")]
    return TrainRequest(
        run_id=uuid4(),
        workspace_id=uuid4(),
        dataset_id=uuid4(),
        snapshot_id=uuid4(),
        snapshot_download_url="https://x",
        algorithm=algorithm,
        target=TrainTarget(column=target_column, task=task),
        feature_columns=feature_columns,
        hyperparameters=TrainHyperparameters(extra=extra or {}),
        hpo=hpo or TrainHpo(),
        artifact_uploads=_artifacts(),
    )


def _balanced_binary_df(n: int = 100) -> pd.DataFrame:
    rng = np.random.default_rng(0)
    return pd.DataFrame({
        "f0": rng.standard_normal(n),
        "y": ([0] * (n // 2)) + ([1] * (n // 2)),
    })


# ──────────────────────────────────────────────────────────────────
# Happy path
# ──────────────────────────────────────────────────────────────────


def test_happy_path_returns_clean_result() -> None:
    df = _balanced_binary_df()
    result = check_feasibility(df, _request())

    assert isinstance(result, FeasibilityResult)
    assert result.warnings == []
    assert result.estimated_memory_bytes > 0


# ──────────────────────────────────────────────────────────────────
# 1. DataFrame memory cap
# ──────────────────────────────────────────────────────────────────


def test_dataframe_memory_above_cap_raises() -> None:
    df = _balanced_binary_df(n=200)
    # Force a tiny cap so even our small DF blows past it.
    with pytest.raises(FeasibilityError, match="memory") as exc:
        check_feasibility(df, _request(), max_dataframe_bytes=128)
    assert exc.value.code == "FEASIBILITY_FAILED"
    assert "MAX_DATAFRAME_BYTES" in exc.value.hint or "raise" in exc.value.hint


def test_dataframe_memory_at_default_passes() -> None:
    df = _balanced_binary_df(n=200)
    # Default cap is 4 GB — easy.
    check_feasibility(df, _request(), max_dataframe_bytes=DEFAULT_MAX_DATAFRAME_BYTES)


# ──────────────────────────────────────────────────────────────────
# 2. Min row count per task
# ──────────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "task,min_rows",
    [
        ("binary_classification", 30),
        ("multiclass_classification", 50),
        ("regression", 30),
        ("anomaly_detection", 30),
    ],
)
def test_below_min_rows_raises(task: SupportedTask, min_rows: int) -> None:
    rng = np.random.default_rng(0)
    n = min_rows - 1
    df = pd.DataFrame({"f0": rng.standard_normal(n), "y": rng.integers(0, 2, n)})
    if task == "multiclass_classification":
        df["y"] = (np.arange(n) % 3).astype(int)
    elif task == "regression":
        df["y"] = rng.standard_normal(n)

    feature_columns = [TrainColumn(name="f0", type="number")]
    target_column = "y" if task != "anomaly_detection" else None
    if task == "anomaly_detection":
        df = df.drop(columns=["y"])

    with pytest.raises(FeasibilityError, match="rows"):
        check_feasibility(
            df,
            _request(task=task, target_column=target_column, feature_columns=feature_columns),
        )


# ──────────────────────────────────────────────────────────────────
# 3. Class balance warning
# ──────────────────────────────────────────────────────────────────


def test_extreme_class_imbalance_warns() -> None:
    rng = np.random.default_rng(0)
    n = 200
    # 99% / 1% split — well below the 5% threshold.
    y = ([0] * 198) + ([1] * 2)
    df = pd.DataFrame({"f0": rng.standard_normal(n), "y": y})

    result = check_feasibility(df, _request())

    assert result.warnings  # non-empty
    assert any("share" in w for w in result.warnings)


def test_balanced_classes_no_warning() -> None:
    df = _balanced_binary_df(n=200)
    result = check_feasibility(df, _request())
    assert all("share" not in w for w in result.warnings)


# ──────────────────────────────────────────────────────────────────
# 4. KMeans n_clusters vs rows
# ──────────────────────────────────────────────────────────────────


def test_kmeans_n_clusters_above_half_rows_raises() -> None:
    rng = np.random.default_rng(0)
    df = pd.DataFrame({"f0": rng.standard_normal(20), "f1": rng.standard_normal(20)})
    request = _request(
        algorithm="kmeans",
        task="clustering",
        target_column=None,
        feature_columns=[
            TrainColumn(name="f0", type="number"),
            TrainColumn(name="f1", type="number"),
        ],
        extra={"n_clusters": 15},  # > 20/2 = 10
    )

    with pytest.raises(FeasibilityError, match="n_clusters"):
        check_feasibility(df, request)


def test_kmeans_n_clusters_within_bounds_passes() -> None:
    rng = np.random.default_rng(0)
    df = pd.DataFrame({"f0": rng.standard_normal(100), "f1": rng.standard_normal(100)})
    request = _request(
        algorithm="kmeans",
        task="clustering",
        target_column=None,
        feature_columns=[
            TrainColumn(name="f0", type="number"),
            TrainColumn(name="f1", type="number"),
        ],
        extra={"n_clusters": 5},
    )
    result = check_feasibility(df, request)
    assert result.warnings == []


def test_kmeans_without_n_clusters_does_not_double_error() -> None:
    """If n_clusters is missing, the adapter will reject later — feasibility
    should not pre-empt that with a confusing hint."""
    rng = np.random.default_rng(0)
    df = pd.DataFrame({"f0": rng.standard_normal(100), "f1": rng.standard_normal(100)})
    request = _request(
        algorithm="kmeans",
        task="clustering",
        target_column=None,
        feature_columns=[
            TrainColumn(name="f0", type="number"),
            TrainColumn(name="f1", type="number"),
        ],
        extra={},
    )
    # No FeasibilityError — adapter handles it.
    check_feasibility(df, request)


# ──────────────────────────────────────────────────────────────────
# 5. Categorical cardinality warning
# ──────────────────────────────────────────────────────────────────


def test_high_cardinality_string_column_warns() -> None:
    n = 200
    df = pd.DataFrame({
        "city": [f"city_{i}" for i in range(n)],  # 200 unique values
        "y": ([0] * (n // 2)) + ([1] * (n // 2)),
    })
    request = _request(
        feature_columns=[TrainColumn(name="city", type="string")],
    )

    result = check_feasibility(df, request, max_categorical_cardinality=50)

    assert result.warnings
    assert any("city" in w and "cardinality" in w for w in result.warnings)


def test_low_cardinality_string_column_no_warning() -> None:
    n = 200
    df = pd.DataFrame({
        "country": (["US", "ES", "FR"] * (n // 3 + 1))[:n],
        "y": ([0] * (n // 2)) + ([1] * (n // 2)),
    })
    request = _request(
        feature_columns=[TrainColumn(name="country", type="string")],
    )

    result = check_feasibility(df, request, max_categorical_cardinality=DEFAULT_MAX_CATEGORICAL_CARDINALITY)
    assert all("cardinality" not in w for w in result.warnings)


def test_numeric_columns_skip_cardinality_check() -> None:
    n = 200
    df = pd.DataFrame({
        "f0": np.arange(n),  # 200 unique numeric values
        "y": ([0] * (n // 2)) + ([1] * (n // 2)),
    })
    request = _request(feature_columns=[TrainColumn(name="f0", type="integer")])
    result = check_feasibility(df, request, max_categorical_cardinality=50)
    assert all("cardinality" not in w for w in result.warnings)


# ──────────────────────────────────────────────────────────────────
# 6. HPO viability
# ──────────────────────────────────────────────────────────────────


def test_hpo_with_too_many_trials_relative_to_rows_raises() -> None:
    df = _balanced_binary_df(n=100)
    request = _request(hpo=TrainHpo(enabled=True, n_trials=20))  # 100/20 = 5 rows/trial
    with pytest.raises(FeasibilityError, match="HPO"):
        check_feasibility(df, request)


def test_hpo_disabled_skips_check() -> None:
    df = _balanced_binary_df(n=100)
    request = _request(hpo=TrainHpo(enabled=False, n_trials=20))
    check_feasibility(df, request)


def test_hpo_with_sufficient_rows_per_trial_passes() -> None:
    df = _balanced_binary_df(n=600)
    request = _request(hpo=TrainHpo(enabled=True, n_trials=10))  # 60 rows/trial
    check_feasibility(df, request)


# ──────────────────────────────────────────────────────────────────
# Error metadata
# ──────────────────────────────────────────────────────────────────


def test_feasibility_error_carries_hint() -> None:
    df = _balanced_binary_df(n=200)
    try:
        check_feasibility(df, _request(), max_dataframe_bytes=128)
    except FeasibilityError as err:
        assert err.code == "FEASIBILITY_FAILED"
        assert err.hint  # non-empty
        assert "Hint:" in str(err)
    else:
        pytest.fail("expected FeasibilityError")
