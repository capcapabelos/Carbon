"""TrainRequest v2 — Node Trainer contract.

Source-of-truth for the ``POST /train`` payload starting with
``config_version=2``. Mirrors the wizard captured in
``components/workspace/tabs/studio/mlclassic`` and maps 1:1 to
AutoGluon ``TabularPredictor.fit`` / ``TimeSeriesPredictor.fit``
kwargs at the trainer layer.

Design notes
------------
1. **Flat root + ``model_validator``.** The wizard payload is flat
   (purpose plus three optional purpose-specific configs), so the
   contract mirrors that shape. A ``@model_validator`` enforces the
   one-of-three invariant at parse time — invalid combinations never
   reach the orchestrator.

2. **Catalogs as ``Literal``.** Every option the wizard exposes
   (metrics, presets, frequencies, model types) is a closed
   ``Literal`` in this file. Adding a new option is one diff in two
   places (here + the TS mirror) and the drift validator
   (``scripts/check-ml-contracts.ts``) catches misses.

3. **JSON strings for free-form blocks.** ``hyperparameters`` and
   ``ensemble_hyperparameters`` arrive as raw strings from the
   wizard's ``JsonEditor`` and are parsed inside the trainer with
   ``ast.literal_eval`` + a key whitelist. Treating them as opaque
   strings at the contract layer means the trainer can validate
   against the *exact* AutoGluon kwarg surface at fit time without
   leaking that surface into the contract.

4. **Discriminator-less tagged union.** ``purpose`` is the
   discriminator but the three purpose-specific config blocks are
   optional fields rather than a Pydantic discriminated union — that
   keeps the JSON wire shape flat and identical to the wizard's TS
   shape, so a TS ``z.infer<typeof TrainRequestV2>`` deserialises
   into this model directly.

Contract version
----------------
``config_version`` is a ``Literal[2]``. The integer is monotonic; any
breaking change ships as ``train_v3.py`` with a new top-level
literal. Old versions remain readable.
"""

from __future__ import annotations

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

# ───────────────────────────────────────────────────────────────────────
# Contract version
# ───────────────────────────────────────────────────────────────────────

CONFIG_VERSION = 2

Purpose = Literal["forecast", "regression", "classification"]


# ───────────────────────────────────────────────────────────────────────
# Catalogs — closed Literal sets that mirror the wizard option lists
# ───────────────────────────────────────────────────────────────────────

# Forecast (AutoGluon TimeSeries) — TS_EVALUATION_METRICS in the wizard.
ForecastEvaluationMetric = Literal[
    "MASE", "MAPE", "sMAPE", "WAPE", "MSE", "RMSE", "RMSSE", "MQL", "WQL", "SQL",
]

ForecastTrainingPreset = Literal[
    "fast_training", "medium_quality", "high_quality", "best_quality",
]

ForecastMissingFillStrategy = Literal[
    "forward_fill", "backward_fill", "mean", "median", "zero", "constant",
]

# Pandas / AutoGluon frequency aliases. 19 values mirror
# TS_FREQUENCY_UNITS in TrainingConfigStep.tsx.
ForecastFrequencyUnit = Literal[
    "auto", "B", "C", "D", "W", "M", "MS", "BM", "BMS",
    "Q", "QS", "BQ", "BQS", "Y", "YS", "BY", "BYS", "H", "T", "S",
]

ForecastNumericAgg = Literal["mean", "sum", "median", "min", "max", "first", "last"]
ForecastCategoricalAgg = Literal["first", "last", "mode"]

# AutoGluon TimeSeries model zoo (TS_MODEL_TYPES in the wizard).
ForecastModelType = Literal[
    "ADIDA", "AutoARIMA", "AutoCES", "AutoETS", "Average", "Chronos",
    "CrostonClassic", "CrostonOptimized", "CrostonSBA", "DeepAR",
    "DirectTabular", "DLinear", "DynamicOptimizedTheta", "ETS", "IMAPA",
    "Naive", "NPTS", "PatchTST", "RecursiveTabular", "SeasonalAverage",
    "SeasonalNaive", "SimpleFeedForward", "TFT", "Theta", "TiDE",
    "WaveNet", "Zero",
]

