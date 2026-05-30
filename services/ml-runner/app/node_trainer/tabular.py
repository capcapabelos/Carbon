"""TabularTrainer — AutoGluon Tabular wrapper.

Concrete :class:`BaseTrainer` for regression + classification. Wraps
AutoGluon's :class:`TabularPredictor` so the orchestrator only ever
sees the engine-agnostic :class:`TrainResult` shape.

Why AutoGluon
-------------
1. **Wizard fidelity.** The wizard's option lists (presets, model
   types, eval metrics, ensemble flags) are AutoGluon's accepted
   strings verbatim. Mapping is 1:1 — see :mod:`.mapping`.

2. **Leaderboard out of the box.** Every fit produces a ranked
   leaderboard with fit time, validation score, and inference time
   per model. That populates the run overview UI with zero glue.

3. **No mental load on the user.** Pick a preset, point at a column,
   click. AutoGluon does feature engineering, model selection,
   stacking, and ensembling.

Engine boundary
---------------
AutoGluon is imported inside ``fit()`` rather than at module level
so this file is importable even when ``autogluon.tabular`` is
missing — handy for the tests in ``test_node_trainer_*`` that don't
need the heavy dep. The factory checks for availability eagerly.
"""

from __future__ import annotations

import json
import logging
import shutil
import tarfile
import tempfile
from io import BytesIO
from pathlib import Path
from typing import TYPE_CHECKING, Any

from app.contracts.train_v2 import (
    ClassificationTrainingConfig,
    RegressionTrainingConfig,
    TabularColumnMapping,
    TrainRequestV2,
)

from .base import (
    BaseTrainer,
    LeaderboardEntry,
    PredictResult,
    ProgressCallback,
    PurposeNotSupportedError,
    TrainerCapabilities,
    TrainResult,
)
from .mapping import (
    classification_config_to_fit_kwargs,
    regression_config_to_fit_kwargs,
    tabular_columns_to_kwargs,
)

if TYPE_CHECKING:  # pragma: no cover
    import pandas as pd
    from autogluon.tabular import TabularPredictor

logger = logging.getLogger(__name__)

# ───────────────────────────────────────────────────────────────────────
# Capability declaration
# ───────────────────────────────────────────────────────────────────────

_TABULAR_CAPABILITIES = TrainerCapabilities(
    supported_purposes=frozenset({"regression", "classification"}),
    supports_predict_proba=True,
    supports_shap=True,
    supports_feature_importance=True,
    supports_quantile_forecast=False,
    supports_refit_on_full_data=True,
    requires_gpu=False,
)


# ───────────────────────────────────────────────────────────────────────
# Helper — load + split + problem_type detection
# ───────────────────────────────────────────────────────────────────────


def _detect_problem_type(
    request: TrainRequestV2,
    df_target: "pd.Series[Any]",
) -> str:
    """AutoGluon's ``problem_type`` kwarg accepts 'regression',
    'binary', 'multiclass', or 'quantile'.

    We pick from the request purpose first, then refine for
    classification based on the actual cardinality of the target
    column (binary if exactly 2 unique non-null values, else multiclass).
    """
    if request.purpose == "regression":
        return "regression"
    if request.purpose == "classification":
        nunique = int(df_target.dropna().nunique())
        return "binary" if nunique == 2 else "multiclass"
    raise PurposeNotSupportedError(
        f"TabularTrainer cannot handle purpose={request.purpose!r}",
    )


def _split_holdout(
    df: "pd.DataFrame",
    *,
    test_size: float = 0.2,
    seed: int = 42,
    stratify_col: str | None = None,
) -> "tuple[pd.DataFrame, pd.DataFrame]":
    """Stratified hold-out split for evaluation.

    AutoGluon internally splits train↔val; we additionally carve out
    a hold-out test set so the leaderboard's ``score_test`` column has
    a value (otherwise it's all None). Stratification is automatic
    for classification (use the target column).
    """
    from sklearn.model_selection import train_test_split

    stratify = df[stratify_col] if stratify_col else None
    train_df, test_df = train_test_split(
        df,
        test_size=test_size,
        random_state=seed,
        stratify=stratify,
    )
    return train_df, test_df


# ───────────────────────────────────────────────────────────────────────
# Trainer implementation
# ───────────────────────────────────────────────────────────────────────


