"""Pydantic v2 DTOs for the ml-runner.

Materialize:
  - :class:`MaterializeRequest`     — request body for ``POST /materialize``.
  - :class:`MaterializeProgressEvent` — SSE ``progress`` payload.
  - :class:`MaterializeDoneEvent`     — SSE terminal ``done`` payload.
  - :class:`MaterializeErrorEvent`    — SSE terminal ``error`` payload.

Train:
  - :class:`TrainRequest`        — request body for ``POST /train``.
  - :class:`TrainProgressEvent`  — SSE ``progress`` payload.
  - :class:`TrainDoneEvent`      — SSE terminal ``done`` payload.
  - :class:`TrainErrorEvent`     — SSE terminal ``error`` payload.

These models are the contract between the Node bridge and this
service. Keep them stable; bump request models only by adding
optional fields.
"""

from __future__ import annotations

from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator


# ──────────────────────────────────────────────────────────────────
# Request
# ──────────────────────────────────────────────────────────────────


SupportedColumnType = Literal["integer", "number", "string", "boolean", "timestamp"]


class MaterializeColumn(BaseModel):
    """One column from the dataset schema. ``type`` is what the runner
    will tell pyarrow; concrete arrow types are decided in
    :func:`app.materialize.build_arrow_schema`."""

    model_config = ConfigDict(frozen=True)

    name: str = Field(..., min_length=1)
    type: SupportedColumnType
    nullable: bool = True


class MaterializeUpload(BaseModel):
    """Pre-signed Storage URL the runner uploads the Parquet to.

    Node mints these via :func:`lib/ml/storage.signedUploadUrl`. The
    ``signed_url`` is one-shot (~2h TTL); the ``public_url`` is what
    we persist on ``ml_dataset_snapshots.storage_uri`` so future reads
    can mint download URLs from it.
    """

    model_config = ConfigDict(frozen=True)

    signed_url: str = Field(..., min_length=1)
    object_path: str = Field(..., min_length=1)
    public_url: str = Field(..., min_length=1)


class MaterializeRequest(BaseModel):
    model_config = ConfigDict(frozen=True)

    run_id: UUID
    snapshot_id: UUID
    workspace_id: UUID
    dataset_id: UUID
    version: int = Field(..., ge=1)
    expected_row_count: int = Field(..., ge=0)
    columns: list[MaterializeColumn] = Field(..., min_length=1)
    upload: MaterializeUpload


# ──────────────────────────────────────────────────────────────────
# SSE event payloads
# ──────────────────────────────────────────────────────────────────


MaterializePhase = Literal["claim", "stream", "upload"]


class MaterializeProgressEvent(BaseModel):
    """SSE ``progress`` event. Fields populated depend on ``phase``."""

    model_config = ConfigDict(frozen=True)

    phase: MaterializePhase
    rows_read: int | None = None
    rows_total_est: int | None = None
    bytes_uploaded: int | None = None
    bytes_total: int | None = None


class MaterializeDoneEvent(BaseModel):
    """SSE terminal ``done`` event."""

    model_config = ConfigDict(frozen=True)

    snapshot_id: UUID
    row_count: int = Field(..., ge=0)
    size_bytes: int = Field(..., ge=0)
    sha256: str
    storage_uri: str
    partition_count: int = Field(default=1, ge=1)
    duration_ms: int = Field(..., ge=0)


class MaterializeErrorEvent(BaseModel):
    """SSE terminal ``error`` event."""

    model_config = ConfigDict(frozen=True)

    code: str
    message: str


# ──────────────────────────────────────────────────────────────────
# Train — request
# ──────────────────────────────────────────────────────────────────


SupportedTask = Literal[
    "binary_classification",
    "multiclass_classification",
    "regression",
    "clustering",
    "anomaly_detection",
]
SupportedAlgorithm = Literal[
    # AutoGluon — Node Trainer / Studio wizard (PR Live deployment)
    "autogluon_tabular_classifier",
    "autogluon_tabular_regressor",
    # Boosting (PR4.5.2)
    "xgboost_classifier",
    "xgboost_regressor",
    "lightgbm_classifier",
    "lightgbm_regressor",
    "catboost_classifier",
    "catboost_regressor",
    # sklearn fallbacks (PR4.5.3)
    "sklearn_logistic",
    "sklearn_linear_regression",
    "sklearn_random_forest_classifier",
    "sklearn_random_forest_regressor",
    # Unsupervised (PR4.5.3)
    "kmeans",
    "isolation_forest",
]


