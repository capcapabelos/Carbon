"""Tests for app.training.algorithms.xgboost_classifier and the registry."""

from __future__ import annotations

import math

import numpy as np
import pandas as pd
import pytest
from sklearn.datasets import make_classification

from app.schemas import TrainHyperparameters
from app.training.algorithms import ALGORITHMS, get_algorithm
from app.training.algorithms.xgboost_classifier import (
    XGBoostClassifierModel,
    evaluate,
    feature_importance,
    fit,
)
from app.training.errors import EvalError, FitError


# ──────────────────────────────────────────────────────────────────
# Fixtures
# ──────────────────────────────────────────────────────────────────


def _make_split(seed: int = 42, n: int = 600, n_features: int = 8):
    """Synthetic binary classification split: 60/20/20."""
    X, y = make_classification(
        n_samples=n,
        n_features=n_features,
        n_informative=4,
        n_redundant=2,
        random_state=seed,
    )
    cols = [f"f{i}" for i in range(n_features)]
    df = pd.DataFrame(X, columns=cols)
    target = pd.Series(y, name="y")

    n_train = int(n * 0.6)
    n_val = int(n * 0.2)
    return (
        df.iloc[:n_train].reset_index(drop=True),
        target.iloc[:n_train].reset_index(drop=True),
        df.iloc[n_train : n_train + n_val].reset_index(drop=True),
        target.iloc[n_train : n_train + n_val].reset_index(drop=True),
        df.iloc[n_train + n_val :].reset_index(drop=True),
        target.iloc[n_train + n_val :].reset_index(drop=True),
    )


def _fast_hyperparameters() -> TrainHyperparameters:
    """Tiny model so tests stay sub-second."""
    return TrainHyperparameters(
        n_estimators=10,
        max_depth=3,
        learning_rate=0.3,
        early_stopping_rounds=None,
    )


# ──────────────────────────────────────────────────────────────────
# fit — happy path
# ──────────────────────────────────────────────────────────────────


def test_fit_returns_xgboost_classifier_model() -> None:
    X_train, y_train, X_val, y_val, _, _ = _make_split()
    model = fit(X_train, y_train, X_val, y_val, _fast_hyperparameters())

    assert isinstance(model, XGBoostClassifierModel)
    assert model.feature_names == [f"f{i}" for i in range(8)]
    assert sorted(model.classes) == [0, 1]
    assert model.label_encoder is not None


def test_fit_supports_string_labels() -> None:
    X_train, y_train, X_val, y_val, _, _ = _make_split()
    y_train_str = y_train.map({0: "no", 1: "yes"})
    y_val_str = y_val.map({0: "no", 1: "yes"})

    model = fit(X_train, y_train_str, X_val, y_val_str, _fast_hyperparameters())
    assert sorted(model.classes) == ["no", "yes"]


def test_fit_supports_early_stopping() -> None:
    X_train, y_train, X_val, y_val, _, _ = _make_split()
    hp = TrainHyperparameters(n_estimators=200, early_stopping_rounds=5)
    model = fit(X_train, y_train, X_val, y_val, hp)
    # best_iteration should be < n_estimators because val converges early.
    assert model.booster.best_iteration < 200


# ──────────────────────────────────────────────────────────────────
# fit — error paths
# ──────────────────────────────────────────────────────────────────


def test_fit_raises_on_empty_X_train() -> None:
    empty = pd.DataFrame(columns=["f0"])
    y = pd.Series([], dtype=int)
    with pytest.raises(FitError, match="empty"):
        fit(empty, y, empty, y, _fast_hyperparameters())


def test_fit_raises_on_zero_features() -> None:
    df = pd.DataFrame(index=range(10))
    y = pd.Series([0, 1] * 5)
    with pytest.raises(FitError, match="no columns"):
        fit(df, y, df, y, _fast_hyperparameters())


def test_fit_accepts_three_classes_multiclass() -> None:
    """PR4.5.2 relaxed the binary-only guard — multiclass works
    natively now (XGBClassifier auto-switches to multi:softprob)."""
    rng = np.random.default_rng(0)
    df = pd.DataFrame({"f0": rng.standard_normal(90), "f1": rng.standard_normal(90)})
    y = pd.Series([0, 1, 2] * 30)
    model = fit(df, y, df, y, _fast_hyperparameters())
    assert sorted(model.classes) == [0, 1, 2]


def test_fit_rejects_single_class() -> None:
    rng = np.random.default_rng(0)
    df = pd.DataFrame({"f0": rng.standard_normal(20)})
    y = pd.Series([0] * 20)
    with pytest.raises(FitError, match="2 classes"):
        fit(df, y, df, y, _fast_hyperparameters())


# ──────────────────────────────────────────────────────────────────
# evaluate
# ──────────────────────────────────────────────────────────────────


