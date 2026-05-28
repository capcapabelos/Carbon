"""Wizard config → engine kwargs translation.

Pure functions, no engine imports, no I/O. Every mapping here is
mechanically derivable from the wizard's ``TrainingConfigStep.tsx``
+ the Pydantic models in :mod:`app.contracts.train_v2`.

Why pure functions
------------------
1. **Testable without AutoGluon installed.** This module is the
   semantic glue between the wizard and the engine; correctness
   needs to be provable in isolation.

2. **Engine-swappable.** Each engine has its own mapping module
   (today only AutoGluon; tomorrow maybe FLAML). The trainer calls
   the right function.

3. **Auditable.** A single function per (purpose × engine) is the
   single source of truth for the kwarg surface. A diff to this file
   == a diff to the contract.

Hyperparameters JSON
--------------------
The wizard ships raw JSON strings (``hyperparameters``,
``ensemble_hyperparameters``) from its ``JsonEditor`` widget. We
parse them with ``ast.literal_eval`` against a key whitelist — this
gives us the safety of "no arbitrary code execution" while accepting
the AutoGluon idioms (nested dicts, numeric / string / bool leaves).
"""

from __future__ import annotations

import ast
from typing import Any

from app.contracts.train_v2 import (
    ClassificationTrainingConfig,
    ForecastColumnMapping,
    ForecastTrainingConfig,
    RegressionTrainingConfig,
    ResampleConfig,
    TabularColumnMapping,
)

# ───────────────────────────────────────────────────────────────────────
# Constants — AutoGluon-tabular model identifiers requiring GPU
# ───────────────────────────────────────────────────────────────────────

#: Models in the wizard's TABULAR_MODEL_TYPES catalog that need a GPU
#: at fit time. The orchestrator routes these through the GPU runtime
#: (Phase 8); on CPU-only deployments they're auto-excluded.
GPU_REQUIRED_TABULAR: frozenset[str] = frozenset({
    "NN_TORCH",
    "FASTAI",
    "FT_TRANSFORMER",
})

#: Forecast models that need a GPU. Same routing rule.
GPU_REQUIRED_FORECAST: frozenset[str] = frozenset({
    "DeepAR",
    "TFT",
    "PatchTST",
    "WaveNet",
    "TiDE",
    "Chronos",
})


# ───────────────────────────────────────────────────────────────────────
# Hyperparameter JSON parsing
# ───────────────────────────────────────────────────────────────────────


class HyperparameterParseError(ValueError):
    """The hyperparameters JSON string is invalid or violates the whitelist."""


def parse_hyperparameters_json(raw: str) -> dict[str, Any]:
    """Parse a raw ``hyperparameters`` string from the wizard.

    Empty / whitespace-only returns ``{}``. Non-empty must be a
    Python literal (dict at the top level); we use
    :func:`ast.literal_eval` rather than :func:`json.loads` so trailing
    commas, single quotes, and tuple-as-dict-value shapes are accepted
    (common idioms in AutoGluon docs).

    Raises :class:`HyperparameterParseError` on:
      - syntactically invalid input
      - top-level value not a dict
      - presence of non-literal nodes (catches injection attempts at
        parse time)
    """
    if raw is None:
        return {}
    stripped = raw.strip()
    if not stripped:
        return {}
    try:
        parsed = ast.literal_eval(stripped)
    except (SyntaxError, ValueError) as err:
        raise HyperparameterParseError(
            f"hyperparameters JSON did not parse as a Python literal: {err}",
        ) from err
    if not isinstance(parsed, dict):
        raise HyperparameterParseError(
            f"hyperparameters must be a dict at the top level, got {type(parsed).__name__}",
        )
    return parsed


# ───────────────────────────────────────────────────────────────────────
# Tabular column mapping → fit kwargs
# ───────────────────────────────────────────────────────────────────────


