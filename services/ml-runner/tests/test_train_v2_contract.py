"""Round-trip + invariant tests for TrainRequestV2.

Locks in three things:

1. **Round-trip**: a wizard-shaped payload parses, dumps back to JSON,
   and parses again to an equal model — proves the on-the-wire shape is
   stable and that ``model_dump(by_alias=True)`` round-trips.

2. **Purpose invariants**: each of the three purposes accepts its own
   matching block triple and rejects every cross-purpose combination.

3. **Cross-field invariants**: target column constraints, SHAP upload
   requirement, resample-config completeness, quantile-level range.

The fixtures here are the canonical "looks like the wizard output"
JSON; downstream code (API route, worker, trainer) can grow tests
that import these fixtures to drive integration scenarios.
"""

from __future__ import annotations

import copy
import uuid
from typing import Any

import pytest
from pydantic import ValidationError

from app.contracts.train_v2 import (
    CONFIG_VERSION,
    ArtifactTarget,
    ArtifactUploadsV2,
    ClassificationTrainingConfig,
    DatasetRef,
    ForecastColumnMapping,
    ForecastTrainingConfig,
    RegressionTrainingConfig,
    ResampleConfig,
    ResourceConfig,
    TabularColumnMapping,
    TrainRequestV2,
)


# ───────────────────────────────────────────────────────────────────────
# Helpers — build canonical valid payloads, one per purpose
# ───────────────────────────────────────────────────────────────────────


def _make_upload(name: str) -> dict[str, str]:
    return {
        "signed_url": f"https://storage.test/upload/{name}?sig=abc",
        "object_path": f"ws/runs/{name}.bin",
        "public_url": f"https://storage.test/ws/runs/{name}.bin",
    }


def _make_dataset() -> dict[str, Any]:
    return {
        "dataset_id": str(uuid.uuid4()),
        "snapshot_id": str(uuid.uuid4()),
        "download_url": "https://storage.test/snapshot.parquet?sig=xyz",
        "schema": [
            {"name": "ts",          "type": "Timestamp", "nullable": False},
            {"name": "item_id",     "type": "String",    "nullable": False},
            {"name": "sales",       "type": "Float",     "nullable": False},
            {"name": "promo",       "type": "Boolean",   "nullable": True},
        ],
    }


def _make_uploads(*, with_shap: bool = False) -> dict[str, Any]:
    base = {
        "model":              _make_upload("model"),
        "metrics":            _make_upload("metrics"),
        "leaderboard":        _make_upload("leaderboard"),
        "feature_importance": _make_upload("feature_importance"),
        "shap":               _make_upload("shap") if with_shap else None,
        "predictions":        None,
    }
    return base


def _forecast_payload() -> dict[str, Any]:
    return {
        "config_version": 2,
        "run_id": str(uuid.uuid4()),
        "workspace_id": str(uuid.uuid4()),
        "purpose": "forecast",
        "dataset": _make_dataset(),
        "forecast_column_mapping": {
            "target_col": "sales",
            "timestamp_col": "ts",
            "item_id_col": "item_id",
            "known_covariates": ["promo"],
            "column_selection_mode": "include",
            "column_selection": [],
        },
        "tabular_column_mapping": None,
        "forecast_training_config": {
            "forecast_horizon": 7,
            "evaluation_metric": "MASE",
            "time_limit_seconds": 600,
            "training_preset": "fast_training",
            "quantile_levels": [0.1, 0.5, 0.9],
            "resample_enabled": False,
            "resample_config": {
                "frequency_value": None,
                "frequency_unit": None,
                "numeric_agg": None,
                "categorical_agg": None,
            },
            "missing_value_fill_strategy": None,
            "enable_ensemble": True,
            "excluded_model_types": ["DeepAR", "TFT"],
            "enable_verbose_logging": False,
            "backtesting_validation_windows": 3,
            "backtesting_step_size": None,
            "backtesting_refit_frequency": None,
            "max_allowed_duplicates_ratio": 0.05,
            "hyperparameters": "",
            "ensemble_hyperparameters": "",
        },
        "regression_training_config": None,
        "classification_training_config": None,
        "resource_config": {"vcpu_cores": 2, "memory_gb": 8, "enable_gpu": False},
        "artifact_uploads": _make_uploads(),
    }


def _regression_payload(*, shap: bool = False) -> dict[str, Any]:
    return {
        "config_version": 2,
        "run_id": str(uuid.uuid4()),
        "workspace_id": str(uuid.uuid4()),
        "purpose": "regression",
        "dataset": _make_dataset(),
        "forecast_column_mapping": None,
        "tabular_column_mapping": {
            "target_col": "sales",
            "excluded_from_training": ["ts"],
            "column_selection_mode": "include",
            "column_selection": [],
        },
        "forecast_training_config": None,
        "regression_training_config": {
            "evaluation_metric": "root_mean_squared_error",
            "training_preset": "medium_quality",
            "training_time_limit_seconds": 3600,
            "inference_time_limit_seconds": None,
            "excluded_model_types": [],
            "prediction_column_name": "sales_pred",
            "refit_on_full_data": False,
            "enable_verbose_logging": False,
            "fit_weighted_ensemble": True,
            "fit_last_ensemble_with_all_models": True,
            "fit_additional_ensemble": False,
            "shap_explanations": shap,
            "hyperparameters": "",
        },
        "classification_training_config": None,
        "resource_config": {"vcpu_cores": 4, "memory_gb": 16, "enable_gpu": False},
        "artifact_uploads": _make_uploads(with_shap=shap),
    }


