"""Tests for the boosting-family adapters (PR4.5.2).

Covers LightGBM + CatBoost classifier/regressor and the new XGBoost
regressor + multiclass classifier paths. Keep models tiny (≤10 trees,
≤3 depth) so the suite runs sub-second per algorithm.
"""

from __future__ import annotations

import math

import numpy as np
import pandas as pd
import pytest
from sklearn.datasets import make_classification, make_regression

from app.schemas import TrainHyperparameters
from app.training.algorithms import (
    ALGORITHMS,
    catboost_classifier,
    catboost_regressor,
    get_algorithm,
    lightgbm_classifier,
    lightgbm_regressor,
    xgboost_classifier,
    xgboost_regressor,
)
from app.training.errors import FitError


# ──────────────────────────────────────────────────────────────────
# Fixtures
# ──────────────────────────────────────────────────────────────────


def _hp() -> TrainHyperparameters:
    return TrainHyperparameters(
        n_estimators=10,
        max_depth=3,
        learning_rate=0.3,
        early_stopping_rounds=None,
    )


def _binary_split(seed: int = 0):
    X, y = make_classification(
        n_samples=200,
        n_features=4,
        n_informative=3,
        n_redundant=0,
        n_repeated=0,
        random_state=seed,
    )
    cols = [f"f{i}" for i in range(4)]
    df = pd.DataFrame(X, columns=cols)
    target = pd.Series(y, name="y")
    half = len(df) // 2
    return (
        df.iloc[:half].reset_index(drop=True),
        target.iloc[:half].reset_index(drop=True),
        df.iloc[half:].reset_index(drop=True),
        target.iloc[half:].reset_index(drop=True),
    )


def _multiclass_split(n_classes: int = 3, seed: int = 0):
    X, y = make_classification(
        n_samples=300,
        n_features=6,
        n_informative=4,
        n_redundant=0,
        n_repeated=0,
        n_classes=n_classes,
        n_clusters_per_class=1,
        random_state=seed,
    )
    cols = [f"f{i}" for i in range(6)]
    df = pd.DataFrame(X, columns=cols)
    target = pd.Series(y, name="y")
    half = len(df) // 2
    return (
        df.iloc[:half].reset_index(drop=True),
        target.iloc[:half].reset_index(drop=True),
        df.iloc[half:].reset_index(drop=True),
        target.iloc[half:].reset_index(drop=True),
    )


def _regression_split(seed: int = 0):
    X, y = make_regression(
        n_samples=200,
        n_features=4,
        n_informative=3,
        noise=0.1,
        random_state=seed,
    )
    cols = [f"f{i}" for i in range(4)]
    df = pd.DataFrame(X, columns=cols)
    target = pd.Series(y, name="y")
    half = len(df) // 2
    return (
        df.iloc[:half].reset_index(drop=True),
        target.iloc[:half].reset_index(drop=True),
        df.iloc[half:].reset_index(drop=True),
        target.iloc[half:].reset_index(drop=True),
    )


# ──────────────────────────────────────────────────────────────────
# Registry
# ──────────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "name",
    [
        "xgboost_classifier",
        "xgboost_regressor",
        "lightgbm_classifier",
        "lightgbm_regressor",
        "catboost_classifier",
        "catboost_regressor",
    ],
)
def test_registry_contains_each_adapter(name: str) -> None:
    assert name in ALGORITHMS
    mod = get_algorithm(name)
    assert hasattr(mod, "fit")
    assert hasattr(mod, "evaluate")
    assert hasattr(mod, "feature_importance")


# ──────────────────────────────────────────────────────────────────
# Multiclass on XGBoost (relaxed in PR4.5.2)
# ──────────────────────────────────────────────────────────────────


def test_xgboost_classifier_supports_multiclass() -> None:
    X_train, y_train, X_val, y_val = _multiclass_split(n_classes=3)
    model = xgboost_classifier.fit(X_train, y_train, X_val, y_val, _hp())

    metrics = xgboost_classifier.evaluate(model, X_val, y_val)

    assert sorted(model.classes) == [0, 1, 2]
    assert "f1_macro" in metrics
    assert "f1_weighted" in metrics
    assert "n_classes" in metrics and metrics["n_classes"] == 3.0


# ──────────────────────────────────────────────────────────────────
# LightGBM classifier
# ──────────────────────────────────────────────────────────────────


def test_lightgbm_classifier_binary() -> None:
    X_train, y_train, X_val, y_val = _binary_split()
    model = lightgbm_classifier.fit(X_train, y_train, X_val, y_val, _hp())

    metrics = lightgbm_classifier.evaluate(model, X_val, y_val)

    assert sorted(model.classes) == [0, 1]
    assert metrics["accuracy"] > 0.7
    assert "confusion_matrix_tp" in metrics


def test_lightgbm_classifier_multiclass() -> None:
    X_train, y_train, X_val, y_val = _multiclass_split(n_classes=4)
    model = lightgbm_classifier.fit(X_train, y_train, X_val, y_val, _hp())

    metrics = lightgbm_classifier.evaluate(model, X_val, y_val)

    assert metrics["n_classes"] == 4.0
    assert "f1_macro" in metrics
    assert "confusion_matrix_tp" not in metrics  # multiclass branch