class TrainColumn(BaseModel):
    """One feature column the trainer should consume.

    Type drives DataFrame coercion in :mod:`app.training.data` and
    encoding choices in the algorithm adapter (numeric vs categorical).
    """

    model_config = ConfigDict(frozen=True)

    name: str = Field(..., min_length=1)
    type: SupportedColumnType
    nullable: bool = True


class TrainTarget(BaseModel):
    """Target column + task definition.

    ``column`` is required for supervised tasks (binary/multiclass
    classification, regression). For unsupervised tasks (clustering,
    anomaly_detection) the target column is irrelevant — leave None.
    """

    model_config = ConfigDict(frozen=True)

    column: str | None = None
    task: SupportedTask
    classes: list[str] | None = None

    @model_validator(mode="after")
    def _column_required_for_supervised(self) -> "TrainTarget":
        supervised = self.task in (
            "binary_classification",
            "multiclass_classification",
            "regression",
        )
        if supervised and not self.column:
            raise ValueError(
                f"target.column is required when task='{self.task}'",
            )
        return self


class TrainSplit(BaseModel):
    """Train/validation/test split config. Ratios must sum to 1.0
    (within ``1e-6`` tolerance)."""

    model_config = ConfigDict(frozen=True)

    train_ratio: float = Field(default=0.6, gt=0.0, lt=1.0)
    val_ratio: float = Field(default=0.2, gt=0.0, lt=1.0)
    test_ratio: float = Field(default=0.2, gt=0.0, lt=1.0)
    seed: int = Field(default=42)
    stratify: bool = True

    @model_validator(mode="after")
    def _ratios_sum_to_one(self) -> "TrainSplit":
        total = self.train_ratio + self.val_ratio + self.test_ratio
        if abs(total - 1.0) > 1e-6:
            raise ValueError(
                f"train+val+test ratios must sum to 1.0, got {total}",
            )
        return self


class TrainHyperparameters(BaseModel):
    """Hyperparameters for the boosting family (XGBoost / LightGBM /
    CatBoost). Sklearn fallbacks + KMeans + IsolationForest read what
    they need from :attr:`extra`; the typed fields below are
    boosting-shaped defaults that those adapters ignore."""

    model_config = ConfigDict(frozen=True)

    max_depth: int = Field(default=6, ge=1, le=20)
    n_estimators: int = Field(default=100, ge=1, le=10_000)
    learning_rate: float = Field(default=0.1, gt=0.0, le=1.0)
    subsample: float = Field(default=1.0, gt=0.0, le=1.0)
    colsample_bytree: float = Field(default=1.0, gt=0.0, le=1.0)
    min_child_weight: float = Field(default=1.0, ge=0.0)
    reg_alpha: float = Field(default=0.0, ge=0.0)
    reg_lambda: float = Field(default=1.0, ge=0.0)
    early_stopping_rounds: int | None = Field(default=10, ge=1)
    # Algorithm-specific overrides not covered by the boosting-shaped
    # fields above. KMeans requires ``n_clusters`` here; IsolationForest
    # accepts ``contamination``; sklearn fallbacks accept ``C``,
    # ``penalty``, ``max_iter``, etc. Each adapter validates its own keys.
    extra: dict[str, Any] = Field(default_factory=dict)


class TrainHpo(BaseModel):
    """Optuna HPO config. ``enabled=False`` is the v1 default; when
    True the trainer runs ``n_trials`` with a baked-in TPE search
    space and uses ``best_params`` for the final fit."""

    model_config = ConfigDict(frozen=True)

    enabled: bool = False
    n_trials: int = Field(default=20, ge=1, le=200)
    timeout_seconds: int | None = Field(default=None, ge=1)