def _classification_payload() -> dict[str, Any]:
    return {
        "config_version": 2,
        "run_id": str(uuid.uuid4()),
        "workspace_id": str(uuid.uuid4()),
        "purpose": "classification",
        "dataset": _make_dataset(),
        "forecast_column_mapping": None,
        "tabular_column_mapping": {
            "target_col": "promo",
            "excluded_from_training": [],
            "column_selection_mode": "include",
            "column_selection": [],
        },
        "forecast_training_config": None,
        "regression_training_config": None,
        "classification_training_config": {
            "evaluation_metric": "balanced_accuracy",
            "training_preset": "medium_quality",
            "training_time_limit_seconds": 1800,
            "inference_time_limit_seconds": None,
            "excluded_model_types": ["NN_TORCH"],
            "prediction_column_name": "",
            "refit_on_full_data": True,
            "predict_probabilities": True,
            "enable_verbose_logging": False,
            "fit_weighted_ensemble": True,
            "fit_last_ensemble_with_all_models": True,
            "fit_additional_ensemble": False,
            "shap_explanations": False,
            "hyperparameters": "",
        },
        "resource_config": {"vcpu_cores": 2, "memory_gb": 8, "enable_gpu": False},
        "artifact_uploads": _make_uploads(),
    }


# ───────────────────────────────────────────────────────────────────────
# Contract version
# ───────────────────────────────────────────────────────────────────────


def test_config_version_is_two() -> None:
    assert CONFIG_VERSION == 2


# ───────────────────────────────────────────────────────────────────────
# Happy-path: every purpose parses + round-trips
# ───────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "payload_factory",
    [_forecast_payload, _regression_payload, _classification_payload],
    ids=["forecast", "regression", "classification"],
)
def test_round_trip(payload_factory: Any) -> None:
    payload = payload_factory()
    parsed = TrainRequestV2.model_validate(payload)
    dumped = parsed.model_dump(mode="json", by_alias=True)
    reparsed = TrainRequestV2.model_validate(dumped)
    assert parsed == reparsed
    # And the dumped JSON matches the input on every field we sent.
    for k, v in payload.items():
        assert dumped[k] == v or (v is None and dumped[k] is None), (
            f"round-trip drift on field {k!r}: in={v!r} out={dumped[k]!r}"
        )


# ───────────────────────────────────────────────────────────────────────
# Purpose ↔ block invariant — each purpose rejects the other two
# ───────────────────────────────────────────────────────────────────────


def test_forecast_rejects_tabular_mapping() -> None:
    payload = _forecast_payload()
    payload["tabular_column_mapping"] = {
        "target_col": "sales",
        "excluded_from_training": [],
        "column_selection_mode": "include",
        "column_selection": [],
    }
    with pytest.raises(ValidationError, match="forecast"):
        TrainRequestV2.model_validate(payload)


def test_forecast_requires_forecast_blocks() -> None:
    payload = _forecast_payload()
    payload["forecast_training_config"] = None
    with pytest.raises(ValidationError, match="forecast"):
        TrainRequestV2.model_validate(payload)


def test_regression_rejects_forecast_config() -> None:
    payload = _regression_payload()
    payload["forecast_training_config"] = _forecast_payload()["forecast_training_config"]
    with pytest.raises(ValidationError, match="regression"):
        TrainRequestV2.model_validate(payload)


def test_regression_rejects_classification_config() -> None:
    payload = _regression_payload()
    payload["classification_training_config"] = (
        _classification_payload()["classification_training_config"]
    )
    with pytest.raises(ValidationError, match="regression"):
        TrainRequestV2.model_validate(payload)


def test_classification_requires_tabular_mapping() -> None:
    payload = _classification_payload()
    payload["tabular_column_mapping"] = None
    with pytest.raises(ValidationError, match="classification"):
        TrainRequestV2.model_validate(payload)


# ───────────────────────────────────────────────────────────────────────
# Cross-field invariants
# ───────────────────────────────────────────────────────────────────────


def test_target_cannot_be_in_excluded_from_training() -> None:
    payload = _regression_payload()
    payload["tabular_column_mapping"]["excluded_from_training"] = [
        payload["tabular_column_mapping"]["target_col"],
    ]
    with pytest.raises(ValidationError, match="excluded_from_training"):
        TrainRequestV2.model_validate(payload)