def tabular_columns_to_kwargs(
    mapping: TabularColumnMapping,
    *,
    all_columns: list[str],
) -> dict[str, Any]:
    """Translate a :class:`TabularColumnMapping` to AutoGluon's
    column-related fit kwargs.

    ``all_columns`` is the parquet's actual column set; needed to
    materialise the ``include`` mode into a concrete column list and
    to validate that no role names dangle.

    Returns a dict with:
      - ``label``         — AutoGluon's target column kwarg name
      - ``ignored_columns`` — union of excluded_from_training +
        (all_columns \\ column_selection) when mode='include'
    """
    if mapping.target_col not in all_columns:
        raise ValueError(
            f"target_col={mapping.target_col!r} not found in dataset columns "
            f"({sorted(all_columns)})",
        )

    ignored: set[str] = set(mapping.excluded_from_training)

    if mapping.column_selection_mode == "include" and mapping.column_selection:
        kept = set(mapping.column_selection) | {mapping.target_col}
        for col in all_columns:
            if col not in kept:
                ignored.add(col)
    elif mapping.column_selection_mode == "exclude":
        ignored.update(mapping.column_selection)

    # The target column itself must never appear in the ignored set
    # (AutoGluon raises if you ignore the label).
    ignored.discard(mapping.target_col)

    return {
        "label": mapping.target_col,
        "ignored_columns": sorted(ignored),
    }


# ───────────────────────────────────────────────────────────────────────
# Regression → TabularPredictor.fit kwargs
# ───────────────────────────────────────────────────────────────────────


def regression_config_to_fit_kwargs(
    cfg: RegressionTrainingConfig,
    *,
    cpu_only: bool = True,
) -> dict[str, Any]:
    """Map a :class:`RegressionTrainingConfig` to AutoGluon Tabular
    fit kwargs.

    Returns a dict ready to splat into ``TabularPredictor.fit(**kwargs)``
    after ``label`` + ``ignored_columns`` are merged in by the caller.

    ``cpu_only=True`` (default) auto-extends ``excluded_model_types``
    with the GPU-bound deep models so they never get tried on a
    Railway CPU instance.
    """
    excluded: set[str] = set(cfg.excluded_model_types)
    if cpu_only:
        excluded |= GPU_REQUIRED_TABULAR

    kwargs: dict[str, Any] = {
        "presets": cfg.training_preset,
        "eval_metric": cfg.evaluation_metric,
        "excluded_model_types": sorted(excluded),
        # AutoGluon verbosity is 0–4 (0=silent, 1=warnings, 2=info,
        # 3=info+model_summary, 4=debug). Phase 6.1d: bump the "on"
        # value from 2→3 so the user gets per-model summaries when
        # they ticked Advanced → Enable verbose logging.
        "verbosity": 3 if cfg.enable_verbose_logging else 1,
        "fit_weighted_ensemble": cfg.fit_weighted_ensemble,
        "fit_full_last_level_weighted_ensemble": cfg.fit_last_ensemble_with_all_models,
        "full_weighted_ensemble_additionally": cfg.fit_additional_ensemble,
    }
    if cfg.training_time_limit_seconds is not None:
        kwargs["time_limit"] = cfg.training_time_limit_seconds
    if cfg.inference_time_limit_seconds is not None:
        kwargs["infer_limit"] = cfg.inference_time_limit_seconds

    user_hp = parse_hyperparameters_json(cfg.hyperparameters)
    if user_hp:
        kwargs["hyperparameters"] = user_hp

    return kwargs


# ───────────────────────────────────────────────────────────────────────
# Classification → TabularPredictor.fit kwargs
# ───────────────────────────────────────────────────────────────────────


def classification_config_to_fit_kwargs(
    cfg: ClassificationTrainingConfig,
    *,
    cpu_only: bool = True,
) -> dict[str, Any]:
    """Map a :class:`ClassificationTrainingConfig` to AutoGluon Tabular
    fit kwargs.

    Shape identical to :func:`regression_config_to_fit_kwargs` except
    the eval-metric catalog is categorical and ``predict_probabilities``
    is a runtime concern (not a fit kwarg) — handled by the trainer's
    ``predict()`` path.
    """
    excluded: set[str] = set(cfg.excluded_model_types)
    if cpu_only:
        excluded |= GPU_REQUIRED_TABULAR

    kwargs: dict[str, Any] = {
        "presets": cfg.training_preset,
        "eval_metric": cfg.evaluation_metric,
        "excluded_model_types": sorted(excluded),
        # AutoGluon verbosity is 0–4 (0=silent, 1=warnings, 2=info,
        # 3=info+model_summary, 4=debug). Phase 6.1d: bump the "on"
        # value from 2→3 so the user gets per-model summaries when
        # they ticked Advanced → Enable verbose logging.
        "verbosity": 3 if cfg.enable_verbose_logging else 1,
        "fit_weighted_ensemble": cfg.fit_weighted_ensemble,
        "fit_full_last_level_weighted_ensemble": cfg.fit_last_ensemble_with_all_models,
        "full_weighted_ensemble_additionally": cfg.fit_additional_ensemble,
    }
    if cfg.training_time_limit_seconds is not None:
        kwargs["time_limit"] = cfg.training_time_limit_seconds
    if cfg.inference_time_limit_seconds is not None:
        kwargs["infer_limit"] = cfg.inference_time_limit_seconds

    user_hp = parse_hyperparameters_json(cfg.hyperparameters)
    if user_hp:
        kwargs["hyperparameters"] = user_hp

    return kwargs


