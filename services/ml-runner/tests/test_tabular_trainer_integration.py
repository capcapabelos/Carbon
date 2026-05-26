"""Phase 6.3 — end-to-end wiring guard for TabularTrainer.

The audit caught fields the wizard captured but no longer reached
AutoGluon. This test pins every regression + classification field
to a non-default value, calls :meth:`TabularTrainer._build_fit_kwargs`
(the seam between the contract and AutoGluon), and asserts the
expected kwargs land. A regression silently dropping a field will
fail this test loud, even without AutoGluon installed.

Plus: runtime_config.json round-trip — Phase 6.1a/6.1b persists
``prediction_column_name`` + ``predict_probabilities`` inside the
predictor tarball so :meth:`deserialize` can rehydrate them.
"""

from __future__ import annotations

import uuid
from pathlib import Path

import pytest

from app.contracts.train_v2 import (
    ArtifactTarget,
    ArtifactUploadsV2,
    ClassificationTrainingConfig,
    DatasetColumn,
    DatasetRef,
    RegressionTrainingConfig,
    ResourceConfig,
    TabularColumnMapping,
    TrainRequestV2,
)
from app.node_trainer.tabular import (
    TabularTrainer,
    _read_runtime_config,
    _write_runtime_config,
)

# ─────────────────────────────────────────────────────────────────
# Request fixtures — every wizard field set to a non-default value
# ─────────────────────────────────────────────────────────────────


def _upload(name: str) -> ArtifactTarget:
    return ArtifactTarget(
        signed_url=f"https://test/{name}",
        object_path=f"ws/{name}",
        public_url=f"https://test/{name}",
    )


def _uploads(with_shap: bool = False) -> ArtifactUploadsV2:
    return ArtifactUploadsV2(
        model=_upload("model"),
        metrics=_upload("metrics"),
        leaderboard=_upload("leaderboard"),
        feature_importance=_upload("fi"),
        shap=_upload("shap") if with_shap else None,
    )


def _dataset() -> DatasetRef:
    return DatasetRef(
        dataset_id=uuid.uuid4(),
        snapshot_id=uuid.uuid4(),
        download_url="https://x.parquet",
        schema=[
            DatasetColumn(name="a", type="Double"),
            DatasetColumn(name="target", type="Double"),
        ],
    )


def _full_regression_request() -> TrainRequestV2:
    return TrainRequestV2(
        config_version=2,
        run_id=uuid.uuid4(),
        workspace_id=uuid.uuid4(),
        purpose="regression",
        dataset=_dataset(),
        tabular_column_mapping=TabularColumnMapping(
            target_col="target",
            excluded_from_training=[],
        ),
        regression_training_config=RegressionTrainingConfig(
            evaluation_metric="r2",
            training_preset="high_quality",
            training_time_limit_seconds=1800,
            inference_time_limit_seconds=5,
            excluded_model_types=["KNN"],
            prediction_column_name="my_prediction",   # Phase 6.1a
            refit_on_full_data=True,                  # handled in fit(), not mapping
            enable_verbose_logging=True,              # Phase 6.1d → verbosity=3
            fit_weighted_ensemble=False,
            fit_last_ensemble_with_all_models=False,
            fit_additional_ensemble=True,
            shap_explanations=True,                   # handled in fit(), not mapping
            hyperparameters='{"GBM": {"num_boost_round": 50}}',
        ),
        resource_config=ResourceConfig(),
        artifact_uploads=_uploads(with_shap=True),
    )


def _full_classification_request() -> TrainRequestV2:
    return TrainRequestV2(
        config_version=2,
        run_id=uuid.uuid4(),
        workspace_id=uuid.uuid4(),
        purpose="classification",
        dataset=_dataset(),
        tabular_column_mapping=TabularColumnMapping(target_col="target"),
        classification_training_config=ClassificationTrainingConfig(
            evaluation_metric="roc_auc",
            training_preset="best_quality",
            training_time_limit_seconds=3600,
            inference_time_limit_seconds=None,
            excluded_model_types=["KNN", "LR"],
            prediction_column_name="risk_score",      # Phase 6.1a
            refit_on_full_data=False,
            predict_probabilities=True,               # Phase 6.1b
            enable_verbose_logging=False,
            fit_weighted_ensemble=True,
            fit_last_ensemble_with_all_models=True,
            fit_additional_ensemble=False,
            shap_explanations=False,
            hyperparameters="",
        ),
        resource_config=ResourceConfig(),
        artifact_uploads=_uploads(),
    )


# ─────────────────────────────────────────────────────────────────
# Wizard → AutoGluon kwargs — every field accounted for
# ─────────────────────────────────────────────────────────────────