# Tabular (AutoGluon Tabular) — shared between regression + classification.
TabularPreset = Literal[
    "best_quality", "high_quality", "good_quality", "medium_quality",
    "optimize_for_deployment", "interpretable", "ignore_text",
]

TabularModelType = Literal[
    "GBM", "CAT", "XGB", "RF", "XT", "KNN", "LR",
    "NN_TORCH", "FASTAI", "FT_TRANSFORMER",
]

# 9 regression metrics — TABULAR_REGRESSION_EVAL_METRICS in the wizard.
RegressionEvaluationMetric = Literal[
    "mean_squared_error",
    "root_mean_squared_error",
    "mean_absolute_error",
    "mean_absolute_percentage_error",
    "symmetric_mean_absolute_percentage_error",
    "median_absolute_error",
    "r2",
    "pearsonr",
    "spearmanr",
]

# 12 classification metrics — TABULAR_CLASSIFICATION_EVAL_METRICS in the wizard.
ClassificationEvaluationMetric = Literal[
    "balanced_accuracy", "accuracy", "f1", "f1_macro", "f1_micro", "f1_weighted",
    "log_loss", "roc_auc", "roc_auc_ovr_macro", "precision", "recall",
    "matthews_corrcoef",
]

ColumnSelectionMode = Literal["include", "exclude"]


# ───────────────────────────────────────────────────────────────────────
# Shared atoms
# ───────────────────────────────────────────────────────────────────────


class DatasetColumn(BaseModel):
    """One column from the dataset schema.

    ``type`` is the canonical Node base-type ("Float", "Double",
    "String", "Date", "Timestamp", "Integer", ...). The trainer maps
    that to a pandas dtype + AutoGluon feature_metadata kind.
    """

    model_config = ConfigDict(frozen=True)

    name: str = Field(..., min_length=1)
    type: str = Field(..., min_length=1)
    nullable: bool = True


class DatasetRef(BaseModel):
    """Pointer to a materialized dataset snapshot.

    Node mints ``download_url`` against ``ml_dataset_snapshots.storage_uri``
    with a short TTL right before submitting the run. The trainer
    streams the Parquet from that URL — it never sees Supabase
    credentials directly.
    """

    model_config = ConfigDict(frozen=True)

    dataset_id: UUID
    snapshot_id: UUID
    download_url: str = Field(..., min_length=1)
    schema_columns: list[DatasetColumn] = Field(..., min_length=1, alias="schema")


# ───────────────────────────────────────────────────────────────────────
# Column mappings — purpose-specific
# ───────────────────────────────────────────────────────────────────────


class ForecastColumnMapping(BaseModel):
    """Column roles for AutoGluon TimeSeriesPredictor.

    ``target_col`` + ``timestamp_col`` are required by the wizard's
    Step 1 validation. ``item_id_col`` and ``known_covariates`` are
    optional but unlock multi-series + exogenous-feature paths in AG.
    """

    model_config = ConfigDict(frozen=True)

    target_col: str = Field(..., min_length=1)
    timestamp_col: str = Field(..., min_length=1)
    item_id_col: str | None = None
    known_covariates: list[str] = Field(default_factory=list)
    column_selection_mode: ColumnSelectionMode = "include"
    column_selection: list[str] = Field(default_factory=list)


class TabularColumnMapping(BaseModel):
    """Column roles for AutoGluon TabularPredictor (regression + classification)."""

    model_config = ConfigDict(frozen=True)

    target_col: str = Field(..., min_length=1)
    excluded_from_training: list[str] = Field(default_factory=list)
    column_selection_mode: ColumnSelectionMode = "include"
    column_selection: list[str] = Field(default_factory=list)


# ───────────────────────────────────────────────────────────────────────
# Resample config (forecast only)
# ───────────────────────────────────────────────────────────────────────


class ResampleConfig(BaseModel):
    """Optional time-series resampling.

    All four fields are nullable so the wizard can persist a
    partially-filled card. The trainer requires all four when
    ``resample_enabled=True`` on the parent ForecastTrainingConfig —
    that invariant is enforced by ``ForecastTrainingConfig`` itself.
    """

    model_config = ConfigDict(frozen=True)

    frequency_value: int | None = Field(default=None, ge=1)
    frequency_unit: ForecastFrequencyUnit | None = None
    numeric_agg: ForecastNumericAgg | None = None
    categorical_agg: ForecastCategoricalAgg | None = None