class TrainArtifactTarget(BaseModel):
    """One pre-signed Storage URL the trainer uploads an artifact to.

    Mirrors :class:`MaterializeUpload` shape but kept distinct so the
    intent of each (model.joblib vs metrics.json vs importance.json)
    stays explicit at the call site.
    """

    model_config = ConfigDict(frozen=True)

    signed_url: str = Field(..., min_length=1)
    object_path: str = Field(..., min_length=1)
    public_url: str = Field(..., min_length=1)


class TrainArtifactUploads(BaseModel):
    """Three pre-signed targets the trainer writes into."""

    model_config = ConfigDict(frozen=True)

    model: TrainArtifactTarget
    metrics: TrainArtifactTarget
    feature_importance: TrainArtifactTarget


class TrainRequest(BaseModel):
    """Request body for ``POST /train``.

    Node has already materialized the snapshot (``status='ready'``)
    and minted a download URL + 3 upload URLs. The trainer is
    responsible for: claiming the run row, fetching the parquet,
    splitting, fitting, evaluating, uploading artifacts, and marking
    the run succeeded.
    """

    model_config = ConfigDict(frozen=True)

    run_id: UUID
    workspace_id: UUID
    dataset_id: UUID
    snapshot_id: UUID

    # Snapshot download (signed GET URL minted by Node).
    snapshot_download_url: str = Field(..., min_length=1)

    # Algorithm + task definition.
    algorithm: SupportedAlgorithm
    target: TrainTarget
    feature_columns: list[TrainColumn] = Field(..., min_length=1)

    # Split + hyperparameters + optional HPO. All have sane defaults.
    split: TrainSplit = Field(default_factory=TrainSplit)
    hyperparameters: TrainHyperparameters = Field(default_factory=TrainHyperparameters)
    hpo: TrainHpo = Field(default_factory=TrainHpo)

    # Artifact upload targets.
    artifact_uploads: TrainArtifactUploads

    @model_validator(mode="after")
    def _target_not_in_features(self) -> "TrainRequest":
        feature_names = {c.name for c in self.feature_columns}
        if self.target.column in feature_names:
            raise ValueError(
                f"target column {self.target.column!r} must not appear in feature_columns",
            )
        return self


# ──────────────────────────────────────────────────────────────────
# Train — SSE event payloads
# ──────────────────────────────────────────────────────────────────


TrainPhase = Literal[
    "claim",
    "download",
    "load",
    "split",
    "hpo",
    "fit",
    "eval",
    "upload",
    "persist",
]

TrainArtifactKind = Literal["model", "metrics", "feature_importance"]


class TrainProgressEvent(BaseModel):
    """SSE ``progress`` event. Fields populated depend on ``phase``."""

    model_config = ConfigDict(frozen=True)

    phase: TrainPhase

    # download
    bytes_downloaded: int | None = None
    bytes_total: int | None = None

    # load
    rows_loaded: int | None = None

    # split
    n_train: int | None = None
    n_val: int | None = None
    n_test: int | None = None

    # hpo
    trial_number: int | None = None
    total_trials: int | None = None

    # fit
    iteration: int | None = None
    total_iterations: int | None = None

    # eval
    metric_key: str | None = None
    metric_value: float | None = None

    # upload
    artifact: TrainArtifactKind | None = None
    bytes_uploaded: int | None = None


class TrainDoneEvent(BaseModel):
    """SSE terminal ``done`` event."""

    model_config = ConfigDict(frozen=True)

    run_id: UUID
    model_uri: str
    metrics_uri: str
    feature_importance_uri: str
    metrics: dict[str, float]
    best_params: dict[str, float | int | str | bool] | None = None
    n_train: int = Field(..., ge=0)
    n_val: int = Field(..., ge=0)
    n_test: int = Field(..., ge=0)
    n_features: int = Field(..., ge=1)
    duration_ms: int = Field(..., ge=0)


class TrainErrorEvent(BaseModel):
    """SSE terminal ``error`` event."""

    model_config = ConfigDict(frozen=True)

    code: str
    message: str


# ──────────────────────────────────────────────────────────────────
# Predict (PR6.4) — JSON 1-shot, no SSE
# ──────────────────────────────────────────────────────────────────


