"""Unit tests for app.node_trainer.mapping.

Pure functions, zero engine dependencies. Verifies:

1. Hyperparameter JSON parsing — empty, valid, malformed, non-dict.
2. Tabular column mapping → AutoGluon kwargs (label + ignored_columns
   under both 'include' and 'exclude' selection modes).
3. Regression / classification config → fit kwargs surface (every
   wizard field forwarded as the expected AutoGluon kwarg name).
4. CPU-only auto-exclusion of GPU-bound model types.
5. Forecast config → TimeSeries fit kwargs (Phase 6 prep).
"""

from __future__ import annotations

import pytest

from app.contracts.train_v2 import (
    ClassificationTrainingConfig,
    ForecastColumnMapping,
    ForecastTrainingConfig,
    RegressionTrainingConfig,
    ResampleConfig,
    TabularColumnMapping,
)
from app.node_trainer.mapping import (
    GPU_REQUIRED_FORECAST,
    GPU_REQUIRED_TABULAR,
    HyperparameterParseError,
    classification_config_to_fit_kwargs,
    forecast_columns_to_kwargs,
    forecast_config_to_fit_kwargs,
    parse_hyperparameters_json,
    regression_config_to_fit_kwargs,
    resample_config_to_kwargs,
    tabular_columns_to_kwargs,
)

# ───────────────────────────────────────────────────────────────────────
# Hyperparameter JSON parser
# ───────────────────────────────────────────────────────────────────────


class TestParseHyperparametersJson:
    def test_empty_string_returns_empty_dict(self) -> None:
        assert parse_hyperparameters_json("") == {}
        assert parse_hyperparameters_json("   ") == {}
        assert parse_hyperparameters_json("\n\t  \n") == {}

    def test_none_input_returns_empty_dict(self) -> None:
        # The wizard never sends None, but defensive parsing matters.
        assert parse_hyperparameters_json(None) == {}  # type: ignore[arg-type]

    def test_simple_dict_parses(self) -> None:
        raw = '{"GBM": {"num_boost_round": 100}}'
        assert parse_hyperparameters_json(raw) == {"GBM": {"num_boost_round": 100}}

    def test_nested_dict_with_lists_parses(self) -> None:
        raw = '{"XGB": {"max_depth": 6, "n_estimators": [50, 100, 200]}}'
        assert parse_hyperparameters_json(raw) == {
            "XGB": {"max_depth": 6, "n_estimators": [50, 100, 200]},
        }

    def test_python_literal_idioms_accepted(self) -> None:
        # AutoGluon docs commonly use Python-style single quotes.
        raw = "{'GBM': {'learning_rate': 0.05}, 'CAT': {}}"
        assert parse_hyperparameters_json(raw) == {
            "GBM": {"learning_rate": 0.05},
            "CAT": {},
        }

    def test_trailing_comma_accepted(self) -> None:
        raw = "{'GBM': {'num_boost_round': 100},}"
        assert parse_hyperparameters_json(raw) == {"GBM": {"num_boost_round": 100}}

    def test_invalid_syntax_rejected(self) -> None:
        with pytest.raises(HyperparameterParseError, match="did not parse"):
            parse_hyperparameters_json("{not valid python}")

    def test_non_dict_top_level_rejected(self) -> None:
        with pytest.raises(HyperparameterParseError, match="must be a dict"):
            parse_hyperparameters_json("[1, 2, 3]")
        with pytest.raises(HyperparameterParseError, match="must be a dict"):
            parse_hyperparameters_json('"just a string"')

    def test_code_injection_rejected(self) -> None:
        # ast.literal_eval refuses non-literal nodes (function calls,
        # imports, attribute access). Defense in depth — these all
        # raise SyntaxError or ValueError under literal_eval.
        for hostile in (
            "__import__('os').system('rm -rf /')",
            "open('/etc/passwd').read()",
            "{'GBM': eval('1+1')}",
        ):
            with pytest.raises(HyperparameterParseError):
                parse_hyperparameters_json(hostile)


# ───────────────────────────────────────────────────────────────────────
# Tabular column mapping
# ───────────────────────────────────────────────────────────────────────


