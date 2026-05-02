"""Tests for app.training.split.train_val_test_split."""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from app.schemas import TrainSplit, TrainTarget
from app.training.errors import DataLoadError
from app.training.split import SplitResult, train_val_test_split


def _make_balanced_df(n: int = 1000, n_features: int = 4, seed: int = 0) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    data = {f"f{i}": rng.standard_normal(n) for i in range(n_features)}
    data["y"] = rng.integers(0, 2, size=n)
    return pd.DataFrame(data)


def _features() -> list[str]:
    return [f"f{i}" for i in range(4)]


def _target() -> TrainTarget:
    return TrainTarget(column="y", task="binary_classification")


# ──────────────────────────────────────────────────────────────────
# Shape correctness
# ──────────────────────────────────────────────────────────────────


def test_default_split_yields_60_20_20() -> None:
    df = _make_balanced_df(n=1000)
    result = train_val_test_split(df, _features(), _target(), TrainSplit())

    assert isinstance(result, SplitResult)
    assert result.n_train + result.n_val + result.n_test == 1000
    # Tolerance for stratified rounding.
    assert 595 <= result.n_train <= 605
    assert 195 <= result.n_val <= 205
    assert 195 <= result.n_test <= 205


def test_custom_split_ratios_70_15_15() -> None:
    df = _make_balanced_df(n=1000)
    result = train_val_test_split(
        df,
        _features(),
        _target(),
        TrainSplit(train_ratio=0.7, val_ratio=0.15, test_ratio=0.15),
    )
    assert 695 <= result.n_train <= 705
    assert 145 <= result.n_val <= 155
    assert 145 <= result.n_test <= 155


def test_features_only_includes_listed_columns() -> None:
    df = _make_balanced_df(n=200)
    df["extra"] = 999  # should NOT appear in X_*

    result = train_val_test_split(df, _features(), _target(), TrainSplit())
    assert list(result.X_train.columns) == _features()
    assert "extra" not in result.X_train.columns
    assert "y" not in result.X_train.columns


def test_split_preserves_target_series_name() -> None:
    df = _make_balanced_df(n=200)
    result = train_val_test_split(df, _features(), _target(), TrainSplit())
    assert result.y_train.name == "y"


# ──────────────────────────────────────────────────────────────────
# Determinism + stratification
# ──────────────────────────────────────────────────────────────────


def test_split_is_deterministic_with_same_seed() -> None:
    df = _make_balanced_df(n=500)

    a = train_val_test_split(df, _features(), _target(), TrainSplit(seed=7))
    b = train_val_test_split(df, _features(), _target(), TrainSplit(seed=7))

    assert a.X_train.index.tolist() == b.X_train.index.tolist()
    assert a.y_test.tolist() == b.y_test.tolist()


def test_split_changes_with_different_seed() -> None:
    df = _make_balanced_df(n=500)

    a = train_val_test_split(df, _features(), _target(), TrainSplit(seed=1))
    b = train_val_test_split(df, _features(), _target(), TrainSplit(seed=2))

    assert a.X_train.index.tolist() != b.X_train.index.tolist()


def test_stratified_split_preserves_class_proportion() -> None:
    # Heavy imbalance: 10% positive.
    rng = np.random.default_rng(42)
    n = 2000
    df = pd.DataFrame(
        {
            "f0": rng.standard_normal(n),
            "f1": rng.standard_normal(n),
            "y": ([1] * 200) + ([0] * 1800),
        }
    )

    result = train_val_test_split(
        df,
        ["f0", "f1"],
        _target(),
        TrainSplit(stratify=True),
    )

    # Each partition should have ~10% positive class within ±2 pp.
    for series in (result.y_train, result.y_val, result.y_test):
        positive_share = series.mean()
        assert 0.08 <= positive_share <= 0.12, f"bad share: {positive_share}"


def test_split_without_stratify_can_drift_proportions() -> None:
    # Smoke: just verify the non-stratified path doesn't crash.
    df = _make_balanced_df(n=200)
    result = train_val_test_split(
        df,
        _features(),
        _target(),
        TrainSplit(stratify=False),
    )
    assert result.n_train + result.n_val + result.n_test == 200


# ──────────────────────────────────────────────────────────────────
# Error paths
# ──────────────────────────────────────────────────────────────────


def test_empty_dataframe_raises() -> None:
    empty = pd.DataFrame({"f0": pd.Series([], dtype="float64"), "y": pd.Series([], dtype="int64")})
    with pytest.raises(DataLoadError, match="empty dataframe"):
        train_val_test_split(empty, ["f0"], _target(), TrainSplit())


def test_stratify_with_undersized_minority_class_raises() -> None:
    # 1 positive vs 9 negatives: stratify cannot put a positive in every
    # partition with 60/20/20 ratios → sklearn raises ValueError → mapped.
    df = pd.DataFrame(
        {
            "f0": list(range(10)),
            "y": [1] + [0] * 9,
        }
    )
    with pytest.raises(DataLoadError):
        train_val_test_split(df, ["f0"], _target(), TrainSplit(stratify=True))


def test_tiny_dataset_produces_empty_partition_raises() -> None:
    df = pd.DataFrame({"f0": [1.0, 2.0], "y": [0, 1]})
    with pytest.raises(DataLoadError):
        train_val_test_split(df, ["f0"], _target(), TrainSplit())


# ──────────────────────────────────────────────────────────────────
# Multi-task split (PR4.5.1)
# ──────────────────────────────────────────────────────────────────


def test_regression_split_ignores_stratify() -> None:
    rng = np.random.default_rng(0)
    df = pd.DataFrame({
        "f0": rng.standard_normal(500),
        "y": rng.standard_normal(500),
    })

    result = train_val_test_split(
        df, ["f0"], TrainTarget(column="y", task="regression"), TrainSplit(),
    )

    assert result.y_train is not None
    assert result.y_val is not None
    assert result.y_test is not None
    assert result.n_train + result.n_val + result.n_test == 500


def test_multiclass_split_uses_stratify() -> None:
    rng = np.random.default_rng(0)
    df = pd.DataFrame({
        "f0": rng.standard_normal(900),
        "y": ([0] * 300) + ([1] * 300) + ([2] * 300),
    })

    result = train_val_test_split(
        df, ["f0"],
        TrainTarget(column="y", task="multiclass_classification"),
        TrainSplit(stratify=True),
    )

    # Stratified → each class share preserved.
    assert result.y_train is not None
    for series in (result.y_train, result.y_val, result.y_test):
        for cls in (0, 1, 2):
            share = (series == cls).mean()
            assert 0.30 <= share <= 0.36, f"class {cls} share={share}"


def test_clustering_split_returns_none_for_y() -> None:
    rng = np.random.default_rng(0)
    df = pd.DataFrame({
        "f0": rng.standard_normal(100),
        "f1": rng.standard_normal(100),
    })

    result = train_val_test_split(
        df, ["f0", "f1"],
        TrainTarget(column=None, task="clustering"),
        TrainSplit(),
    )

    assert result.y_train is None
    assert result.y_val is None
    assert result.y_test is None
    assert result.n_train + result.n_val + result.n_test == 100


def test_anomaly_detection_split_returns_none_for_y() -> None:
    df = pd.DataFrame({
        "f0": np.arange(100, dtype=float),
        "f1": np.arange(100, dtype=float) * 2,
    })

    result = train_val_test_split(
        df, ["f0", "f1"],
        TrainTarget(column=None, task="anomaly_detection"),
        TrainSplit(),
    )

    assert result.y_train is None and result.y_val is None and result.y_test is None
    assert result.n_train > 0 and result.n_val > 0 and result.n_test > 0