def test_lightgbm_classifier_feature_importance_sorted() -> None:
    X_train, y_train, X_val, y_val = _binary_split()
    model = lightgbm_classifier.fit(X_train, y_train, X_val, y_val, _hp())
    imp = lightgbm_classifier.feature_importance(model)
    assert [r["rank"] for r in imp] == [1, 2, 3, 4]
    assert all(
        imp[i]["importance"] >= imp[i + 1]["importance"]
        for i in range(len(imp) - 1)
    )


def test_lightgbm_classifier_rejects_single_class() -> None:
    rng = np.random.default_rng(0)
    X = pd.DataFrame({"f0": rng.standard_normal(40)})
    y = pd.Series([1] * 40)
    with pytest.raises(FitError, match="2 classes"):
        lightgbm_classifier.fit(X, y, X, y, _hp())


# ──────────────────────────────────────────────────────────────────
# LightGBM regressor
# ──────────────────────────────────────────────────────────────────


def test_lightgbm_regressor_metrics_in_range() -> None:
    X_train, y_train, X_val, y_val = _regression_split()
    model = lightgbm_regressor.fit(X_train, y_train, X_val, y_val, _hp())

    metrics = lightgbm_regressor.evaluate(model, X_val, y_val)

    assert {"mse", "rmse", "mae", "r2", "mape"}.issubset(metrics.keys())
    assert metrics["mse"] >= 0
    assert metrics["r2"] > 0.5  # informative features → r2 should be solid


def test_lightgbm_regressor_feature_importance() -> None:
    X_train, y_train, X_val, y_val = _regression_split()
    model = lightgbm_regressor.fit(X_train, y_train, X_val, y_val, _hp())
    imp = lightgbm_regressor.feature_importance(model)
    assert len(imp) == 4


# ──────────────────────────────────────────────────────────────────
# CatBoost classifier
# ──────────────────────────────────────────────────────────────────


def test_catboost_classifier_binary() -> None:
    X_train, y_train, X_val, y_val = _binary_split()
    model = catboost_classifier.fit(X_train, y_train, X_val, y_val, _hp())

    metrics = catboost_classifier.evaluate(model, X_val, y_val)

    assert sorted(model.classes) == [0, 1]
    assert metrics["accuracy"] > 0.7
    assert 0.0 <= metrics["precision"] <= 1.0


def test_catboost_classifier_multiclass() -> None:
    X_train, y_train, X_val, y_val = _multiclass_split(n_classes=3)
    model = catboost_classifier.fit(X_train, y_train, X_val, y_val, _hp())

    metrics = catboost_classifier.evaluate(model, X_val, y_val)

    assert metrics["n_classes"] == 3.0
    assert "f1_macro" in metrics


def test_catboost_classifier_supports_string_labels() -> None:
    X_train, y_train, X_val, y_val = _binary_split()
    y_train_str = y_train.map({0: "no", 1: "yes"})
    y_val_str = y_val.map({0: "no", 1: "yes"})

    model = catboost_classifier.fit(X_train, y_train_str, X_val, y_val_str, _hp())
    assert sorted(model.classes) == ["no", "yes"]


def test_catboost_classifier_translates_hyperparams_correctly() -> None:
    X_train, y_train, X_val, y_val = _binary_split()
    hp = TrainHyperparameters(
        n_estimators=12,
        max_depth=4,
        learning_rate=0.25,
        early_stopping_rounds=None,
    )
    model = catboost_classifier.fit(X_train, y_train, X_val, y_val, hp)

    # CatBoost uses 'iterations' + 'depth' internally; pull them back.
    params = model.booster.get_all_params()
    assert params["iterations"] == 12
    assert params["depth"] == 4
    assert params["learning_rate"] == pytest.approx(0.25)


# ──────────────────────────────────────────────────────────────────
# CatBoost regressor
# ──────────────────────────────────────────────────────────────────


def test_catboost_regressor_metrics_in_range() -> None:
    X_train, y_train, X_val, y_val = _regression_split()
    model = catboost_regressor.fit(X_train, y_train, X_val, y_val, _hp())

    metrics = catboost_regressor.evaluate(model, X_val, y_val)

    assert metrics["r2"] > 0.5
    assert metrics["mse"] >= 0
    assert math.isfinite(metrics["rmse"])


# ──────────────────────────────────────────────────────────────────
# XGBoost regressor (added in PR4.5.2)
# ──────────────────────────────────────────────────────────────────


def test_xgboost_regressor_metrics_in_range() -> None:
    X_train, y_train, X_val, y_val = _regression_split()
    model = xgboost_regressor.fit(X_train, y_train, X_val, y_val, _hp())

    metrics = xgboost_regressor.evaluate(model, X_val, y_val)

    assert metrics["r2"] > 0.5
    imp = xgboost_regressor.feature_importance(model)
    assert len(imp) == 4