class TabularTrainer(BaseTrainer):
    """AutoGluon Tabular wrapper for regression + classification.

    Lifecycle:
      1. ``fit(request, dataset_path, work_dir, progress)`` →
         loads parquet, splits, fits AutoGluon, evaluates,
         and returns a :class:`TrainResult`. The predictor is
         retained on ``self._predictor`` for follow-up calls to
         :meth:`predict`.
      2. ``serialize()`` tarballs the predictor directory.
      3. ``deserialize(blob)`` invertes (1)+(2) on a fresh instance.
    """

    capabilities = _TABULAR_CAPABILITIES

    # Filename for the runtime config embedded inside the predictor
    # tarball. Phase 6.1: persists `prediction_column_name` +
    # `predict_probabilities` so `predict()` honours the wizard's
    # toggles after a `deserialize()`. Self-contained — no DB lookup.
    _RUNTIME_CONFIG_FILENAME = "runtime_config.json"

    def __init__(self) -> None:
        self._predictor: "TabularPredictor | None" = None
        self._predictor_dir: Path | None = None
        self._problem_type: str | None = None
        self._engine_version: str = ""
        # Phase 6.1a — set by fit() / deserialize() from the wizard
        # config. Non-empty string → rename the predict output column.
        self._output_column_name: str | None = None
        # Phase 6.1b — when True and task is classification, predict()
        # returns probabilities by default (not class labels).
        self._predict_probabilities_default: bool = False

    # ── identity ──────────────────────────────────────────────────────

    @property
    def engine(self) -> str:
        return "autogluon-tabular"

    @property
    def engine_version(self) -> str:
        return self._engine_version

    # ── fit ───────────────────────────────────────────────────────────

    async def fit(
        self,
        request: TrainRequestV2,
        dataset_path: Path,
        *,
        work_dir: Path,
        progress: ProgressCallback | None = None,
    ) -> TrainResult:
        self.assert_supports(request.purpose)
        if request.tabular_column_mapping is None:
            raise ValueError(
                "TabularTrainer requires tabular_column_mapping on the request",
            )

        # ── 1. Engine import (lazy) ────────────────────────────────────
        from autogluon.tabular import TabularPredictor

        try:
            import autogluon  # type: ignore[import-not-found]
            self._engine_version = getattr(autogluon, "__version__", "")
        except ImportError:
            self._engine_version = ""

        import pandas as pd

        # ── 2. Load parquet ────────────────────────────────────────────
        if progress is not None:
            await progress({"phase": "load"})
        df = pd.read_parquet(dataset_path)
        if len(df) == 0:
            raise ValueError("dataset is empty (0 rows)")
        if len(df) < 10:
            raise ValueError(
                f"dataset has only {len(df)} rows — AutoGluon needs at least "
                f"10 rows to train (20+ recommended for meaningful results)"
            )
        all_columns: list[str] = list(df.columns)

        # ── 3. Resolve column kwargs (label + ignored_columns) ────────
        column_kwargs = tabular_columns_to_kwargs(
            request.tabular_column_mapping,
            all_columns=all_columns,
        )
        target_col: str = column_kwargs["label"]

        # ── 3b. Validate target column quality ───────────────────────
        target_series = df[target_col]
        n_valid = int(target_series.dropna().nunique())
        if n_valid == 0:
            raise ValueError(
                f"target column '{target_col}' has no valid (non-null) values"
            )
        if request.purpose == "classification" and n_valid < 2:
            raise ValueError(
                f"target column '{target_col}' has only {n_valid} unique value — "
                f"classification requires at least 2 distinct classes"
            )

        # ── 4. Decide problem_type from purpose + target cardinality ──
        problem_type = _detect_problem_type(request, target_series)
        self._problem_type = problem_type

        # ── 5. Hold-out split for diagnostic leaderboard.score_test ──
        stratify_col = target_col if problem_type in ("binary", "multiclass") else None
        test_fraction = 0.2 if len(df) >= 25 else max(1 / len(df), 0.1)
        train_df, test_df = _split_holdout(
            df,
            test_size=test_fraction,
            seed=42,
            stratify_col=stratify_col,
        )

        if progress is not None:
            await progress({
                "phase": "split",
                "n_train": len(train_df),
                "n_test": len(test_df),
            })

        # ── 6. Build AutoGluon fit kwargs from the wizard config ──────
        fit_kwargs = self._build_fit_kwargs(request)
        fit_kwargs.update(column_kwargs)  # label + ignored_columns

        # ── 7. Predictor directory inside the scratch work_dir ────────
        predictor_dir = work_dir / "ag_predictor"
        predictor_dir.mkdir(parents=True, exist_ok=True)
        self._predictor_dir = predictor_dir

        # ── 8. Construct + fit ────────────────────────────────────────
        if progress is not None:
            await progress({"phase": "fit", "engine": self.engine})

        label = fit_kwargs.pop("label")
        ignored = fit_kwargs.pop("ignored_columns", [])

        if ignored:
            train_df = train_df.drop(columns=[c for c in ignored if c in train_df.columns])
            if test_df is not None:
                test_df = test_df.drop(columns=[c for c in ignored if c in test_df.columns])

        predictor = TabularPredictor(
            label=label,
            path=str(predictor_dir),
            problem_type=problem_type,
            eval_metric=fit_kwargs.pop("eval_metric"),
        )
        predictor.fit(train_data=train_df, **fit_kwargs)

        # ── 9. Optional refit_on_full_data (regression+classification) ──
        cfg = self._purpose_config(request)
        if getattr(cfg, "refit_on_full_data", False):
            if progress is not None:
                await progress({"phase": "fit", "stage": "refit_full"})
            predictor.refit_full()

        self._predictor = predictor

        # ── 9b. Persist runtime knobs into the tarball (Phase 6.1) ──
        # `prediction_column_name` + `predict_probabilities` are wizard
        # fields that drive the predict() shape, not the fit(). We
        # embed them in a sidecar JSON inside the predictor dir so a
        # later deserialize() round-trips them — keeps the trainer
        # self-contained, no DB lookups at predict time.
        self._output_column_name = (
            getattr(cfg, "prediction_column_name", "") or None
        )
        self._predict_probabilities_default = bool(
            getattr(cfg, "predict_probabilities", False),
        )
        _write_runtime_config(
            predictor_dir,
            output_column_name=self._output_column_name,
            predict_probabilities_default=self._predict_probabilities_default,
            problem_type=problem_type,
        )

        # ── 10. Evaluate + leaderboard + feature_importance ───────────
        if progress is not None:
            await progress({"phase": "eval"})

        leaderboard_df = predictor.leaderboard(test_df, silent=True)
        ensemble_weights = self._extract_ensemble_weights(predictor)
        leaderboard = self._leaderboard_to_entries(leaderboard_df, ensemble_weights)

        # Full metric suite via predictor.evaluate() — returns ALL metrics
        # AutoGluon supports for this problem_type (mean_squared_error,
        # r2, pearsonr, etc. for regression; accuracy, f1, roc_auc, etc.
        # for classification). The leaderboard's score_test is only the
        # primary metric — we need the full set for the Metrics subtab.
        test_metrics = self._evaluate_all_metrics(predictor, test_df, problem_type)
        val_metrics: dict[str, float] = {}
        try:
            val_score = _safe_float(leaderboard_df.iloc[0].get("score_val")) if len(leaderboard_df) > 0 else None
            if val_score is not None:
                eval_metric_name = predictor.eval_metric.name if hasattr(predictor.eval_metric, "name") else str(predictor.eval_metric)
                val_metrics = {eval_metric_name: val_score}
        except Exception:  # noqa: BLE001
            logger.warning("val_metrics extraction failed; continuing without", exc_info=True)

        feature_importance: dict[str, float] | None
        if self.capabilities.supports_feature_importance:
            try:
                fi_df = predictor.feature_importance(test_df, silent=True)
                feature_importance = self._feature_importance_to_dict(fi_df)
            except Exception:  # noqa: BLE001 — FI is best-effort
                logger.warning("feature_importance failed; continuing without it", exc_info=True)
                feature_importance = None
        else:
            feature_importance = None

        # ── 10b. Persist predictions for the Plots subtab (Phase 7.5) ──
        # The frontend's purpose-specific charts (residuals_diagnostics,
        # confusion_matrix, roc_curve) derive everything they need
        # from y_true + y_pred (+ y_proba for classification). We hand
        # them over via the predictions.json artifact so the Plots
        # subtab can render real visuals instead of placeholders.
        predictions_json: dict[str, Any] | None = None
        try:
            features_test = test_df.drop(columns=[target_col])
            y_true = test_df[target_col].tolist()
            y_pred = predictor.predict(features_test).tolist()
            predictions_payload: dict[str, Any] = {
                "task": problem_type,
                "target_col": target_col,
                "y_true": y_true,
                "y_pred": y_pred,
            }
            if problem_type in ("binary", "multiclass"):
                proba_df = predictor.predict_proba(features_test)
                predictions_payload["y_proba"] = proba_df.values.tolist()
                predictions_payload["classes"] = [str(c) for c in proba_df.columns]
            predictions_json = predictions_payload
        except Exception:  # noqa: BLE001 — predictions are best-effort
            logger.warning("predictions persistence failed", exc_info=True)
            predictions_json = None

        # ── 11. Optional SHAP attributions ────────────────────────────
        shap_json: dict[str, Any] | None = None
        if getattr(cfg, "shap_explanations", False) and len(test_df) >= 5:
            if progress is not None:
                await progress({"phase": "eval", "stage": "shap"})
            shap_json = self._compute_shap(predictor, test_df.sample(
                n=min(len(test_df), 200), random_state=42,
            ))

        # ── 12. Serialise the predictor + return ──────────────────────
        model_bytes = self._tarball_dir(predictor_dir)
        best_model_row = leaderboard[0] if leaderboard else None
        best_model = best_model_row.model if best_model_row else None

        if progress is not None:
            await progress({"phase": "persist", "bytes": len(model_bytes)})

        return TrainResult(
            model_bytes=model_bytes,
            leaderboard=leaderboard,
            val_metrics=val_metrics,
            test_metrics=test_metrics,
            feature_importance=feature_importance,
            shap_json=shap_json,
            predictions_json=predictions_json,
            n_train=len(train_df),
            n_val=0,  # AutoGluon owns the val split internally; surfaced via leaderboard
            n_test=len(test_df),
            n_features=len(all_columns) - 1 - len(column_kwargs.get("ignored_columns", [])),
            best_model=best_model,
            engine=self.engine,
            engine_version=self._engine_version,
        )

    # ── predict ───────────────────────────────────────────────────────

    def predict(
        self,
        instances: list[dict[str, Any]],
        *,
        with_probabilities: bool = False,
    ) -> PredictResult:
        if self._predictor is None:
            raise RuntimeError("predict() called before fit() / deserialize()")
        import pandas as pd

        # Phase 6.1b — honor the wizard's `predict_probabilities`
        # toggle as a default. The caller's explicit `with_probabilities=True`
        # still wins; we only flip the default from False → True when
        # the model was fit with that flag set and the task supports it.
        effective_with_proba = with_probabilities or (
            self._predict_probabilities_default
            and self._problem_type in ("binary", "multiclass")
        )

        df = pd.DataFrame(instances)
        preds = self._predictor.predict(df)
        predictions: list[Any] = preds.tolist()

        if effective_with_proba and self._problem_type in ("binary", "multiclass"):
            proba_df = self._predictor.predict_proba(df)
            classes = list(proba_df.columns)
            probabilities = proba_df.values.tolist()
            return PredictResult(
                task=self._problem_type,
                predictions=predictions,
                probabilities=probabilities,
                classes=classes,
            )

        task = self._problem_type or "regression"
        return PredictResult(task=task, predictions=predictions)

    # ── Phase 6.1a — expose the wizard's prediction_column_name ──
    @property
    def output_column_name(self) -> str | None:
        """The custom output column the wizard asked for, or None.

        Batch inference (Phase 7) will use this to rename the
        target-named column on the produced DataFrame. The live
        `predict()` flow above returns a `predictions: list[Any]` so
        the name is not surfaced — but it round-trips via the tarball
        so the model carries its own naming preference."""
        return self._output_column_name

    # ── serialize / deserialize ───────────────────────────────────────

    def serialize(self) -> bytes:
        if self._predictor_dir is None:
            raise RuntimeError("serialize() called before fit()")
        return self._tarball_dir(self._predictor_dir)

    @classmethod
    def deserialize(cls, blob: bytes) -> "TabularTrainer":
        from autogluon.tabular import TabularPredictor

        inst = cls()
        # Restore into a fresh temp dir owned by the instance.
        tmp = Path(tempfile.mkdtemp(prefix="ag_predictor_"))
        with tarfile.open(fileobj=BytesIO(blob), mode="r:gz") as tar:
            # Filter prevents path traversal via members like "../../etc/passwd".
            tar.extractall(tmp, filter="data")  # type: ignore[arg-type]
        # The tarball root is a single directory named ag_predictor — open it.
        # Pick the first directory inside tmp (we wrote exactly one).
        inner = next((p for p in tmp.iterdir() if p.is_dir()), None)
        if inner is None:
            raise ValueError("deserialized tarball did not contain a predictor directory")
        inst._predictor_dir = inner
        inst._predictor = TabularPredictor.load(str(inner))
        inst._problem_type = inst._predictor.problem_type
        try:
            import autogluon  # type: ignore[import-not-found]
            inst._engine_version = getattr(autogluon, "__version__", "")
        except ImportError:
            inst._engine_version = ""
        # Phase 6.1 — restore runtime knobs persisted into the tarball.
        rc = _read_runtime_config(inner)
        if rc is not None:
            inst._output_column_name = rc.get("output_column_name") or None
            inst._predict_probabilities_default = bool(
                rc.get("predict_probabilities_default", False),
            )
            # problem_type from the JSON is informational — the loaded
            # predictor is the authoritative source (already set above).
        return inst

    # ── internal helpers ──────────────────────────────────────────────

    @staticmethod
    def _purpose_config(
        request: TrainRequestV2,
    ) -> RegressionTrainingConfig | ClassificationTrainingConfig:
        if request.purpose == "regression":
            cfg = request.regression_training_config
            assert cfg is not None  # invariant on the Pydantic model
            return cfg
        if request.purpose == "classification":
            cfg = request.classification_training_config
            assert cfg is not None
            return cfg
        raise PurposeNotSupportedError(
            f"TabularTrainer cannot handle purpose={request.purpose!r}",
        )

    @staticmethod
    def _build_fit_kwargs(request: TrainRequestV2) -> dict[str, Any]:
        cpu_only = not request.resource_config.enable_gpu
        if request.purpose == "regression":
            return regression_config_to_fit_kwargs(
                request.regression_training_config,  # type: ignore[arg-type]
                cpu_only=cpu_only,
            )
        if request.purpose == "classification":
            return classification_config_to_fit_kwargs(
                request.classification_training_config,  # type: ignore[arg-type]
                cpu_only=cpu_only,
            )
        raise PurposeNotSupportedError(
            f"TabularTrainer cannot build kwargs for purpose={request.purpose!r}",
        )

    @staticmethod
    def _leaderboard_to_entries(
        df: "pd.DataFrame",
        ensemble_weights: dict[str, float] | None = None,
    ) -> list[LeaderboardEntry]:
        """Convert AutoGluon's leaderboard DataFrame to our dataclass.

        AutoGluon columns: ``model``, ``score_val``, ``score_test``,
        ``pred_time_val``, ``pred_time_test``, ``fit_time``,
        ``stack_level``, ``can_infer``. We tolerate missing columns
        (older AutoGluon versions emit a subset).

        ``ensemble_weights`` (when present) is a ``{model_name: weight}``
        dict surfaced by :meth:`_extract_ensemble_weights`. Models that
        appear in it get the weight populated; the others stay None so
        the Model ensemble plot can filter on "contributes to ensemble"
        without an extra lookup.
        """
        weights = ensemble_weights or {}
        entries: list[LeaderboardEntry] = []
        for _, row in df.iterrows():
            model_name = str(row.get("model", ""))
            entries.append(
                LeaderboardEntry(
                    model=model_name,
                    score_val=_safe_float(row.get("score_val")),
                    score_test=_safe_float(row.get("score_test")),
                    pred_time_val=_safe_float(row.get("pred_time_val")),
                    pred_time_test=_safe_float(row.get("pred_time_test")),
                    fit_time=_safe_float(row.get("fit_time")),
                    stack_level=_safe_int(row.get("stack_level")),
                    can_infer=bool(row.get("can_infer", True)),
                    ensemble_weight=weights.get(model_name),
                ),
            )
        return entries

    @staticmethod
    def _extract_ensemble_weights(predictor: Any) -> dict[str, float]:
        """Pull the per-model weight share of the best WeightedEnsemble.

        AutoGluon's ``predictor.info()`` exposes the full model graph
        including stacker layers; the ``WeightedEnsemble`` row carries
        a ``model_weights`` mapping that drives the ``children_info``
        composition. We read the *best* model — falling back to the
        last ensemble row in the leaderboard — and surface its weights.

        Returns an empty dict when no ensemble was trained (e.g. quality
        preset 'best_quality' with a single bag) so the Plot subtab can
        render an empty state without raising. Any exception during
        extraction is logged but never propagates: the leaderboard is
        still useful even if ensemble weights are missing.
        """
        try:
            info = predictor.info()
        except Exception:  # noqa: BLE001 — predictor.info() is best-effort
            logger.warning("predictor.info() failed; skipping ensemble weights", exc_info=True)
            return {}

        try:
            best_model = predictor.model_best
        except Exception:  # noqa: BLE001
            best_model = None

        model_info_map = info.get("model_info") or {}

        # Try the best model first; fall back to any model whose
        # ``model_weights`` is non-empty (typically the top
        # WeightedEnsemble row of the leaderboard).
        candidates: list[str] = []
        if isinstance(best_model, str) and best_model in model_info_map:
            candidates.append(best_model)
        for name, entry in model_info_map.items():
            if name in candidates:
                continue
            mw = (entry or {}).get("model_weights")
            if isinstance(mw, dict) and mw:
                candidates.append(name)

        for name in candidates:
            entry = model_info_map.get(name) or {}
            mw = entry.get("model_weights")
            if not isinstance(mw, dict) or not mw:
                continue
            out: dict[str, float] = {}
            for child_name, weight in mw.items():
                try:
                    val = float(weight)
                except (TypeError, ValueError):
                    continue
                # Skip non-positive weights — AutoGluon can emit them
                # transiently during stacker assembly; they don't
                # contribute to the final prediction.
                if val > 0:
                    out[str(child_name)] = val
            if out:
                return out

        return {}

    @staticmethod
    def _extract_metrics_from_leaderboard(
        df: "pd.DataFrame",
        *,
        scope: str,
    ) -> dict[str, float]:
        """Aggregate scope-specific scalar metrics from the leaderboard.

        The dict is keyed by ``"{model}.{column}"`` and only includes
        the top model's primary score for now. Phase 4 will widen
        this with per-model row persistence.
        """
        if len(df) == 0:
            return {}
        top = df.iloc[0]
        key = f"score_{scope}"
        val = _safe_float(top.get(key))
        if val is None:
            return {}
        return {"score": val}

    @staticmethod
    def _evaluate_all_metrics(
        predictor: "TabularPredictor",
        test_df: "pd.DataFrame",
        problem_type: str,
    ) -> dict[str, float]:
        """Compute the full suite of AutoGluon metrics for ``test_df``.

        For regression: mean_squared_error, root_mean_squared_error,
        mean_absolute_error, median_absolute_error, r2, pearsonr,
        spearmanr.

        For binary classification: accuracy, balanced_accuracy, f1,
        precision, recall, roc_auc, log_loss, matthews_corrcoef.

        For multiclass: accuracy, balanced_accuracy, f1_macro,
        f1_micro, f1_weighted, log_loss, roc_auc_ovr_macro.

        AutoGluon stores metrics as "higher is better" so error metrics
        are returned negated; we flip them back to their natural sign.
        """
        if problem_type == "regression":
            metric_names = [
                "mean_squared_error", "root_mean_squared_error",
                "mean_absolute_error", "median_absolute_error",
                "mean_absolute_percentage_error",
                "symmetric_mean_absolute_percentage_error",
                "r2", "pearsonr", "spearmanr",
            ]
        elif problem_type == "binary":
            metric_names = [
                "accuracy", "balanced_accuracy", "f1",
                "f1_macro", "f1_micro", "f1_weighted",
                "precision", "recall", "roc_auc",
                "log_loss", "matthews_corrcoef",
            ]
        elif problem_type == "multiclass":
            metric_names = [
                "accuracy", "balanced_accuracy",
                "f1_macro", "f1_micro", "f1_weighted",
                "log_loss", "roc_auc_ovr_macro",
                "matthews_corrcoef",
            ]
        else:
            return {}

        out: dict[str, float] = {}
        try:
            result = predictor.evaluate(
                test_df,
                silent=True,
                auxiliary_metrics=True,
                detailed_report=False,
            )
            if isinstance(result, dict):
                # AutoGluon returns negative scores for error metrics; flip them
                ERROR_METRICS = {
                    "mean_squared_error", "root_mean_squared_error",
                    "mean_absolute_error", "median_absolute_error",
                    "log_loss", "mean_absolute_percentage_error",
                    "symmetric_mean_absolute_percentage_error",
                }
                for k, v in result.items():
                    if k in metric_names:
                        fv = _safe_float(v)
                        if fv is None:
                            continue
                        if k in ERROR_METRICS and fv <= 0:
                            fv = -fv
                        out[k] = fv
        except Exception:  # noqa: BLE001
            logger.warning("predictor.evaluate failed; metric set will be limited", exc_info=True)

        return out

    @staticmethod
    def _feature_importance_to_dict(df: "pd.DataFrame") -> dict[str, float]:
        """AutoGluon FI columns: ``importance``, ``stddev``, etc.

        Index is the feature name. We surface only the ``importance``
        scalar per feature; stddev + p-value land in the JSON artifact
        in Phase 4.
        """
        out: dict[str, float] = {}
        for feature, row in df.iterrows():
            score = _safe_float(row.get("importance"))
            if score is not None:
                out[str(feature)] = score
        return out

    @staticmethod
    def _compute_shap(
        predictor: "TabularPredictor",
        sample_df: "pd.DataFrame",
    ) -> dict[str, Any] | None:
        """Phase 7.2 — real SHAP attributions via :class:`shap.KernelExplainer`.

        KernelExplainer is model-agnostic so it works with AutoGluon's
        ensemble (we don't know which underlying model wins). The
        background set is drawn from `sample_df` (the test split) to
        keep predict cost proportional to dataset shape.

        Sample sizes are conservative defaults — KernelExplainer is
        O(N_background × N_explain × N_features) in predict calls:
          - background N=50 (smaller summary set via shap.sample)
          - explain   N=20 (rows we actually attribute)
        On a 12-feature model this is ~12k predict calls — minutes,
        not hours. The user opted in via `shapExplanations=True`, so
        the latency is acceptable; the trainer's progress callback
        already emits a `phase=eval, stage=shap` event before this.

        Payload schema (consumed by the Experiments → Plots subtab
        in Phase 7.5):
          {
            "method": "shap.KernelExplainer",
            "base_value": float | list[float],   # expected model output
            "feature_names": list[str],
            "values": list[list[float]],         # [n_explain × n_features]
            "samples": list[dict[str, Any]],     # the explained rows
            "expected_class": str | None,        # classif → which proba
          }

        Returns ``None`` if SHAP isn't installed or any step errors —
        the wizard's request still succeeds, the artifact just isn't
        produced (caller already handles `shap_json is None`).
        """
        try:
            import shap  # type: ignore[import-not-found]
        except ImportError:
            logger.warning("shap library not installed; skipping SHAP attribution")
            return None

        try:
            label = predictor.label
            problem_type = predictor.problem_type
            # Features only — KernelExplainer expects the input shape
            # the model was trained on. Drop the label column.
            feature_df = sample_df.drop(columns=[label], errors="ignore")
            if feature_df.empty:
                return None

            # Build a model-agnostic predict callable. For classification
            # we explain the probability of the first non-baseline class
            # (column 1 when binary) to keep the shape unambiguous.
            if problem_type in ("binary", "multiclass"):
                explained_class_index = 1 if problem_type == "binary" else 0
                def predict_fn(X):
                    proba_df = predictor.predict_proba(X)
                    return proba_df.iloc[:, explained_class_index].to_numpy()
                expected_class = str(
                    predictor.predict_proba(feature_df.head(1)).columns[explained_class_index]
                )
            else:
                def predict_fn(X):
                    return predictor.predict(X).to_numpy()
                expected_class = None

            # Background + explain windows. shap.sample picks a kmeans-
            # style summary of the background so KernelExplainer stays
            # bounded on big datasets.
            background_size = min(50, len(feature_df))
            explain_size = min(20, len(feature_df))
            background = shap.sample(feature_df, background_size, random_state=42)
            explain_rows = feature_df.head(explain_size)

            explainer = shap.KernelExplainer(predict_fn, background)
            # `silent=True` suppresses the per-row progress bar in stdout.
            shap_values = explainer.shap_values(explain_rows, silent=True)

            # KernelExplainer.shap_values returns:
            #   - ndarray [n_samples × n_features] for single-output
            #   - list of ndarrays for multi-output (one per class)
            # We've already collapsed classification to a single class
            # via predict_fn, so the shape is always 2D here.
            if hasattr(shap_values, "tolist"):
                values_payload = shap_values.tolist()
            else:
                # Defensive: if a future shap version returns a list,
                # take the first (we explained one class anyway).
                first = shap_values[0] if isinstance(shap_values, list) else shap_values
                values_payload = first.tolist() if hasattr(first, "tolist") else first

            base = explainer.expected_value
            base_payload: Any
            if hasattr(base, "tolist"):
                base_payload = base.tolist()
            else:
                base_payload = float(base) if isinstance(base, (int, float)) else base

            return {
                "method": "shap.KernelExplainer",
                "base_value": base_payload,
                "feature_names": list(feature_df.columns),
                "values": values_payload,
                "samples": explain_rows.to_dict(orient="records"),
                "expected_class": expected_class,
                "background_size": background_size,
                "explain_size": explain_size,
            }
        except Exception:  # noqa: BLE001 — SHAP is best-effort
            logger.warning(
                "SHAP computation failed; continuing without it",
                exc_info=True,
            )
            return None

    @staticmethod
    def _tarball_dir(directory: Path) -> bytes:
        """Tar+gzip a directory into a bytes blob.

        AutoGluon predictors are a directory tree (models, metadata,
        leaderboard). We tar+gzip into ``directory.name`` so the
        archive root is a stable single folder, then read back.
        """
        buf = BytesIO()
        with tarfile.open(fileobj=buf, mode="w:gz") as tar:
            tar.add(str(directory), arcname=directory.name)
        return buf.getvalue()