class TestRegressionWiringEndToEnd:
    def test_every_regression_wizard_field_reaches_autogluon(self) -> None:
        kwargs = TabularTrainer._build_fit_kwargs(_full_regression_request())

        # Identity
        assert kwargs["presets"] == "high_quality"
        assert kwargs["eval_metric"] == "r2"

        # Time limits
        assert kwargs["time_limit"] == 1800
        assert kwargs["infer_limit"] == 5

        # Excluded model types — includes user pick AND GPU auto-exclude
        # (cpu_only is True by default; we just check the user value made it).
        assert "KNN" in kwargs["excluded_model_types"]
        # Phase 6.1d — verbose ON ⇒ AutoGluon verbosity=3 (info + summary)
        assert kwargs["verbosity"] == 3

        # Stacking / ensemble
        assert kwargs["fit_weighted_ensemble"] is False
        assert kwargs["fit_full_last_level_weighted_ensemble"] is False
        assert kwargs["full_weighted_ensemble_additionally"] is True

        # User hyperparameters parsed
        assert kwargs["hyperparameters"] == {"GBM": {"num_boost_round": 50}}

    def test_post_fit_fields_NOT_in_kwargs(self) -> None:
        """refit_on_full_data, shap_explanations, prediction_column_name,
        predict_probabilities are all consumed AFTER fit() — they must
        never appear in the kwargs splatted into TabularPredictor.fit
        (AutoGluon would warn or error on unknown kwargs)."""
        kwargs = TabularTrainer._build_fit_kwargs(_full_regression_request())
        for forbidden in (
            "refit_on_full_data",
            "shap_explanations",
            "prediction_column_name",
            "predict_probabilities",
        ):
            assert forbidden not in kwargs, f"{forbidden} leaked into fit kwargs"


class TestClassificationWiringEndToEnd:
    def test_every_classification_wizard_field_reaches_autogluon(self) -> None:
        kwargs = TabularTrainer._build_fit_kwargs(_full_classification_request())
        assert kwargs["eval_metric"] == "roc_auc"
        assert kwargs["presets"] == "best_quality"
        assert kwargs["time_limit"] == 3600
        # Inference time limit unset ⇒ key absent
        assert "infer_limit" not in kwargs
        assert "KNN" in kwargs["excluded_model_types"]
        assert "LR" in kwargs["excluded_model_types"]
        # verbose OFF ⇒ AutoGluon verbosity=1
        assert kwargs["verbosity"] == 1
        assert kwargs["fit_weighted_ensemble"] is True

    def test_predict_probabilities_NOT_in_fit_kwargs(self) -> None:
        """predict_probabilities=True is a runtime concern (Phase 6.1b);
        the mapping must not forward it to AutoGluon's fit()."""
        kwargs = TabularTrainer._build_fit_kwargs(_full_classification_request())
        assert "predict_probabilities" not in kwargs
        assert "predict_proba" not in kwargs


# ─────────────────────────────────────────────────────────────────
# runtime_config.json round-trip (Phase 6.1a + 6.1b)
# ─────────────────────────────────────────────────────────────────


class TestRuntimeConfigRoundTrip:
    def test_write_then_read_preserves_values(self, tmp_path: Path) -> None:
        _write_runtime_config(
            tmp_path,
            output_column_name="my_prediction",
            predict_probabilities_default=True,
            problem_type="binary",
        )
        rc = _read_runtime_config(tmp_path)
        assert rc is not None
        assert rc["output_column_name"] == "my_prediction"
        assert rc["predict_probabilities_default"] is True
        assert rc["problem_type"] == "binary"
        assert rc["schema_version"] == 1

    def test_read_returns_none_when_file_absent(self, tmp_path: Path) -> None:
        """Older predictor tarballs (pre-Phase 6.1) won't carry the
        sidecar. The trainer falls back to defaults silently."""
        assert _read_runtime_config(tmp_path) is None

    def test_null_output_column_persists_as_null(self, tmp_path: Path) -> None:
        _write_runtime_config(
            tmp_path,
            output_column_name=None,
            predict_probabilities_default=False,
            problem_type="regression",
        )
        rc = _read_runtime_config(tmp_path)
        assert rc is not None
        assert rc["output_column_name"] is None
        assert rc["predict_probabilities_default"] is False

    def test_malformed_json_returns_none(self, tmp_path: Path) -> None:
        """Defensive: an unreadable sidecar shouldn't crash the
        deserialize. The trainer just degrades to pre-6.1 defaults."""
        target = tmp_path / "runtime_config.json"
        target.write_text("not valid json {{", encoding="utf-8")
        assert _read_runtime_config(tmp_path) is None


# ─────────────────────────────────────────────────────────────────
# Default state of a fresh TabularTrainer (no fit / deserialize yet)
# ─────────────────────────────────────────────────────────────────


def test_fresh_trainer_has_safe_defaults() -> None:
    t = TabularTrainer()
    assert t.output_column_name is None
    assert t._predict_probabilities_default is False