# ───────────────────────────────────────────────────────────────────────
# Training configs — one per purpose
# ───────────────────────────────────────────────────────────────────────


class ForecastTrainingConfig(BaseModel):
    """AutoGluon TimeSeriesPredictor.fit kwargs surface.

    Mirrors ForecastTrainingConfig in TrainingConfigStep.tsx.
    Training tab fields + Advanced tab fields are flat here; the
    trainer maps to AG's kwarg names at fit time.
    """

    model_config = ConfigDict(frozen=True)

    # Training tab
    forecast_horizon: int = Field(..., ge=1)
    evaluation_metric: ForecastEvaluationMetric = "MASE"
    time_limit_seconds: int | None = Field(default=7200, ge=1)
    training_preset: ForecastTrainingPreset = "fast_training"
    quantile_levels: list[float] = Field(default_factory=list)
    resample_enabled: bool = False
    resample_config: ResampleConfig = Field(default_factory=ResampleConfig)
    missing_value_fill_strategy: ForecastMissingFillStrategy | None = None
    enable_ensemble: bool = True
    excluded_model_types: list[ForecastModelType] = Field(default_factory=list)

    # Advanced tab
    enable_verbose_logging: bool = False
    backtesting_validation_windows: int | None = Field(default=3, ge=1)
    backtesting_step_size: int | None = Field(default=None, ge=1)
    backtesting_refit_frequency: int | None = Field(default=None, ge=1)
    max_allowed_duplicates_ratio: float = Field(default=0.05, ge=0.0, le=1.0)
    hyperparameters: str = ""              # raw JSON from JsonEditor
    ensemble_hyperparameters: str = ""     # raw JSON from JsonEditor

    @model_validator(mode="after")
    def _quantiles_in_range(self) -> "ForecastTrainingConfig":
        for q in self.quantile_levels:
            if not (0.0 < q < 1.0):
                raise ValueError(
                    f"quantile_levels values must be in (0, 1); got {q!r}",
                )
        return self

    @model_validator(mode="after")
    def _resample_consistency(self) -> "ForecastTrainingConfig":
        if not self.resample_enabled:
            return self
        rc = self.resample_config
        missing = [
            name for name, val in (
                ("frequency_value", rc.frequency_value),
                ("frequency_unit", rc.frequency_unit),
                ("numeric_agg", rc.numeric_agg),
                ("categorical_agg", rc.categorical_agg),
            ) if val is None
        ]
        if missing:
            raise ValueError(
                "resample_enabled=True requires all resample_config fields; "
                f"missing: {', '.join(missing)}",
            )
        return self


class RegressionTrainingConfig(BaseModel):
    """AutoGluon TabularPredictor.fit kwargs surface (regression).

    Mirrors RegressionTrainingConfig in TrainingConfigStep.tsx.
    """

    model_config = ConfigDict(frozen=True)

    # Training tab
    evaluation_metric: RegressionEvaluationMetric = "mean_squared_error"
    training_preset: TabularPreset = "medium_quality"
    training_time_limit_seconds: int | None = Field(default=7200, ge=1)
    inference_time_limit_seconds: int | None = Field(default=None, ge=1)
    excluded_model_types: list[TabularModelType] = Field(default_factory=list)
    prediction_column_name: str = ""
    refit_on_full_data: bool = False

    # Advanced tab
    enable_verbose_logging: bool = False
    fit_weighted_ensemble: bool = True
    fit_last_ensemble_with_all_models: bool = True
    fit_additional_ensemble: bool = False
    shap_explanations: bool = False
    hyperparameters: str = ""              # raw JSON from JsonEditor