class TestTabularColumnsToKwargs:
    def _all(self) -> list[str]:
        return ["ts", "item_id", "sales", "promo", "extra_col"]

    def test_target_only_mapping_passes_through(self) -> None:
        mapping = TabularColumnMapping(target_col="sales")
        out = tabular_columns_to_kwargs(mapping, all_columns=self._all())
        assert out["label"] == "sales"
        assert out["ignored_columns"] == []

    def test_excluded_from_training_forwarded(self) -> None:
        mapping = TabularColumnMapping(
            target_col="sales",
            excluded_from_training=["ts", "item_id"],
        )
        out = tabular_columns_to_kwargs(mapping, all_columns=self._all())
        assert sorted(out["ignored_columns"]) == ["item_id", "ts"]

    def test_include_mode_ignores_everything_outside_selection(self) -> None:
        mapping = TabularColumnMapping(
            target_col="sales",
            column_selection_mode="include",
            column_selection=["promo"],
        )
        out = tabular_columns_to_kwargs(mapping, all_columns=self._all())
        # all_columns minus {sales (target), promo (kept)} should land in ignored
        assert set(out["ignored_columns"]) == {"ts", "item_id", "extra_col"}

    def test_exclude_mode_unions_with_excluded(self) -> None:
        mapping = TabularColumnMapping(
            target_col="sales",
            excluded_from_training=["ts"],
            column_selection_mode="exclude",
            column_selection=["extra_col"],
        )
        out = tabular_columns_to_kwargs(mapping, all_columns=self._all())
        assert set(out["ignored_columns"]) == {"ts", "extra_col"}

    def test_target_never_in_ignored(self) -> None:
        # Even if the user erroneously listed the target in excluded
        # (defense in depth — Pydantic already rejects this at parse
        # time), the mapping function must not propagate it.
        mapping = TabularColumnMapping(
            target_col="sales",
            column_selection_mode="include",
            column_selection=["promo"],
        )
        out = tabular_columns_to_kwargs(mapping, all_columns=self._all())
        assert "sales" not in out["ignored_columns"]

    def test_unknown_target_raises(self) -> None:
        mapping = TabularColumnMapping(target_col="not_a_real_column")
        with pytest.raises(ValueError, match="not found in dataset columns"):
            tabular_columns_to_kwargs(mapping, all_columns=self._all())


# ───────────────────────────────────────────────────────────────────────
# Regression config → fit kwargs
# ───────────────────────────────────────────────────────────────────────


class TestRegressionConfigToFitKwargs:
    def test_default_config_produces_baseline_kwargs(self) -> None:
        cfg = RegressionTrainingConfig()
        out = regression_config_to_fit_kwargs(cfg)
        assert out["presets"] == "medium_quality"
        assert out["eval_metric"] == "mean_squared_error"
        assert out["verbosity"] == 1
        assert out["time_limit"] == 7200
        # No hyperparameters by default.
        assert "hyperparameters" not in out
        # Default does not set inference_time_limit.
        assert "infer_limit" not in out

    def test_each_wizard_field_forwarded(self) -> None:
        cfg = RegressionTrainingConfig(
            evaluation_metric="r2",
            training_preset="high_quality",
            training_time_limit_seconds=900,
            inference_time_limit_seconds=10,
            excluded_model_types=["GBM"],
            refit_on_full_data=True,                # refit handled by trainer, not fit kwargs
            enable_verbose_logging=True,
            fit_weighted_ensemble=False,
            fit_last_ensemble_with_all_models=False,
            fit_additional_ensemble=True,
            shap_explanations=True,                  # SHAP handled by trainer, not fit kwargs
            hyperparameters='{"GBM": {"num_boost_round": 50}}',
        )
        out = regression_config_to_fit_kwargs(cfg)
        assert out["eval_metric"] == "r2"
        assert out["presets"] == "high_quality"
        assert out["time_limit"] == 900
        assert out["infer_limit"] == 10
        assert "GBM" in out["excluded_model_types"]
        # Phase 6.1d — "verbose ON" maps to AutoGluon verbosity=3
        # (info + per-model summary). Previously this was 2; bumping
        # surfaces the model-by-model details the user actually wanted
        # when they ticked the box.
        assert out["verbosity"] == 3
        assert out["fit_weighted_ensemble"] is False
        assert out["fit_full_last_level_weighted_ensemble"] is False
        assert out["full_weighted_ensemble_additionally"] is True
        assert out["hyperparameters"] == {"GBM": {"num_boost_round": 50}}

    def test_cpu_only_extends_excluded_with_gpu_models(self) -> None:
        cfg = RegressionTrainingConfig(excluded_model_types=["KNN"])
        out = regression_config_to_fit_kwargs(cfg, cpu_only=True)
        for gpu_model in GPU_REQUIRED_TABULAR:
            assert gpu_model in out["excluded_model_types"]
        assert "KNN" in out["excluded_model_types"]

    def test_cpu_only_false_keeps_only_user_exclusions(self) -> None:
        cfg = RegressionTrainingConfig(excluded_model_types=["KNN"])
        out = regression_config_to_fit_kwargs(cfg, cpu_only=False)
        for gpu_model in GPU_REQUIRED_TABULAR:
            assert gpu_model not in out["excluded_model_types"]
        assert "KNN" in out["excluded_model_types"]

    def test_nullable_time_limits_omitted(self) -> None:
        cfg = RegressionTrainingConfig(
            training_time_limit_seconds=None,
            inference_time_limit_seconds=None,
        )
        out = regression_config_to_fit_kwargs(cfg)
        assert "time_limit" not in out
        assert "infer_limit" not in out