def test_forecast_target_cannot_equal_timestamp() -> None:
    payload = _forecast_payload()
    payload["forecast_column_mapping"]["target_col"] = (
        payload["forecast_column_mapping"]["timestamp_col"]
    )
    with pytest.raises(ValidationError, match="different columns"):
        TrainRequestV2.model_validate(payload)


def test_forecast_target_cannot_be_known_covariate() -> None:
    payload = _forecast_payload()
    payload["forecast_column_mapping"]["known_covariates"] = [
        payload["forecast_column_mapping"]["target_col"],
    ]
    with pytest.raises(ValidationError, match="known_covariate"):
        TrainRequestV2.model_validate(payload)


def test_shap_requires_upload_target() -> None:
    payload = _regression_payload(shap=True)
    payload["artifact_uploads"]["shap"] = None
    with pytest.raises(ValidationError, match="artifact_uploads.shap"):
        TrainRequestV2.model_validate(payload)


def test_shap_upload_target_accepted_when_enabled() -> None:
    payload = _regression_payload(shap=True)
    parsed = TrainRequestV2.model_validate(payload)
    assert parsed.regression_training_config is not None
    assert parsed.regression_training_config.shap_explanations is True
    assert parsed.artifact_uploads.shap is not None


def test_quantile_levels_out_of_range_rejected() -> None:
    payload = _forecast_payload()
    payload["forecast_training_config"]["quantile_levels"] = [0.5, 1.0]  # 1.0 invalid
    with pytest.raises(ValidationError):
        TrainRequestV2.model_validate(payload)


def test_resample_enabled_requires_all_fields() -> None:
    payload = _forecast_payload()
    payload["forecast_training_config"]["resample_enabled"] = True
    # leave resample_config fields as None → expect failure
    with pytest.raises(ValidationError, match="resample_enabled"):
        TrainRequestV2.model_validate(payload)


def test_resample_enabled_accepted_when_all_fields_present() -> None:
    payload = _forecast_payload()
    payload["forecast_training_config"]["resample_enabled"] = True
    payload["forecast_training_config"]["resample_config"] = {
        "frequency_value": 1,
        "frequency_unit": "D",
        "numeric_agg": "mean",
        "categorical_agg": "first",
    }
    parsed = TrainRequestV2.model_validate(payload)
    rc = parsed.forecast_training_config.resample_config  # type: ignore[union-attr]
    assert rc.frequency_unit == "D"
    assert rc.numeric_agg == "mean"


# ───────────────────────────────────────────────────────────────────────
# Catalog enforcement — invalid literals get rejected at the field level
# ───────────────────────────────────────────────────────────────────────


def test_invalid_evaluation_metric_rejected() -> None:
    payload = _regression_payload()
    payload["regression_training_config"]["evaluation_metric"] = "totally_bogus_metric"
    with pytest.raises(ValidationError):
        TrainRequestV2.model_validate(payload)


def test_invalid_forecast_model_type_rejected() -> None:
    payload = _forecast_payload()
    payload["forecast_training_config"]["excluded_model_types"] = ["NotAModel"]
    with pytest.raises(ValidationError):
        TrainRequestV2.model_validate(payload)


def test_invalid_tabular_preset_rejected() -> None:
    payload = _regression_payload()
    payload["regression_training_config"]["training_preset"] = "ultra_super_quality"
    with pytest.raises(ValidationError):
        TrainRequestV2.model_validate(payload)


# ───────────────────────────────────────────────────────────────────────
# Construction via typed objects (not just dict parsing) also works
# ───────────────────────────────────────────────────────────────────────


def test_construct_via_typed_models() -> None:
    """The Pydantic models can be built directly, not just from dicts."""
    req = TrainRequestV2(
        config_version=2,
        run_id=uuid.uuid4(),
        workspace_id=uuid.uuid4(),
        purpose="regression",
        dataset=DatasetRef.model_validate(_make_dataset()),
        tabular_column_mapping=TabularColumnMapping(target_col="sales"),
        regression_training_config=RegressionTrainingConfig(),
        resource_config=ResourceConfig(),
        artifact_uploads=ArtifactUploadsV2.model_validate(_make_uploads()),
    )
    assert req.purpose == "regression"
    assert req.regression_training_config is not None
    assert req.regression_training_config.evaluation_metric == "mean_squared_error"


# ───────────────────────────────────────────────────────────────────────
# Deep-copy independence — fixtures don't leak state between tests
# ───────────────────────────────────────────────────────────────────────


def test_payload_factories_return_independent_copies() -> None:
    a = _regression_payload()
    b = _regression_payload()
    a["tabular_column_mapping"]["target_col"] = "MUTATED"
    assert b["tabular_column_mapping"]["target_col"] != "MUTATED"
    # And the helper used internally hands out fresh dicts each call.
    one = _make_uploads()
    two = _make_uploads()
    one["model"]["object_path"] = "MUTATED"
    assert two["model"]["object_path"] != "MUTATED"
    _ = copy  # keep import even if no direct use