class ClassificationTrainingConfig(BaseModel):
    """AutoGluon TabularPredictor.fit kwargs surface (classification).

    Shape matches RegressionTrainingConfig with two purpose-specific
    deltas: the eval-metric catalog is categorical, and
    ``predict_probabilities`` toggles ``predict_proba`` at inference.
    """

    model_config = ConfigDict(frozen=True)

    # Training tab
    evaluation_metric: ClassificationEvaluationMetric = "balanced_accuracy"
    training_preset: TabularPreset = "medium_quality"
    training_time_limit_seconds: int | None = Field(default=7200, ge=1)
    inference_time_limit_seconds: int | None = Field(default=None, ge=1)
    excluded_model_types: list[TabularModelType] = Field(default_factory=list)
    prediction_column_name: str = ""
    refit_on_full_data: bool = False
    predict_probabilities: bool = False

    # Advanced tab
    enable_verbose_logging: bool = False
    fit_weighted_ensemble: bool = True
    fit_last_ensemble_with_all_models: bool = True
    fit_additional_ensemble: bool = False
    shap_explanations: bool = False
    hyperparameters: str = ""              # raw JSON from JsonEditor


# ───────────────────────────────────────────────────────────────────────
# Resource config
# ───────────────────────────────────────────────────────────────────────


class ResourceConfig(BaseModel):
    """Compute resources requested for the training job.

    The trainer's subprocess wrapper translates these to RLIMIT_AS +
    CPU affinity (Linux). ``enable_gpu`` is opt-in and meaningful only
    for the deep-learning models (DeepAR, TFT, PatchTST, NN_TORCH,
    FT_TRANSFORMER); the dispatcher routes GPU runs to a different
    runtime (Modal) starting in Phase 8.
    """

    model_config = ConfigDict(frozen=True)

    vcpu_cores: int = Field(default=1, ge=1, le=64)
    memory_gb: int = Field(default=8, ge=1, le=256)
    enable_gpu: bool = False


# ───────────────────────────────────────────────────────────────────────
# Artifact uploads — pre-signed targets minted by Node
# ───────────────────────────────────────────────────────────────────────


class ArtifactTarget(BaseModel):
    """One pre-signed Storage URL for an artifact upload."""

    model_config = ConfigDict(frozen=True)

    signed_url: str = Field(..., min_length=1)
    object_path: str = Field(..., min_length=1)
    public_url: str = Field(..., min_length=1)


class ArtifactUploadsV2(BaseModel):
    """Pre-signed upload targets for every Node Trainer artifact.

    ``shap`` is required only when the chosen training config sets
    ``shap_explanations=True``; ``predictions`` is always optional
    and lets the API expose hold-out predictions for diagnostics.
    The orchestrator checks the conditional invariant in
    :class:`TrainRequestV2`.
    """

    model_config = ConfigDict(frozen=True)

    model: ArtifactTarget
    metrics: ArtifactTarget
    leaderboard: ArtifactTarget
    feature_importance: ArtifactTarget
    shap: ArtifactTarget | None = None
    predictions: ArtifactTarget | None = None


# ───────────────────────────────────────────────────────────────────────
# Root request
# ───────────────────────────────────────────────────────────────────────