# ───────────────────────────────────────────────────────────────────────
# Classification config → fit kwargs
# ───────────────────────────────────────────────────────────────────────


class TestClassificationConfigToFitKwargs:
    def test_default_classification_metric(self) -> None:
        cfg = ClassificationTrainingConfig()
        out = classification_config_to_fit_kwargs(cfg)
        assert out["eval_metric"] == "balanced_accuracy"

    def test_predict_probabilities_not_in_fit_kwargs(self) -> None:
        """predict_proba is a runtime concern, not a fit kwarg."""
        cfg = ClassificationTrainingConfig(predict_probabilities=True)
        out = classification_config_to_fit_kwargs(cfg)
        assert "predict_probabilities" not in out
        assert "predict_proba" not in out

    def test_categorical_metrics_forwarded(self) -> None:
        for metric in ("accuracy", "f1", "roc_auc", "log_loss", "matthews_corrcoef"):
            cfg = ClassificationTrainingConfig(evaluation_metric=metric)  # type: ignore[arg-type]
            out = classification_config_to_fit_kwargs(cfg)
            assert out["eval_metric"] == metric


# ───────────────────────────────────────────────────────────────────────
# Forecast config → fit kwargs (Phase 6 prep)
# ───────────────────────────────────────────────────────────────────────


