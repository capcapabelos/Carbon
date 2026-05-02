"""Hyperparameter search spaces, one per algorithm family.

Each adapter declares ``SEARCH_SPACE: SearchSpaceFn`` pointing at a
function here (or its own custom variant). The HPO engine
(:mod:`app.training.hpo`) calls it inside the Optuna trial loop and
gets back a ready-to-use :class:`TrainHyperparameters`.

Shared functions cover the common boosting / random-forest / linear
families. Algorithms with unique hyperparams (KMeans n_clusters,
IsolationForest contamination) get their own.
"""

from __future__ import annotations

from typing import Callable

import optuna

from ..schemas import TrainHyperparameters

SearchSpaceFn = Callable[[optuna.Trial], TrainHyperparameters]


# ──────────────────────────────────────────────────────────────────
# Boosting (XGBoost / LightGBM / CatBoost classifier + regressor)
# ──────────────────────────────────────────────────────────────────


def boosting_search_space(trial: optuna.Trial) -> TrainHyperparameters:
    """6-dim TPE space shared across all boosting algorithms.

    early_stopping_rounds is forced to 10 so the HPO trial mirrors what
    the post-HPO refit will use.
    """
    return TrainHyperparameters(
        max_depth=trial.suggest_int("max_depth", 3, 8),
        n_estimators=trial.suggest_int("n_estimators", 50, 200),
        learning_rate=trial.suggest_float("learning_rate", 0.01, 0.3, log=True),
        subsample=trial.suggest_float("subsample", 0.7, 1.0),
        colsample_bytree=trial.suggest_float("colsample_bytree", 0.7, 1.0),
        min_child_weight=trial.suggest_float("min_child_weight", 1.0, 5.0),
        early_stopping_rounds=10,
    )


# ──────────────────────────────────────────────────────────────────
# sklearn fallbacks
# ──────────────────────────────────────────────────────────────────


def sklearn_logistic_search_space(trial: optuna.Trial) -> TrainHyperparameters:
    return TrainHyperparameters(
        extra={
            "C": trial.suggest_float("C", 1e-3, 100.0, log=True),
            "max_iter": trial.suggest_int("max_iter", 200, 2000),
            "penalty": "l2",
            "solver": "lbfgs",
        },
    )


def sklearn_random_forest_search_space(trial: optuna.Trial) -> TrainHyperparameters:
    return TrainHyperparameters(
        n_estimators=trial.suggest_int("n_estimators", 50, 300),
        max_depth=trial.suggest_int("max_depth", 4, 20),
        extra={
            "min_samples_split": trial.suggest_int("min_samples_split", 2, 20),
            "min_samples_leaf": trial.suggest_int("min_samples_leaf", 1, 10),
            "max_features": trial.suggest_categorical("max_features", ["sqrt", "log2"]),
        },
    )


# ──────────────────────────────────────────────────────────────────
# Unsupervised
# ──────────────────────────────────────────────────────────────────


def kmeans_search_space(trial: optuna.Trial) -> TrainHyperparameters:
    return TrainHyperparameters(
        extra={
            "n_clusters": trial.suggest_int("n_clusters", 2, 10),
        },
    )


def isolation_forest_search_space(trial: optuna.Trial) -> TrainHyperparameters:
    return TrainHyperparameters(
        n_estimators=trial.suggest_int("n_estimators", 50, 200),
        extra={
            "contamination": trial.suggest_float("contamination", 0.01, 0.3),
        },
    )


__all__ = [
    "SearchSpaceFn",
    "boosting_search_space",
    "sklearn_logistic_search_space",
    "sklearn_random_forest_search_space",
    "kmeans_search_space",
    "isolation_forest_search_space",
]
