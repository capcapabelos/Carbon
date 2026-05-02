"""Train/validation/test split for /train.

Two-call sklearn ``train_test_split``: first peel off ``test_ratio``
from the full set, then peel ``val_ratio / (train_ratio + val_ratio)``
off the remainder.

Stratify is enabled only for classification tasks (binary + multiclass).
For regression and unsupervised tasks (clustering, anomaly_detection)
stratification is disabled — the former because there are no classes,
the latter because there are no labels at all (``y_*`` come back as
``None`` in those cases).
"""

from __future__ import annotations

from dataclasses import dataclass

import pandas as pd
from sklearn.model_selection import train_test_split

from ..schemas import TrainSplit, TrainTarget
from .errors import DataLoadError

CLASSIFICATION_TASKS = frozenset({
    "binary_classification",
    "multiclass_classification",
})

UNSUPERVISED_TASKS = frozenset({
    "clustering",
    "anomaly_detection",
})


@dataclass(frozen=True)
class SplitResult:
    X_train: pd.DataFrame
    y_train: pd.Series | None
    X_val: pd.DataFrame
    y_val: pd.Series | None
    X_test: pd.DataFrame
    y_test: pd.Series | None

    @property
    def n_train(self) -> int:
        return len(self.X_train)

    @property
    def n_val(self) -> int:
        return len(self.X_val)

    @property
    def n_test(self) -> int:
        return len(self.X_test)


def train_val_test_split(
    df: pd.DataFrame,
    feature_names: list[str],
    target: TrainTarget,
    config: TrainSplit,
) -> SplitResult:
    """Run a 3-way split. Stratifies only for classification tasks.

    Raises :class:`DataLoadError` if any partition would end up empty
    (typical for tiny datasets or extreme class imbalance).
    """
    if df.empty:
        raise DataLoadError("cannot split an empty dataframe")

    X = df[feature_names].copy()

    if target.task in UNSUPERVISED_TASKS:
        return _split_unsupervised(X, config)

    if not target.column:
        raise DataLoadError(
            f"target.column is required for task '{target.task}'",
        )
    y = df[target.column].copy()

    use_stratify = config.stratify and target.task in CLASSIFICATION_TASKS
    stratify = y if use_stratify else None

    try:
        X_temp, X_test, y_temp, y_test = train_test_split(
            X,
            y,
            test_size=config.test_ratio,
            random_state=config.seed,
            stratify=stratify,
        )
    except ValueError as err:
        raise DataLoadError(f"test split failed: {err}") from err

    relative_val = config.val_ratio / (config.train_ratio + config.val_ratio)
    stratify_temp = y_temp if use_stratify else None

    try:
        X_train, X_val, y_train, y_val = train_test_split(
            X_temp,
            y_temp,
            test_size=relative_val,
            random_state=config.seed,
            stratify=stratify_temp,
        )
    except ValueError as err:
        raise DataLoadError(f"validation split failed: {err}") from err

    if len(X_train) == 0 or len(X_val) == 0 or len(X_test) == 0:
        raise DataLoadError(
            f"split produced an empty partition "
            f"(train={len(X_train)}, val={len(X_val)}, test={len(X_test)}); "
            f"dataset is too small for the requested ratios",
        )

    return SplitResult(
        X_train=X_train,
        y_train=y_train,
        X_val=X_val,
        y_val=y_val,
        X_test=X_test,
        y_test=y_test,
    )


def _split_unsupervised(X: pd.DataFrame, config: TrainSplit) -> SplitResult:
    """3-way split with no labels. Identical math to the supervised path
    minus stratify; ``y_*`` come back as ``None``."""
    try:
        X_temp, X_test = train_test_split(
            X,
            test_size=config.test_ratio,
            random_state=config.seed,
        )
    except ValueError as err:
        raise DataLoadError(f"test split failed: {err}") from err

    relative_val = config.val_ratio / (config.train_ratio + config.val_ratio)
    try:
        X_train, X_val = train_test_split(
            X_temp,
            test_size=relative_val,
            random_state=config.seed,
        )
    except ValueError as err:
        raise DataLoadError(f"validation split failed: {err}") from err

    if len(X_train) == 0 or len(X_val) == 0 or len(X_test) == 0:
        raise DataLoadError(
            f"split produced an empty partition "
            f"(train={len(X_train)}, val={len(X_val)}, test={len(X_test)}); "
            f"dataset is too small for the requested ratios",
        )

    return SplitResult(
        X_train=X_train,
        y_train=None,
        X_val=X_val,
        y_val=None,
        X_test=X_test,
        y_test=None,
    )


__all__ = ["SplitResult", "train_val_test_split"]
