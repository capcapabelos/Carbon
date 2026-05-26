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

    def __init__(self) -> None:
        self._predictor: "TabularPredictor | None" = None
        self._predictor_dir: Path | None = None
        self._problem_type: str | None = None
        self._engine_version: str = ""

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
        all_columns: list[str] = list(df.columns)

        # ── 3. Resolve column kwargs (label + ignored_columns) ────────
        column_kwargs = tabular_columns_to_kwargs(
            request.tabular_column_mapping,
            all_columns=all_columns,
        )
        target_col: str = column_kwargs["label"]

        # ── 4. Decide problem_type from purpose + target cardinality ──
        problem_type = _detect_problem_type(request, df[target_col])
        self._problem_type = problem_type

        # ── 5. Hold-out split for diagnostic leaderboard.score_test ──
        stratify_col = target_col if problem_type in ("binary", "multiclass") else None
        train_df, test_df = _split_holdout(
            df,
            test_size=0.2,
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

        # `label` and `path` aren't fit kwargs — they're constructor kwargs.
        label = fit_kwargs.pop("label")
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

        # ── 10. Evaluate + leaderboard + feature_importance ───────────
        if progress is not None:
            await progress({"phase": "eval"})

        leaderboard_df = predictor.leaderboard(test_df, silent=True)
        leaderboard = self._leaderboard_to_entries(leaderboard_df)

        val_metrics = self._extract_metrics_from_leaderboard(
            leaderboard_df, scope="val",
        )
        test_metrics = self._extract_metrics_from_leaderboard(
            leaderboard_df, scope="test",
        )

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

        # ── 11. Optional SHAP attributions ────────────────────────────
        shap_json: dict[str, Any] | None = None
        if getattr(cfg, "shap_explanations", False):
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
            predictions_json=None,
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

        df = pd.DataFrame(instances)
        preds = self._predictor.predict(df)
        predictions: list[Any] = preds.tolist()

        if with_probabilities and self._problem_type in ("binary", "multiclass"):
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
    def _leaderboard_to_entries(df: "pd.DataFrame") -> list[LeaderboardEntry]:
        """Convert AutoGluon's leaderboard DataFrame to our dataclass.

        AutoGluon columns: ``model``, ``score_val``, ``score_test``,
        ``pred_time_val``, ``pred_time_test``, ``fit_time``,
        ``stack_level``, ``can_infer``. We tolerate missing columns
        (older AutoGluon versions emit a subset).
        """
        entries: list[LeaderboardEntry] = []
        for _, row in df.iterrows():
            entries.append(
                LeaderboardEntry(
                    model=str(row.get("model", "")),
                    score_val=_safe_float(row.get("score_val")),
                    score_test=_safe_float(row.get("score_test")),
                    pred_time_val=_safe_float(row.get("pred_time_val")),
                    pred_time_test=_safe_float(row.get("pred_time_test")),
                    fit_time=_safe_float(row.get("fit_time")),
                    stack_level=_safe_int(row.get("stack_level")),
                    can_infer=bool(row.get("can_infer", True)),
                ),
            )
        return entries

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
        """Best-effort SHAP computation.

        AutoGluon ships SHAP via ``predictor.predict_proba(... ,
        as_pandas=True)`` combined with the ``shap`` library; the
        full plumbing lands in Phase 4. For Phase 1 we surface the
        feature_importance dict as a SHAP-shaped payload so the
        artifact upload target is exercised but with a placeholder
        when SHAP isn't yet wired.
        """
        try:
            fi_df = predictor.feature_importance(sample_df, silent=True)
        except Exception:  # noqa: BLE001
            logger.warning("SHAP placeholder failed; returning empty", exc_info=True)
            return None
        return {
            "method": "feature_importance_placeholder",
            "note": "Real SHAP attributions land in Phase 4.",
            "values": {
                str(k): _safe_float(v.get("importance"))
                for k, v in fi_df.iterrows()
            },
        }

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