class TestForecastConfigToFitKwargs:
    def test_minimal_forecast_kwargs(self) -> None:
        cfg = ForecastTrainingConfig(forecast_horizon=7)
        out = forecast_config_to_fit_kwargs(cfg)
        assert out["prediction_length"] == 7
        assert out["eval_metric"] == "MASE"
        assert out["presets"] == "fast_training"
        assert out["enable_ensemble"] is True

    # Phase 6.1c — when resample_enabled=True the four required
    # ResampleConfig fields must surface as AutoGluon fit kwargs.
    # Pre-6.1 this card was a UI-only orphan; the audit caught it.
    def test_resample_enabled_merges_freq_and_agg_kwargs(self) -> None:
        from app.contracts.train_v2 import ResampleConfig
        cfg = ForecastTrainingConfig(
            forecast_horizon=14,
            resample_enabled=True,
            resample_config=ResampleConfig(
                frequency_value=1,
                frequency_unit="D",
                numeric_agg="mean",
                categorical_agg="first",
            ),
        )
        out = forecast_config_to_fit_kwargs(cfg)
        assert out["freq"] == "1D"
        assert out["numeric_agg"] == "mean"
        assert out["categorical_agg"] == "first"

    def test_resample_disabled_omits_freq_and_agg_kwargs(self) -> None:
        cfg = ForecastTrainingConfig(forecast_horizon=7, resample_enabled=False)
        out = forecast_config_to_fit_kwargs(cfg)
        assert "freq" not in out
        assert "numeric_agg" not in out
        assert "categorical_agg" not in out

    def test_quantile_levels_forwarded_when_set(self) -> None:
        cfg = ForecastTrainingConfig(
            forecast_horizon=14,
            quantile_levels=[0.1, 0.5, 0.9],
        )
        out = forecast_config_to_fit_kwargs(cfg)
        assert out["quantile_levels"] == [0.1, 0.5, 0.9]

    def test_quantile_levels_omitted_when_empty(self) -> None:
        cfg = ForecastTrainingConfig(forecast_horizon=7)
        out = forecast_config_to_fit_kwargs(cfg)
        assert "quantile_levels" not in out

    def test_backtesting_kwargs_only_when_set(self) -> None:
        cfg_unset = ForecastTrainingConfig(
            forecast_horizon=7,
            backtesting_validation_windows=None,
            backtesting_step_size=None,
            backtesting_refit_frequency=None,
        )
        out = forecast_config_to_fit_kwargs(cfg_unset)
        assert "num_val_windows" not in out
        assert "val_step_size" not in out
        assert "refit_every_n_windows" not in out

        cfg_set = ForecastTrainingConfig(
            forecast_horizon=7,
            backtesting_validation_windows=5,
            backtesting_step_size=2,
            backtesting_refit_frequency=1,
        )
        out_set = forecast_config_to_fit_kwargs(cfg_set)
        assert out_set["num_val_windows"] == 5
        assert out_set["val_step_size"] == 2
        assert out_set["refit_every_n_windows"] == 1

    def test_cpu_only_excludes_gpu_forecast_models(self) -> None:
        cfg = ForecastTrainingConfig(forecast_horizon=7)
        out = forecast_config_to_fit_kwargs(cfg, cpu_only=True)
        for gpu_model in GPU_REQUIRED_FORECAST:
            assert gpu_model in out["excluded_model_types"]

    def test_user_hyperparameters_forwarded(self) -> None:
        cfg = ForecastTrainingConfig(
            forecast_horizon=7,
            hyperparameters='{"AutoARIMA": {"seasonal": True}}',
            ensemble_hyperparameters='{"WeightedEnsemble": {"ensemble_size": 10}}',
        )
        out = forecast_config_to_fit_kwargs(cfg)
        assert out["hyperparameters"] == {"AutoARIMA": {"seasonal": True}}
        assert out["ensemble_hyperparameters"] == {"WeightedEnsemble": {"ensemble_size": 10}}


# ───────────────────────────────────────────────────────────────────────
# Resample config → kwargs
# ───────────────────────────────────────────────────────────────────────


class TestResampleConfigToKwargs:
    def test_complete_config_produces_pandas_freq(self) -> None:
        cfg = ResampleConfig(
            frequency_value=7,
            frequency_unit="D",
            numeric_agg="sum",
            categorical_agg="mode",
        )
        out = resample_config_to_kwargs(cfg)
        assert out["freq"] == "7D"
        assert out["numeric_agg"] == "sum"
        assert out["categorical_agg"] == "mode"

    def test_partial_config_raises(self) -> None:
        cfg = ResampleConfig(frequency_value=7, frequency_unit=None)
        with pytest.raises(ValueError, match="frequency"):
            resample_config_to_kwargs(cfg)



# ───────────────────────────────────────────────────────────────────────
# Forecast column mapping → kwargs + column filtering
# ───────────────────────────────────────────────────────────────────────