class TrainRequestV2(BaseModel):
    """Request body for ``POST /train`` with ``config_version=2``.

    The contract is intentionally flat to mirror the wizard payload
    1:1. ``purpose`` selects which of the three purpose-specific
    config blocks is required; the model validator below enforces
    one-of-three and rejects the cross-purpose combinations.
    """

    model_config = ConfigDict(frozen=True, populate_by_name=True)

    # Versioning + identity
    config_version: Literal[2] = 2
    run_id: UUID
    workspace_id: UUID
    purpose: Purpose

    # Dataset (already materialized; download_url is signed by Node)
    dataset: DatasetRef

    # Purpose-specific column mapping (exactly one populated)
    forecast_column_mapping: ForecastColumnMapping | None = None
    tabular_column_mapping: TabularColumnMapping | None = None

    # Purpose-specific training config (exactly one populated)
    forecast_training_config: ForecastTrainingConfig | None = None
    regression_training_config: RegressionTrainingConfig | None = None
    classification_training_config: ClassificationTrainingConfig | None = None

    # Resources + outputs
    resource_config: ResourceConfig = Field(default_factory=ResourceConfig)
    artifact_uploads: ArtifactUploadsV2

    # ── invariants ──────────────────────────────────────────────────

    @model_validator(mode="after")
    def _exactly_one_purpose_block(self) -> "TrainRequestV2":
        """Enforce purpose ↔ block consistency.

        For ``purpose='forecast'`` exactly ``forecast_column_mapping``
        + ``forecast_training_config`` are required, and the two
        tabular blocks must be absent. Symmetric rule for the other
        two purposes.
        """
        if self.purpose == "forecast":
            if self.forecast_column_mapping is None or self.forecast_training_config is None:
                raise ValueError(
                    "purpose='forecast' requires forecast_column_mapping "
                    "and forecast_training_config",
                )
            if (
                self.tabular_column_mapping is not None
                or self.regression_training_config is not None
                or self.classification_training_config is not None
            ):
                raise ValueError(
                    "purpose='forecast' must not carry tabular_column_mapping "
                    "or regression/classification training configs",
                )
        elif self.purpose == "regression":
            if self.tabular_column_mapping is None or self.regression_training_config is None:
                raise ValueError(
                    "purpose='regression' requires tabular_column_mapping "
                    "and regression_training_config",
                )
            if (
                self.forecast_column_mapping is not None
                or self.forecast_training_config is not None
                or self.classification_training_config is not None
            ):
                raise ValueError(
                    "purpose='regression' must not carry forecast_* configs "
                    "or classification_training_config",
                )
        elif self.purpose == "classification":
            if self.tabular_column_mapping is None or self.classification_training_config is None:
                raise ValueError(
                    "purpose='classification' requires tabular_column_mapping "
                    "and classification_training_config",
                )
            if (
                self.forecast_column_mapping is not None
                or self.forecast_training_config is not None
                or self.regression_training_config is not None
            ):
                raise ValueError(
                    "purpose='classification' must not carry forecast_* configs "
                    "or regression_training_config",
                )
        return self

    @model_validator(mode="after")
    def _target_not_in_excluded(self) -> "TrainRequestV2":
        """The target column must not appear in the exclusion list."""
        if self.tabular_column_mapping is not None:
            tcm = self.tabular_column_mapping
            if tcm.target_col in tcm.excluded_from_training:
                raise ValueError(
                    f"target_col {tcm.target_col!r} cannot be in excluded_from_training",
                )
        if self.forecast_column_mapping is not None:
            fcm = self.forecast_column_mapping
            if fcm.target_col == fcm.timestamp_col:
                raise ValueError(
                    "target_col and timestamp_col must be different columns",
                )
            if fcm.target_col in fcm.known_covariates:
                raise ValueError(
                    f"target_col {fcm.target_col!r} cannot be a known_covariate",
                )
        return self

    @model_validator(mode="after")
    def _shap_upload_required_when_enabled(self) -> "TrainRequestV2":
        """If a tabular config enables SHAP, the SHAP upload target is mandatory."""
        wants_shap = (
            (self.regression_training_config is not None
             and self.regression_training_config.shap_explanations)
            or (self.classification_training_config is not None
                and self.classification_training_config.shap_explanations)
        )
        if wants_shap and self.artifact_uploads.shap is None:
            raise ValueError(
                "shap_explanations=True requires artifact_uploads.shap to be set",
            )
        return self


# ───────────────────────────────────────────────────────────────────────
# SSE event payloads — /train/v2 streaming protocol
# ───────────────────────────────────────────────────────────────────────


TrainV2Phase = Literal[
    "claim",       # atomic claim of the ml_training_runs row (pending → running)
    "download",    # streaming the snapshot Parquet from signed URL
    "load",        # reading Parquet into pandas DataFrame
    "fit",         # NodeTrainer.fit() running
    "leaderboard", # extracting leaderboard from the engine
    "eval",        # surfacing per-metric val/test scalars
    "shap",        # optional SHAP attributions
    "persist",     # writing local artifacts (model tarball, metrics.json, leaderboard.json)
    "upload",      # uploading artifacts to signed URLs
]

TrainV2ArtifactKind = Literal[
    "model",
    "metrics",
    "leaderboard",
    "feature_importance",
    "shap",
    "predictions",
]