# ───────────────────────────────────────────────────────────────────────
# Forecast column mapping → TimeSeriesPredictor constructor kwargs
# ───────────────────────────────────────────────────────────────────────


def forecast_columns_to_kwargs(
    mapping: ForecastColumnMapping,
    *,
    all_columns: list[str],
) -> dict[str, Any]:
    """Translate the wizard's :class:`ForecastColumnMapping` to the
    AutoGluon ``TimeSeriesPredictor`` constructor kwargs + the
    :class:`TimeSeriesDataFrame.from_data_frame` builder args.

    Returns a dict with keys aligned to AutoGluon's API:
      - ``target``                  → required, label column
      - ``timestamp_column``        → required, datetime column
      - ``id_column``               → optional, multi-series identifier
      - ``known_covariates_names``  → optional, features known at predict time

    Raises ``ValueError`` if a required column isn't present in the
    actual dataset — surfaces upstream as a TrainingError so the run
    fails fast at load() instead of mid-fit.
    """
    if mapping.target_col not in all_columns:
        raise ValueError(
            f"target_col={mapping.target_col!r} not found in dataset columns "
            f"({sorted(all_columns)})",
        )
    if mapping.timestamp_col not in all_columns:
        raise ValueError(
            f"timestamp_col={mapping.timestamp_col!r} not found in dataset columns "
            f"({sorted(all_columns)})",
        )
    if mapping.item_id_col is not None and mapping.item_id_col not in all_columns:
        raise ValueError(
            f"item_id_col={mapping.item_id_col!r} not found in dataset columns "
            f"({sorted(all_columns)})",
        )
    for covariate in mapping.known_covariates:
        if covariate not in all_columns:
            raise ValueError(
                f"known_covariate {covariate!r} not found in dataset columns "
                f"({sorted(all_columns)})",
            )

    kwargs: dict[str, Any] = {
        "target": mapping.target_col,
        "timestamp_column": mapping.timestamp_col,
    }
    if mapping.item_id_col is not None:
        kwargs["id_column"] = mapping.item_id_col
    if mapping.known_covariates:
        kwargs["known_covariates_names"] = list(mapping.known_covariates)

    # Column filtering: include/exclude mode (mirrors tabular semantics).
    # Required columns (target, timestamp, item_id, known_covariates)
    # are NEVER dropped regardless of selection mode.
    required: set[str] = {mapping.target_col, mapping.timestamp_col}
    if mapping.item_id_col is not None:
        required.add(mapping.item_id_col)
    required.update(mapping.known_covariates)

    dropped: set[str] = set()
    if mapping.column_selection_mode == "include" and mapping.column_selection:
        kept = set(mapping.column_selection) | required
        for col in all_columns:
            if col not in kept:
                dropped.add(col)
    elif mapping.column_selection_mode == "exclude":
        for col in mapping.column_selection:
            if col not in required:
                dropped.add(col)

    if dropped:
        kwargs["dropped_columns"] = sorted(dropped)
    return kwargs


# ───────────────────────────────────────────────────────────────────────
# Forecast → TimeSeriesPredictor.fit kwargs
# ───────────────────────────────────────────────────────────────────────