class PredictSignatureField(BaseModel):
    """One input column expected by the served model. Mirror of
    :class:`ModelSignatureField` on the Node side; used to validate
    incoming ``instances`` before the adapter sees the data."""

    model_config = ConfigDict(frozen=True)

    name: str = Field(..., min_length=1)
    type: str = Field(..., min_length=1)
    nullable: bool = True


class PredictRequest(BaseModel):
    """Request body for ``POST /predict``.

    Node mints ``model_download_url`` against the registry artifact and
    passes ``expected_sha256`` from ``ml_model_versions.artifact_hash``
    so the cache can fail fast on storage drift. The runner never holds
    Supabase credentials directly — same trust boundary as /train.
    """

    model_config = ConfigDict(frozen=True)

    workspace_id: UUID
    model_id: UUID
    version: int = Field(..., ge=1)

    algorithm: SupportedAlgorithm
    task: SupportedTask

    model_download_url: str = Field(..., min_length=1)
    expected_sha256: str | None = None

    # Empty signature_inputs is allowed and means "no schema
    # available — pass instances through to the adapter without
    # projection". Use case: user dropped a .pkl from an estimator that
    # doesn't expose feature_names_ post-load (rare; most adapters do).
    # See _build_dataframe in routers/predict.py for the empty-signature
    # fast path.
    signature_inputs: list[PredictSignatureField] = Field(default_factory=list)
    instances: list[dict[str, Any]] = Field(..., min_length=1)


class PredictByAliasRequest(BaseModel):
    """Request body for ``POST /predict/alias`` — M4 serving wire-up.

    Unlike :class:`PredictRequest` (which requires the caller to resolve
    the alias and supply a signed download URL), this model lets the
    runner own the full resolution pipeline:

    1. Resolve ``(workspace_id, model_name, alias)`` → :class:`ResolvedAlias`
       via the in-memory :class:`AliasResolver` (DB query only on cache miss).
    2. Mint a signed download URL from Supabase Storage on model cache miss.
    3. Load and cache the model via :class:`ModelCache` (single-flight).
    4. Run the adapter and return the standard :class:`PredictResponse`.

    ``validate`` controls input schema enforcement:
    - ``"off"``    — skip entirely (use when caller guarantees correctness).
    - ``"soft"``   — log a warning but proceed.  Default.
    - ``"strict"`` — return HTTP 400 ``SCHEMA_MISMATCH`` on the first violation.
    """

    model_config = ConfigDict(frozen=True)

    workspace_id: UUID
    model_name: str = Field(..., min_length=1)
    alias: str = Field(
        ...,
        min_length=2,
        description="Alias to resolve, e.g. 'production' or 'staging'.",
    )
    instances: list[dict[str, Any]] = Field(..., min_length=1)
    validate: Literal["off", "soft", "strict"] = "soft"

    # Egress context (mode A′) — minted by Node and relayed to the egress
    # chokepoint for executable-external versions. None for every other
    # serving path.
    egress_context: dict[str, Any] | None = None
    egress_sig: str | None = None
    egress_deadline_unix_ms: int | None = None


class PredictModelInfo(BaseModel):
    """Echo of the model that served the prediction. Aids client-side
    audit logs ("which exact version answered this request?")."""

    model_config = ConfigDict(frozen=True)

    id: UUID
    version: int
    sha256: str
    size_bytes: int


class PredictCacheInfo(BaseModel):
    """Tells the caller whether the model was served from memory."""

    model_config = ConfigDict(frozen=True)

    hit: bool


class PredictResponseClassification(BaseModel):
    """Response for binary + multiclass classification tasks."""

    model_config = ConfigDict(frozen=True)

    task: Literal["binary_classification", "multiclass_classification"]
    n_instances: int = Field(..., ge=0)
    model: PredictModelInfo
    cache: PredictCacheInfo
    predictions: list[Any]
    probabilities: list[list[float]]
    classes: list[Any]