class TrainV2ProgressEvent(BaseModel):
    """SSE ``progress`` event for /train/v2.

    Fields populated depend on the ``phase`` literal. The shape is
    intentionally permissive (all fields nullable) so the worker can
    keep its translation layer mechanical; missing keys signal "not
    applicable to this phase".
    """

    model_config = ConfigDict(frozen=True)

    phase: TrainV2Phase

    # download
    bytes_downloaded: int | None = None
    bytes_total: int | None = None

    # load
    rows_loaded: int | None = None

    # fit (engine-specific; AutoGluon emits leaderboard incrementally)
    fit_stage: str | None = None        # e.g. 'refit_full'
    models_fitted: int | None = None    # cumulative count of finished models

    # leaderboard
    leaderboard_size: int | None = None

    # eval
    metric_scope: Literal["val", "test"] | None = None
    metric_key: str | None = None
    metric_value: float | None = None

    # upload
    artifact: TrainV2ArtifactKind | None = None
    bytes_uploaded: int | None = None

    # engine identification (set once on the first 'fit' phase event)
    engine: str | None = None
    engine_version: str | None = None


class TrainV2LeaderboardRow(BaseModel):
    """One row of the engine's leaderboard, surfaced on the ``done`` event.

    Mirror of :class:`app.node_trainer.base.LeaderboardEntry` but as a
    Pydantic model so it round-trips through SSE JSON serialisation.
    """

    model_config = ConfigDict(frozen=True)

    model: str
    score_val: float | None = None
    score_test: float | None = None
    pred_time_val: float | None = None
    pred_time_test: float | None = None
    fit_time: float | None = None
    stack_level: int | None = None
    can_infer: bool = True


class TrainV2DoneEvent(BaseModel):
    """SSE terminal ``done`` event for /train/v2.

    Carries the same artifact URIs as v1 plus the leaderboard payload
    and engine identity. The worker forwards this to the API layer
    which persists it to ml_run_metrics + ml_run_artifacts.
    """

    model_config = ConfigDict(frozen=True)

    run_id: UUID
    purpose: Purpose
    engine: str
    engine_version: str
    best_model: str | None = None

    # Artifact URIs (public_url surfaces from the upload targets)
    model_uri: str
    metrics_uri: str
    leaderboard_uri: str
    feature_importance_uri: str | None = None
    shap_uri: str | None = None
    predictions_uri: str | None = None

    # Headline metrics (scope-tagged) — keyed as "val.score", "test.score", …
    metrics: dict[str, float] = {}

    # Top-of-board view embedded inline so a polling client doesn't need
    # to fetch the leaderboard artifact to render its UI.
    leaderboard: list[TrainV2LeaderboardRow] = []

    # Sample counts
    n_train: int = 0
    n_val: int = 0
    n_test: int = 0
    n_features: int = 0

    duration_ms: int = 0


class TrainV2ErrorEvent(BaseModel):
    """SSE terminal ``error`` event for /train/v2."""

    model_config = ConfigDict(frozen=True)

    code: str
    message: str


__all__ = [
    "CONFIG_VERSION",
    "Purpose",
    # Catalogs
    "ForecastEvaluationMetric",
    "ForecastTrainingPreset",
    "ForecastMissingFillStrategy",
    "ForecastFrequencyUnit",
    "ForecastNumericAgg",
    "ForecastCategoricalAgg",
    "ForecastModelType",
    "TabularPreset",
    "TabularModelType",
    "RegressionEvaluationMetric",
    "ClassificationEvaluationMetric",
    "ColumnSelectionMode",
    # Shared
    "DatasetColumn",
    "DatasetRef",
    # Mappings
    "ForecastColumnMapping",
    "TabularColumnMapping",
    # Training configs
    "ResampleConfig",
    "ForecastTrainingConfig",
    "RegressionTrainingConfig",
    "ClassificationTrainingConfig",
    # Resources + uploads
    "ResourceConfig",
    "ArtifactTarget",
    "ArtifactUploadsV2",
    # Root
    "TrainRequestV2",
    # SSE
    "TrainV2Phase",
    "TrainV2ArtifactKind",
    "TrainV2ProgressEvent",
    "TrainV2LeaderboardRow",
    "TrainV2DoneEvent",
    "TrainV2ErrorEvent",
]
