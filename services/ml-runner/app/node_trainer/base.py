"""BaseTrainer ABC and result dataclasses.

The contract that every Node Trainer engine fulfils. Six methods, no
engine imports, no I/O. The orchestrator's job is to wire concrete
trainers to the pipeline (snapshot download → fit → eval → upload);
this module's job is to make sure that wiring is uniform across
engines so the orchestrator never branches on engine type.

Design notes
------------

1. **No engine types in the signature.** A :class:`BaseTrainer`
   accepts the wizard-shaped :class:`TrainRequestV2` and produces
   engine-agnostic dataclasses. Adding a new engine never forces a
   change to this file.

2. **``fit`` is the entry point.** Loading the parquet, splitting,
   and running cross-validation are all engine concerns. The pipeline
   passes a parquet path and a progress callback, and asks the trainer
   to produce a :class:`TrainResult` (model bytes + leaderboard +
   metrics + optional SHAP). The trainer owns the *how*; the pipeline
   owns the *when* (claim, upload, persist).

3. **Result dataclasses are wire-friendly.** Every field is JSON-
   serialisable so a :class:`TrainResult` can be persisted to
   :class:`ml_run_metrics` / :class:`ml_run_artifacts` rows without
   adapter code in the orchestrator.

4. **``capabilities`` is the introspection surface.** The pipeline
   consults :attr:`BaseTrainer.capabilities` before invoking a method
   it might not support (e.g. ``predict_proba`` for clustering, SHAP
   for engines that don't expose attributions). Adding a capability
   = one new boolean here + handling in the orchestrator.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Awaitable, Callable

from app.contracts.train_v2 import Purpose, TrainRequestV2

# ───────────────────────────────────────────────────────────────────────
# Progress callback alias
# ───────────────────────────────────────────────────────────────────────

ProgressEvent = dict[str, Any]
"""Loose-shaped progress payload passed to the SSE layer.