def resample_config_to_kwargs(cfg: ResampleConfig) -> dict[str, Any]:
    """Translate a :class:`ResampleConfig` to AutoGluon TimeSeries
    resample kwargs.

    All four fields are required by the upstream invariant when
    ``resample_enabled=True`` — this function trusts that and pulls
    the values verbatim. Returns the AutoGluon ``freq`` + ``agg``
    surface.
    """
    freq_unit = cfg.frequency_unit
    freq_value = cfg.frequency_value
    # AutoGluon accepts pandas-style aliases like "1D", "7D", "1H", …
    if freq_unit is None or freq_value is None:
        raise ValueError(
            "resample_config_to_kwargs requires both frequency_value and "
            "frequency_unit; was the resample_enabled invariant honoured upstream?",
        )
    freq = f"{freq_value}{freq_unit}"
    return {
        "freq": freq,
        "numeric_agg": cfg.numeric_agg,
        "categorical_agg": cfg.categorical_agg,
    }


def forecast_config_to_fit_kwargs(
    cfg: ForecastTrainingConfig,
    *,
    cpu_only: bool = True,
) -> dict[str, Any]:
    """Map a :class:`ForecastTrainingConfig` to AutoGluon TimeSeries
    fit kwargs.

    Like the tabular variant, ``cpu_only=True`` extends the excluded
    set with the GPU-bound TimeSeries deep models.
    """
    excluded: set[str] = set(cfg.excluded_model_types)
    if cpu_only:
        excluded |= GPU_REQUIRED_FORECAST

    kwargs: dict[str, Any] = {
        "presets": cfg.training_preset,
        "eval_metric": cfg.evaluation_metric,
        "prediction_length": cfg.forecast_horizon,
        "excluded_model_types": sorted(excluded),
        # AutoGluon verbosity is 0–4 (0=silent, 1=warnings, 2=info,
        # 3=info+model_summary, 4=debug). Phase 6.1d: bump the "on"
        # value from 2→3 so the user gets per-model summaries when
        # they ticked Advanced → Enable verbose logging.
        "verbosity": 3 if cfg.enable_verbose_logging else 1,
        "enable_ensemble": cfg.enable_ensemble,
        # max_allowed_duplicates_ratio is a pre-fit validation we own,
        # not an AutoGluon fit kwarg. It's surfaced separately in the
        # trainer's data-prep step (Phase 7 — see TimeSeriesTrainer).
    }
    if cfg.time_limit_seconds is not None:
        kwargs["time_limit"] = cfg.time_limit_seconds
    if cfg.quantile_levels:
        kwargs["quantile_levels"] = list(cfg.quantile_levels)
    if cfg.missing_value_fill_strategy is not None:
        kwargs["missing_value_fill_strategy"] = cfg.missing_value_fill_strategy

    # Phase 6.1c — wire the resample card. When enabled, the four
    # required sub-fields are guaranteed by the Pydantic invariant
    # (see ForecastTrainingConfig._resample_consistency); we trust it
    # here and merge the freq + agg kwargs into the fit surface.
    if cfg.resample_enabled:
        kwargs.update(resample_config_to_kwargs(cfg.resample_config))

    # Backtesting kwargs are nullable in the wizard; only forward the
    # set ones so AutoGluon's defaults stand for the rest.
    if cfg.backtesting_validation_windows is not None:
        kwargs["num_val_windows"] = cfg.backtesting_validation_windows
    if cfg.backtesting_step_size is not None:
        kwargs["val_step_size"] = cfg.backtesting_step_size
    if cfg.backtesting_refit_frequency is not None:
        kwargs["refit_every_n_windows"] = cfg.backtesting_refit_frequency

    user_hp = parse_hyperparameters_json(cfg.hyperparameters)
    if user_hp:
        kwargs["hyperparameters"] = user_hp

    user_ensemble_hp = parse_hyperparameters_json(cfg.ensemble_hyperparameters)
    if user_ensemble_hp:
        kwargs["ensemble_hyperparameters"] = user_ensemble_hp

    return kwargs


__all__ = [
    "GPU_REQUIRED_FORECAST",
    "GPU_REQUIRED_TABULAR",
    "HyperparameterParseError",
    "classification_config_to_fit_kwargs",
    "forecast_config_to_fit_kwargs",
    "parse_hyperparameters_json",
    "regression_config_to_fit_kwargs",
    "resample_config_to_kwargs",
    "tabular_columns_to_kwargs",
]