class PredictResponseRegression(BaseModel):
    """Response for regression tasks."""

    model_config = ConfigDict(frozen=True)

    task: Literal["regression"]
    n_instances: int = Field(..., ge=0)
    model: PredictModelInfo
    cache: PredictCacheInfo
    predictions: list[float]


class PredictResponseClustering(BaseModel):
    """Response for clustering tasks (KMeans)."""

    model_config = ConfigDict(frozen=True)

    task: Literal["clustering"]
    n_instances: int = Field(..., ge=0)
    model: PredictModelInfo
    cache: PredictCacheInfo
    clusters: list[int]


class PredictResponseAnomaly(BaseModel):
    """Response for anomaly-detection tasks (IsolationForest).

    ``anomaly_scores`` follows the public convention ``higher = more
    anomalous`` — the adapter handles the sklearn sign flip internally.
    """

    model_config = ConfigDict(frozen=True)

    task: Literal["anomaly_detection"]
    n_instances: int = Field(..., ge=0)
    model: PredictModelInfo
    cache: PredictCacheInfo
    anomaly_scores: list[float]
    is_anomaly: list[bool]


class PredictResponseCustom(BaseModel):
    """Response shape for user-supplied adapters (Approach A — Phase 2).

    Returned when the version ships its own ``adapter.py`` via SDK
    ``publish()``. The adapter's ``predict()`` is contractually
    ``Any -> Any`` so we serialise whatever it returned under
    ``predictions`` and let the caller branch on ``task='custom'``.
    """

    model_config = ConfigDict(frozen=True)

    task: Literal["custom"]
    n_instances: int = Field(..., ge=0)
    model: PredictModelInfo
    cache: PredictCacheInfo
    predictions: Any


PredictResponse = (
    PredictResponseClassification
    | PredictResponseRegression
    | PredictResponseClustering
    | PredictResponseAnomaly
    | PredictResponseCustom
)
"""Union of the per-task response shapes plus the ``custom`` variant
for user-shipped adapters. The router selects the right one based on
the result type from the adapter's ``predict()`` (or on
``ResolvedAlias.has_user_adapter`` for the user-adapter branch)."""


class PredictErrorBody(BaseModel):
    """Body of every non-2xx /predict response."""

    model_config = ConfigDict(frozen=True)

    code: str
    message: str


# ──────────────────────────────────────────────────────────────────
# Deploy probe — Foundry-parity Fase 2
# ──────────────────────────────────────────────────────────────────


class DeployProbeRequest(BaseModel):
    """Request body for ``POST /deploy/probe``.

    Node calls this synchronously after ``ml_deploy_version`` flips the
    alias to ``deployment_state='starting'``. The runner:
      1. Loads the adapter via the same ModelCache as /predict (so the
         first real request after probe success is warm).
      2. If ``signature_inputs`` is non-empty, synthesises a single
         zero-valued row matching the schema and calls ``adapter.predict``.
      3. Returns ``{status:'ok' | 'failed' | 'timeout', error?}``.

    The result is fed back into ``ml_record_deployment_health`` so the
    alias transitions to ``ready`` or ``failed`` atomically.

    For user-shipped adapters (Approach A), pass ``adapter_source_url``
    + ``adapter_class_name`` instead of ``algorithm``. Both-or-neither
    enforced by the model validator.
    """

    model_config = ConfigDict(frozen=True)

    workspace_id: UUID
    model_id: UUID
    version: int = Field(..., ge=1)

    # Built-in adapter dispatch (XOR with user-adapter fields below).
    algorithm: SupportedAlgorithm | None = None
    task: SupportedTask | None = None

    # Model artifact location + integrity check.
    model_download_url: str = Field(..., min_length=1)
    expected_sha256: str | None = None

    # Input schema used to synthesise a single probe row. Empty list
    # means "skip the predict step, validate load only".
    signature_inputs: list[PredictSignatureField] = Field(default_factory=list)

    # User-adapter (Approach A) path — both set together.
    adapter_source_url: str | None = None
    adapter_class_name: str | None = None

    timeout_seconds: float = Field(default=30.0, gt=0.0, le=300.0)

    @model_validator(mode="after")
    def _adapter_branch_consistency(self) -> "DeployProbeRequest":
        has_user_adapter = bool(self.adapter_source_url) and bool(self.adapter_class_name)
        has_partial_user_adapter = (
            bool(self.adapter_source_url) != bool(self.adapter_class_name)
        )
        if has_partial_user_adapter:
            raise ValueError(
                "adapter_source_url and adapter_class_name must be set together",
            )
        if has_user_adapter:
            # User-adapter path doesn't need built-in algorithm dispatch.
            if self.algorithm is not None or self.task is not None:
                raise ValueError(
                    "algorithm/task must be None when adapter_source_url is set",
                )
        else:
            # Built-in adapter path requires both.
            if self.algorithm is None or self.task is None:
                raise ValueError(
                    "algorithm and task are required when not using a user adapter",
                )
        return self