class TestForecastColumnsToKwargs:
    def _all(self) -> list[str]:
        return ["ts", "item_id", "sales", "promo", "weather", "extra_col"]

    def test_minimal_mapping_extracts_required_kwargs(self) -> None:
        mapping = ForecastColumnMapping(
            target_col="sales",
            timestamp_col="ts",
        )
        out = forecast_columns_to_kwargs(mapping, all_columns=self._all())
        assert out["target"] == "sales"
        assert out["timestamp_column"] == "ts"
        assert "id_column" not in out
        assert "known_covariates_names" not in out
        assert "dropped_columns" not in out

    def test_full_mapping_extracts_all_kwargs(self) -> None:
        mapping = ForecastColumnMapping(
            target_col="sales",
            timestamp_col="ts",
            item_id_col="item_id",
            known_covariates=["promo", "weather"],
        )
        out = forecast_columns_to_kwargs(mapping, all_columns=self._all())
        assert out["target"] == "sales"
        assert out["timestamp_column"] == "ts"
        assert out["id_column"] == "item_id"
        assert out["known_covariates_names"] == ["promo", "weather"]

    def test_include_mode_drops_everything_outside_selection(self) -> None:
        mapping = ForecastColumnMapping(
            target_col="sales",
            timestamp_col="ts",
            item_id_col="item_id",
            column_selection_mode="include",
            column_selection=["promo"],
        )
        out = forecast_columns_to_kwargs(mapping, all_columns=self._all())
        # all_columns minus {required (sales/ts/item_id), promo} → dropped
        assert set(out["dropped_columns"]) == {"weather", "extra_col"}

    def test_include_mode_preserves_known_covariates_implicitly(self) -> None:
        # known_covariates are required for inference at predict time, so
        # they must NEVER be dropped, even if the user forgets to add
        # them to column_selection.
        mapping = ForecastColumnMapping(
            target_col="sales",
            timestamp_col="ts",
            known_covariates=["weather"],
            column_selection_mode="include",
            column_selection=["promo"],
        )
        out = forecast_columns_to_kwargs(mapping, all_columns=self._all())
        assert "weather" not in out["dropped_columns"]

    def test_exclude_mode_drops_named_columns(self) -> None:
        mapping = ForecastColumnMapping(
            target_col="sales",
            timestamp_col="ts",
            column_selection_mode="exclude",
            column_selection=["extra_col", "weather"],
        )
        out = forecast_columns_to_kwargs(mapping, all_columns=self._all())
        assert set(out["dropped_columns"]) == {"extra_col", "weather"}

    def test_exclude_mode_cannot_drop_required(self) -> None:
        # Even if the user mistakenly lists target/timestamp/id in the
        # exclude list, the mapping must NEVER propagate that.
        mapping = ForecastColumnMapping(
            target_col="sales",
            timestamp_col="ts",
            item_id_col="item_id",
            column_selection_mode="exclude",
            column_selection=["sales", "ts", "item_id", "extra_col"],
        )
        out = forecast_columns_to_kwargs(mapping, all_columns=self._all())
        assert "sales" not in out.get("dropped_columns", [])
        assert "ts" not in out.get("dropped_columns", [])
        assert "item_id" not in out.get("dropped_columns", [])
        assert "extra_col" in out["dropped_columns"]

    def test_no_selection_means_no_filtering(self) -> None:
        # When column_selection is empty in include mode (the wizard's
        # default), we DON'T drop everything — the user just hasn't
        # configured filtering yet.
        mapping = ForecastColumnMapping(
            target_col="sales",
            timestamp_col="ts",
            column_selection_mode="include",
            column_selection=[],
        )
        out = forecast_columns_to_kwargs(mapping, all_columns=self._all())
        assert "dropped_columns" not in out

    def test_unknown_target_raises(self) -> None:
        mapping = ForecastColumnMapping(
            target_col="ghost",
            timestamp_col="ts",
        )
        with pytest.raises(ValueError, match="target_col"):
            forecast_columns_to_kwargs(mapping, all_columns=self._all())

    def test_unknown_timestamp_raises(self) -> None:
        mapping = ForecastColumnMapping(
            target_col="sales",
            timestamp_col="ghost",
        )
        with pytest.raises(ValueError, match="timestamp_col"):
            forecast_columns_to_kwargs(mapping, all_columns=self._all())

    def test_unknown_item_id_raises(self) -> None:
        mapping = ForecastColumnMapping(
            target_col="sales",
            timestamp_col="ts",
            item_id_col="ghost",
        )
        with pytest.raises(ValueError, match="item_id_col"):
            forecast_columns_to_kwargs(mapping, all_columns=self._all())

    def test_unknown_covariate_raises(self) -> None:
        mapping = ForecastColumnMapping(
            target_col="sales",
            timestamp_col="ts",
            known_covariates=["ghost"],
        )
        with pytest.raises(ValueError, match="known_covariate"):
            forecast_columns_to_kwargs(mapping, all_columns=self._all())