def test_evaluate_returns_expected_metric_keys() -> None:
    X_train, y_train, X_val, y_val, X_test, y_test = _make_split()
    model = fit(X_train, y_train, X_val, y_val, _fast_hyperparameters())

    metrics = evaluate(model, X_test, y_test)

    expected_keys = {
        "accuracy",
        "precision",
        "recall",
        "f1",
        "roc_auc",
        "log_loss",
        "confusion_matrix_tn",
        "confusion_matrix_fp",
        "confusion_matrix_fn",
        "confusion_matrix_tp",
    }
    assert set(metrics.keys()) == expected_keys


def test_evaluate_metrics_in_reasonable_ranges() -> None:
    X_train, y_train, X_val, y_val, X_test, y_test = _make_split()
    model = fit(X_train, y_train, X_val, y_val, _fast_hyperparameters())

    metrics = evaluate(model, X_test, y_test)

    # Synthetic data with informative features → tiny model still > 0.7 acc.
    assert metrics["accuracy"] > 0.7
    assert 0.0 <= metrics["precision"] <= 1.0
    assert 0.0 <= metrics["recall"] <= 1.0
    assert 0.0 <= metrics["f1"] <= 1.0
    assert 0.5 < metrics["roc_auc"] <= 1.0
    assert metrics["log_loss"] >= 0.0


def test_evaluate_confusion_matrix_sums_to_n() -> None:
    X_train, y_train, X_val, y_val, X_test, y_test = _make_split()
    model = fit(X_train, y_train, X_val, y_val, _fast_hyperparameters())

    metrics = evaluate(model, X_test, y_test)
    total = (
        metrics["confusion_matrix_tn"]
        + metrics["confusion_matrix_fp"]
        + metrics["confusion_matrix_fn"]
        + metrics["confusion_matrix_tp"]
    )
    assert int(total) == len(X_test)


def test_evaluate_handles_single_class_eval_set() -> None:
    X_train, y_train, X_val, y_val, X_test, _ = _make_split()
    model = fit(X_train, y_train, X_val, y_val, _fast_hyperparameters())

    # Force eval set to contain only class 0 — roc_auc undefined, others fine.
    y_single = pd.Series([0] * len(X_test))
    metrics = evaluate(model, X_test, y_single)

    assert math.isnan(metrics["roc_auc"])
    assert 0.0 <= metrics["accuracy"] <= 1.0


def test_evaluate_raises_on_unseen_label() -> None:
    X_train, y_train, X_val, y_val, X_test, _ = _make_split()
    model = fit(X_train, y_train, X_val, y_val, _fast_hyperparameters())

    # Label encoder doesn't know "rogue" → transform raises → wrapped EvalError.
    y_bogus = pd.Series(["rogue"] * len(X_test))
    with pytest.raises(EvalError):
        evaluate(model, X_test, y_bogus)


# ──────────────────────────────────────────────────────────────────
# feature_importance
# ──────────────────────────────────────────────────────────────────


def test_feature_importance_returns_all_features_sorted_desc() -> None:
    X_train, y_train, X_val, y_val, _, _ = _make_split()
    model = fit(X_train, y_train, X_val, y_val, _fast_hyperparameters())

    importances = feature_importance(model)

    assert len(importances) == 8
    assert {row["feature"] for row in importances} == {f"f{i}" for i in range(8)}
    assert [row["rank"] for row in importances] == list(range(1, 9))
    # Sorted descending by importance.
    assert all(
        importances[i]["importance"] >= importances[i + 1]["importance"]
        for i in range(len(importances) - 1)
    )


def test_feature_importance_sums_close_to_one() -> None:
    X_train, y_train, X_val, y_val, _, _ = _make_split()
    model = fit(X_train, y_train, X_val, y_val, _fast_hyperparameters())

    importances = feature_importance(model)
    total = sum(row["importance"] for row in importances)
    # XGBoost normalizes gain importances; should sum to ~1.0.
    assert 0.99 <= total <= 1.01


# ──────────────────────────────────────────────────────────────────
# Registry
# ──────────────────────────────────────────────────────────────────


def test_registry_contains_xgboost_classifier() -> None:
    assert "xgboost_classifier" in ALGORITHMS
    mod = ALGORITHMS["xgboost_classifier"]
    assert hasattr(mod, "fit")
    assert hasattr(mod, "evaluate")
    assert hasattr(mod, "feature_importance")


def test_get_algorithm_returns_module() -> None:
    mod = get_algorithm("xgboost_classifier")
    assert mod.fit is fit
    assert mod.evaluate is evaluate


def test_get_algorithm_raises_fit_error_on_unknown_name() -> None:
    with pytest.raises(FitError, match="unknown algorithm"):
        get_algorithm("random_forest")