class DeployProbeResponse(BaseModel):
    """Result of a deploy probe.

    ``status``
        ``'ok'`` if load + (optional) predict succeeded; ``'failed'`` on
        any exception; ``'timeout'`` if the wall clock exceeded
        ``timeout_seconds``.
    ``error``
        Human-readable failure summary (first 500 chars of the exception).
        ``None`` on success.
    ``stage``
        Where the probe got to — useful for narrowing root cause in the
        UI without parsing the error string.
    ``latency_ms``
        Wall-clock duration of the probe handler.
    ``cache_hit``
        Whether the model was already in the LRU cache. Useful for
        operators inspecting cold-start behaviour.
    """

    model_config = ConfigDict(frozen=True)

    status: Literal["ok", "failed", "timeout"]
    error: str | None = None
    stage: Literal["adapter_resolve", "download", "load", "predict", "complete"]
    latency_ms: int = Field(..., ge=0)
    cache_hit: bool = False


# ──────────────────────────────────────────────────────────────────
# Undeploy — H1 close-the-loop on stop/disable
# ──────────────────────────────────────────────────────────────────


class UndeployRequest(BaseModel):
    """Request body for ``POST /undeploy``.

    Called by Node after :func:`disableDeployment` flips the alias to
    ``deployment_state='disabled'``. The runner removes the pin so the
    cache slot is freed up (other deployments can take its place) and
    the LRU may evict the entry on the next miss.

    Idempotent: a no-op when the key is not pinned. Safe to retry."""

    model_config = ConfigDict(frozen=True)

    workspace_id: UUID
    model_id: UUID
    version: int = Field(..., ge=1)


class UndeployResponse(BaseModel):
    """Result of an undeploy. ``was_pinned`` tells the caller whether
    the unpin actually did anything; helpful when correlating with
    multiple Node-side disable calls (race detection)."""

    model_config = ConfigDict(frozen=True)

    was_pinned: bool
    pinned_count: int = Field(..., ge=0)


# ──────────────────────────────────────────────────────────────────
# Observability (H4) — surface runtime serving state to Node
# ──────────────────────────────────────────────────────────────────


class LiveHealthRecord(BaseModel):
    """One probe outcome from the background health loop (H3).

    ``status`` is ``'ok'`` or ``'failed'`` — same vocabulary as the
    deploy probe but stripped to two values since this loop has no
    timeout dimension (it doesn't enforce a wall-clock budget; sweeps
    that drag will just slow the overall interval).
    """

    model_config = ConfigDict(frozen=True)

    checked_at_ms: int = Field(..., ge=0)
    status: Literal["ok", "failed"]
    latency_ms: int = Field(..., ge=0)
    error: str | None = None


class ObservabilityResponse(BaseModel):
    """Snapshot of a single (workspace_id, model_id, version) triple.

    ``cache_status`` axes:
      * ``pinned``  — pinned + resident
      * ``warm``    — resident but not pinned (lazy /predict cache)
      * ``absent``  — never loaded by this replica

    ``live_health`` is null when the background loop has not yet
    completed a sweep for this key (typical right after restart, before
    the first tick fires)."""

    model_config = ConfigDict(frozen=True)

    cache_status: Literal["pinned", "warm", "absent"]
    loaded_at_ms: int | None = None
    size_bytes: int | None = None
    sha256: str | None = None
    live_health: LiveHealthRecord | None = None