# ───────────────────────────────────────────────────────────────────────
# Local helpers
# ───────────────────────────────────────────────────────────────────────


def _safe_float(value: Any) -> float | None:
    """Coerce to float, returning None for NaN/None/non-numeric values."""
    if value is None:
        return None
    try:
        f = float(value)
    except (TypeError, ValueError):
        return None
    if f != f:  # NaN
        return None
    return f


# Phase 6.1 — runtime config sidecar inside the predictor tarball ────

_RUNTIME_CONFIG_FILENAME = TabularTrainer._RUNTIME_CONFIG_FILENAME  # type: ignore[attr-defined]


def _write_runtime_config(
    predictor_dir: Path,
    *,
    output_column_name: str | None,
    predict_probabilities_default: bool,
    problem_type: str,
) -> None:
    """Write `runtime_config.json` next to the AutoGluon predictor
    files. The tarball includes everything under `predictor_dir`, so
    this lands in the artifact automatically without changing the
    serialize path."""
    payload = {
        "output_column_name": output_column_name,
        "predict_probabilities_default": predict_probabilities_default,
        "problem_type": problem_type,
        "schema_version": 1,
    }
    target = predictor_dir / _RUNTIME_CONFIG_FILENAME
    target.write_text(json.dumps(payload, indent=2), encoding="utf-8")


def _read_runtime_config(predictor_dir: Path) -> dict[str, Any] | None:
    """Read `runtime_config.json` from a deserialised predictor dir.
    Returns ``None`` when the file is missing (older tarballs that
    pre-date Phase 6.1) — the trainer falls back to defaults that
    match the wizard's pre-6.1 behaviour."""
    target = predictor_dir / _RUNTIME_CONFIG_FILENAME
    if not target.exists():
        return None
    try:
        return json.loads(target.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        logger.warning(
            "runtime_config.json present but unreadable; falling back to defaults",
            extra={"path": str(target)},
        )
        return None


def _safe_int(value: Any) -> int | None:
    if value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None
    finally:
        # No-op clause to keep the type checker happy with mixed returns.
        pass


# Compat shim so `shutil` import doesn't get flagged as unused — we
# reserve it for Phase 1.B refactoring (using shutil.make_archive
# instead of manual tarfile, once we benchmark which is faster on
# Railway's slow disks).
_ = shutil


__all__ = ["TabularTrainer"]