Always carries a ``phase`` key; other keys depend on phase. The
pipeline forwards these through to :class:`TrainProgressEvent` after
mapping to the strict Pydantic shape.
"""

ProgressCallback = Callable[[ProgressEvent], Awaitable[None]]
"""Async callback the trainer invokes during long-running ops."""


# ───────────────────────────────────────────────────────────────────────
# Result dataclasses — wire-friendly, JSON-serialisable
# ───────────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class LeaderboardEntry:
    """One row of the AutoGluon-style leaderboard.

    Engine-agnostic shape: every engine that produces a model
    competition (AutoGluon, FLAML, H2O.ai AutoML) populates these
    fields, even if some get NaN/None. Persisted to a future
    ``ml_run_leaderboard`` table; for now lives inside the
    ``leaderboard.json`` artifact.
    """

    model: str                       # "WeightedEnsemble_L2", "LightGBMLarge", …
    score_val: float | None          # primary eval_metric, validation split
    score_test: float | None         # primary eval_metric, hold-out test (if any)
    pred_time_val: float | None      # seconds to predict the val split
    pred_time_test: float | None     # seconds to predict the test split
    fit_time: float | None           # seconds to fit
    stack_level: int | None = None   # AutoGluon stacking layer (1/2/3)
    can_infer: bool = True           # False if model was bagged and refit_full was off
    # Weight of this model inside the best WeightedEnsemble (sums to 1.0
    # across all contributing models). Populated only for models that
    # actually contribute to the ensemble; standalone models have None.
    # Drives the Model ensemble plot in ExperimentsTab (donut chart of
    # weight share). Optional — engines that don't expose this leave
    # it None and the plot renders an empty state.
    ensemble_weight: float | None = None


@dataclass(frozen=True)
class TrainResult:
    """Engine output for one ``fit()`` call.

    ``model_bytes`` is what the pipeline uploads to the ``model``
    artifact target; ``serialise()`` on the trainer produces these
    bytes after fit. Other artifacts are optional and only set when
    the engine produced them (e.g. ``shap_json`` is None when
    ``shap_explanations=False``).
    """

    model_bytes: bytes
    leaderboard: list[LeaderboardEntry]
    val_metrics: dict[str, float] = field(default_factory=dict)
    test_metrics: dict[str, float] = field(default_factory=dict)
    feature_importance: dict[str, float] | None = None
    shap_json: dict[str, Any] | None = None
    predictions_json: dict[str, Any] | None = None
    n_train: int = 0
    n_val: int = 0
    n_test: int = 0
    n_features: int = 0
    best_model: str | None = None
    engine: str = "unknown"
    engine_version: str = ""


@dataclass(frozen=True)
class PredictResult:
    """Engine output for one ``predict()`` call.

    Polymorphic by ``task``: classification carries ``probabilities``
    + ``classes``; regression carries only ``predictions``; forecast
    can carry ``quantiles`` (one prediction per quantile_level).
    """

    task: str
    predictions: list[Any]
    probabilities: list[list[float]] | None = None
    classes: list[Any] | None = None
    quantiles: dict[str, list[float]] | None = None  # {"0.1": [...], "0.5": [...]}


# ───────────────────────────────────────────────────────────────────────
# Capabilities — introspection surface
# ───────────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class TrainerCapabilities:
    """Per-engine capability flags.

    The pipeline checks these before invoking optional methods. A
    trainer that returns ``supports_shap=False`` will not be asked to
    produce SHAP attributions even if ``shap_explanations=True`` in
    the wizard payload — the API layer rejects that combination at
    request time with INVALID_INPUT.
    """

    supported_purposes: frozenset[Purpose]
    supports_predict_proba: bool = False
    supports_shap: bool = False
    supports_feature_importance: bool = True
    supports_quantile_forecast: bool = False
    supports_refit_on_full_data: bool = False
    requires_gpu: bool = False


# ───────────────────────────────────────────────────────────────────────
# Errors
# ───────────────────────────────────────────────────────────────────────


class PurposeNotSupportedError(ValueError):
    """Raised when an engine is asked to fit a purpose outside its
    declared :attr:`TrainerCapabilities.supported_purposes`.

    The factory catches this at construction time so the pipeline
    never sees it — but trainers ought to validate again inside
    :meth:`BaseTrainer.fit` for defense-in-depth.
    """


# ───────────────────────────────────────────────────────────────────────
# Abstract trainer
# ───────────────────────────────────────────────────────────────────────


class BaseTrainer(ABC):
    """Engine-agnostic Node Trainer contract.

    Concrete subclasses (TabularTrainer, TimeSeriesTrainer, …) are
    stateless until ``fit()`` is called. After fit, the trainer holds
    the fitted model in memory; ``serialise()`` produces the bytes
    that the pipeline uploads.
    """

    #: Subclasses declare which purposes they handle + optional
    #: capability flags. The factory uses this to route a wizard
    #: request to the right trainer.
    capabilities: TrainerCapabilities

    @property
    @abstractmethod
    def engine(self) -> str:
        """Short engine identifier — ``"autogluon"``, ``"flaml"``, …"""

    @property
    @abstractmethod
    def engine_version(self) -> str:
        """Engine library version, e.g. ``"1.1.1"`` for ``autogluon==1.1.1``."""

    @abstractmethod
    async def fit(
        self,
        request: TrainRequestV2,
        dataset_path: Path,
        *,
        work_dir: Path,
        progress: ProgressCallback | None = None,
    ) -> TrainResult:
        """Fit the model end-to-end.

        Implementations are responsible for:
          - Loading the parquet at ``dataset_path``.
          - Applying purpose-specific preprocessing (resample for
            forecast, column selection / exclusion for tabular).
          - Running the engine fit with kwargs derived from the
            request via :mod:`app.node_trainer.mapping`.
          - Evaluating on val + test splits if applicable.
          - Computing SHAP / feature importance per capabilities.
          - Returning a :class:`TrainResult`.

        ``work_dir`` is a scratch directory the trainer can use for
        engine-managed artifacts (AutoGluon's ``path=`` for instance).
        The pipeline cleans it up after ``fit()`` returns.

        ``progress`` is invoked at phase boundaries (engine-specific);
        the trainer never blocks on it. If the callback is None the
        trainer runs silently.
        """

    @abstractmethod
    def predict(
        self,
        instances: list[dict[str, Any]],
        *,
        with_probabilities: bool = False,
    ) -> PredictResult:
        """Run inference on a list of records.

        Must only be called after a successful :meth:`fit` (or after
        :meth:`deserialize` re-hydrates a previously-fit model).
        ``with_probabilities`` is honoured only when
        :attr:`capabilities.supports_predict_proba` is True; otherwise
        the kwarg is silently ignored.
        """

    @abstractmethod
    def serialize(self) -> bytes:
        """Return the bytes uploaded to the model artifact target.

        Implementations choose the format (joblib, pickle, torch.save,
        a tarball of an AutoGluon predictor directory). The format
        only needs to round-trip through :meth:`deserialize` on the
        same engine + version.
        """

    @classmethod
    @abstractmethod
    def deserialize(cls, blob: bytes) -> "BaseTrainer":
        """Re-hydrate a trainer from bytes produced by :meth:`serialize`.

        The returned trainer is ready for :meth:`predict` calls. The
        engine version of the blob must match the running engine
        version; mismatch raises ``ValueError`` (engine wraps).
        """

    # ── concrete helpers ──────────────────────────────────────────────

    def supports(self, purpose: Purpose) -> bool:
        """True iff this trainer can handle ``purpose``."""
        return purpose in self.capabilities.supported_purposes

    def assert_supports(self, purpose: Purpose) -> None:
        """Raise :class:`PurposeNotSupportedError` if not supported."""
        if not self.supports(purpose):
            raise PurposeNotSupportedError(
                f"engine={self.engine!r} does not support purpose={purpose!r}; "
                f"supports={sorted(self.capabilities.supported_purposes)}",
            )


__all__ = [
    "BaseTrainer",
    "LeaderboardEntry",
    "PredictResult",
    "ProgressCallback",
    "ProgressEvent",
    "PurposeNotSupportedError",
    "TrainerCapabilities",
    "TrainResult",
]
