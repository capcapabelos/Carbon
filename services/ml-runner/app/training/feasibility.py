"""Pre-fit feasibility checks.

Runs after the dataset is loaded but before the train/val/test split.
Six checks today:

  1. DataFrame memory ≤ ``max_dataframe_bytes`` (hard cap, soft mem).
  2. Row count ≥ task-specific minimum.
  3. Class balance for classification tasks (warning, not error).
  4. KMeans ``n_clusters`` ≤ ``rows / 2`` (hard cap).
  5. Categorical cardinality vs ``max_categorical_cardinality`` (warning).
  6. HPO trial budget vs row count (hard cap, prevents under-sampled CV).

Hard rejections raise :class:`FeasibilityError` with an actionable hint.
Warnings accumulate into :class:`FeasibilityResult.warnings` for the
caller to log / surface in Sentry (PR4.5.7) without blocking training.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass

import pandas as pd

from ..schemas import SupportedTask, TrainRequest
from .errors import FeasibilityError

logger = logging.getLogger(__name__)


DEFAULT_MAX_DATAFRAME_BYTES = 4 * 1024 * 1024 * 1024
DEFAULT_MAX_CATEGORICAL_CARDINALITY = 1000

# Minimum row count for each task to produce a meaningful model.
# Below these the split + fit may technically succeed but the metrics
# are noise. Chosen conservatively — the goal is to fail fast on
# datasets the user clearly didn't mean to train on.
MIN_ROWS_BY_TASK: dict[SupportedTask, int] = {
    "binary_classification": 30,
    "multiclass_classification": 50,
    "regression": 30,
    "clustering": 4,
    "anomaly_detection": 30,
}

# When HPO is enabled, each trial does an internal split. Below this
# many rows per trial we lose statistical signal across the CV loop.
HPO_MIN_ROWS_PER_TRIAL = 30

# Threshold at which class share triggers a warning (not error).
CLASS_IMBALANCE_WARN_SHARE = 0.05


@dataclass(frozen=True)
class FeasibilityResult:
    """Outcome of a feasibility pass. ``warnings`` is empty on a clean pass."""

    estimated_memory_bytes: int
    warnings: list[str]


# ──────────────────────────────────────────────────────────────────
# Public API
# ──────────────────────────────────────────────────────────────────


def check_feasibility(
    df: pd.DataFrame,
    request: TrainRequest,
    *,
    max_dataframe_bytes: int = DEFAULT_MAX_DATAFRAME_BYTES,
    max_categorical_cardinality: int = DEFAULT_MAX_CATEGORICAL_CARDINALITY,
) -> FeasibilityResult:
    """Validate the loaded dataset is usable for the requested task +
    algorithm. Hard rejections raise :class:`FeasibilityError`."""
    warnings: list[str] = []

    estimated_bytes = _check_memory(df, max_dataframe_bytes)
    _check_row_count(df, request.target.task)
    _check_class_balance(df, request, warnings)
    _check_kmeans_clusters(df, request)
    _check_categorical_cardinality(df, request, max_categorical_cardinality, warnings)
    _check_hpo_viability(df, request)

    if warnings:
        logger.warning(
            "feasibility check produced warnings",
            extra={
                "run_id": str(request.run_id),
                "warning_count": len(warnings),
                "warnings": warnings,
            },
        )

    return FeasibilityResult(
        estimated_memory_bytes=estimated_bytes,
        warnings=warnings,
    )


# ──────────────────────────────────────────────────────────────────
# Individual checks
# ──────────────────────────────────────────────────────────────────


def _check_memory(df: pd.DataFrame, cap_bytes: int) -> int:
    """``deep=True`` gives us the true heap cost (string buffers etc.).
    On 10M-row data this scan takes ~hundreds of ms — acceptable for
    a one-time pre-fit check."""
    estimated_bytes = int(df.memory_usage(deep=True).sum())
    if estimated_bytes > cap_bytes:
        raise FeasibilityError(
            f"dataframe memory {estimated_bytes // (1024 * 1024)} MB "
            f"exceeds limit {cap_bytes // (1024 * 1024)} MB",
            hint="reduce row count, drop unused columns, or raise MAX_DATAFRAME_BYTES",
        )
    return estimated_bytes


def _check_row_count(df: pd.DataFrame, task: SupportedTask) -> None:
    n_rows = len(df)
    min_rows = MIN_ROWS_BY_TASK.get(task)
    if min_rows is None:
        return
    if n_rows < min_rows:
        raise FeasibilityError(
            f"task '{task}' requires at least {min_rows} rows, got {n_rows}",
            hint="train on a larger dataset or pick a less data-hungry task",
        )


def _check_class_balance(
    df: pd.DataFrame,
    request: TrainRequest,
    warnings: list[str],
) -> None:
    if request.target.task not in ("binary_classification", "multiclass_classification"):
        return
    target_col = request.target.column
    if not target_col or target_col not in df.columns:
        return

    counts = df[target_col].value_counts(normalize=True)
    if counts.empty:
        return
    min_share = float(counts.min())
    if min_share < CLASS_IMBALANCE_WARN_SHARE:
        rare_class = counts.idxmin()
        warnings.append(
            f"class {rare_class!r} has only {min_share * 100:.1f}% share "
            f"(threshold {CLASS_IMBALANCE_WARN_SHARE * 100:.0f}%); "
            "consider stratify/rebalance",
        )


def _check_kmeans_clusters(df: pd.DataFrame, request: TrainRequest) -> None:
    if request.algorithm != "kmeans":
        return
    extra = request.hyperparameters.extra or {}
    raw = extra.get("n_clusters")
    if raw is None:
        # The adapter raises FitError later. Don't double-error here —
        # let the feasibility check focus on data-shape concerns.
        return
    try:
        n_clusters = int(raw)
    except (TypeError, ValueError):
        return  # adapter will reject

    n_rows = len(df)
    half = n_rows // 2
    if n_clusters > half:
        raise FeasibilityError(
            f"KMeans n_clusters={n_clusters} exceeds rows/2 ({half})",
            hint="reduce n_clusters or train on a larger dataset",
        )


def _check_categorical_cardinality(
    df: pd.DataFrame,
    request: TrainRequest,
    max_cardinality: int,
    warnings: list[str],
) -> None:
    for col_def in request.feature_columns:
        if col_def.type != "string":
            continue
        if col_def.name not in df.columns:
            continue
        cardinality = int(df[col_def.name].nunique(dropna=True))
        if cardinality > max_cardinality:
            warnings.append(
                f"column {col_def.name!r} has cardinality {cardinality} > "
                f"{max_cardinality}; one-hot/label encoding will balloon memory",
            )


def _check_hpo_viability(df: pd.DataFrame, request: TrainRequest) -> None:
    if not request.hpo.enabled:
        return
    n_trials = request.hpo.n_trials or 0
    if n_trials < 1:
        return  # adapter / hpo module rejects

    n_rows = len(df)
    rows_per_trial = n_rows / n_trials
    if rows_per_trial < HPO_MIN_ROWS_PER_TRIAL:
        raise FeasibilityError(
            f"HPO with {n_trials} trials needs ≥ {HPO_MIN_ROWS_PER_TRIAL} "
            f"rows/trial, got {rows_per_trial:.1f} ({n_rows}/{n_trials})",
            hint="reduce hpo.n_trials, train on a larger dataset, or disable HPO",
        )


__all__ = [
    "FeasibilityResult",
    "check_feasibility",
    "DEFAULT_MAX_DATAFRAME_BYTES",
    "DEFAULT_MAX_CATEGORICAL_CARDINALITY",
    "MIN_ROWS_BY_TASK",
    "HPO_MIN_ROWS_PER_TRIAL",
]
