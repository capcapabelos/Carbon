"""TimeSeriesTrainer — AutoGluon TimeSeries wrapper.

Concrete :class:`BaseTrainer` for the forecast purpose. Wraps
:class:`autogluon.timeseries.TimeSeriesPredictor` so the orchestrator
treats forecast runs identically to tabular ones — the only difference
is the data shape (long-format multi-series Parquet vs flat tabular).

Phase 7.1 — completes the forecast purpose that's been UI-only since
Phase 4.2. The wizard captures 17 forecast fields; this trainer
honours every one of them through :mod:`.mapping`.
"""

from __future__ import annotations

import json
import logging
import tarfile
import tempfile
from io import BytesIO
from pathlib import Path
from typing import TYPE_CHECKING, Any

from app.contracts.train_v2 import (
    ForecastTrainingConfig,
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
    forecast_columns_to_kwargs,
    forecast_config_to_fit_kwargs,
)

if TYPE_CHECKING:  # pragma: no cover
    import pandas as pd
    from autogluon.timeseries import TimeSeriesDataFrame, TimeSeriesPredictor

logger = logging.getLogger(__name__)

# ───────────────────────────────────────────────────────────────────────
# Capability declaration
# ───────────────────────────────────────────────────────────────────────

_TIMESERIES_CAPABILITIES = TrainerCapabilities(
    supported_purposes=frozenset({"forecast"}),
    supports_predict_proba=False,
    supports_shap=False,
    supports_feature_importance=False,  # AG TimeSeries doesn't expose FI uniformly
    supports_quantile_forecast=True,
    supports_refit_on_full_data=False,
    requires_gpu=False,  # CPU-only model subset by default; GPU models are gris-out
)


# ───────────────────────────────────────────────────────────────────────
# Helpers
# ───────────────────────────────────────────────────────────────────────


def _check_duplicates_ratio(
    df: "pd.DataFrame",
    *,
    timestamp_col: str,
    item_id_col: str | None,
    max_ratio: float,
) -> None:
    """Phase 7.1c — pre-fit validation of the `maxAllowedDuplicatesRatio`
    wizard knob.

    Counts rows whose (timestamp, item_id) pair occurs more than once.
    The ratio is `duplicate_rows / total_rows`; we abort the run when
    it exceeds the user's tolerance because duplicated keys usually
    mean the wrong `item_id` column was picked (the most common cause
    per the wizard's tooltip).

    No-op when `max_ratio >= 1.0` — the user explicitly opted out.
    No-op when the dataset has 0 rows (validate_schema already failed).
    """
    if max_ratio >= 1.0 or len(df) == 0:
        return
    keys = [timestamp_col] + ([item_id_col] if item_id_col else [])
    duplicate_mask = df.duplicated(subset=keys, keep=False)
    duplicate_count = int(duplicate_mask.sum())
    ratio = duplicate_count / len(df)
    if ratio > max_ratio:
        raise ValueError(
            f"duplicates_ratio={ratio:.4f} exceeds max_allowed_duplicates_ratio="
            f"{max_ratio:.4f} (duplicates={duplicate_count}, total={len(df)}). "
            f"Likely the item_id column is wrong; check the wizard's Inputs tab.",
        )


def _resample_dataframe(
    df: "pd.DataFrame",
    *,
    timestamp_col: str,
    item_id_col: str | None,
    resample_config: Any,
) -> "pd.DataFrame":
    """Resample multi-series long-format dataframe to a fixed frequency.

    AutoGluon TimeSeries does NOT accept `numeric_agg` / `categorical_agg`
    as fit() kwargs — these are user-facing preprocessing knobs we
    apply here before building the TimeSeriesDataFrame.

    For each series (group by item_id), set timestamp as index and
    resample to the user-configured frequency. Numeric columns use
    `numeric_agg` (mean/sum/median/...), categorical columns use
    `categorical_agg` (first/last/mode).
    """
    import pandas as pd

    freq_value = resample_config.frequency_value
    freq_unit = resample_config.frequency_unit
    if freq_value is None or freq_unit is None:
        return df
    freq = f"{freq_value}{freq_unit}"

    numeric_agg = resample_config.numeric_agg or "mean"
    categorical_agg = resample_config.categorical_agg or "first"

    def _categorical_func(series: "pd.Series") -> Any:
        if categorical_agg == "first":
            return series.iloc[0] if len(series) else None
        if categorical_agg == "last":
            return series.iloc[-1] if len(series) else None
        if categorical_agg == "mode":
            mode = series.mode()
            return mode.iloc[0] if len(mode) else None
        return series.iloc[0] if len(series) else None

    df = df.copy()
    df[timestamp_col] = pd.to_datetime(df[timestamp_col], errors="coerce", utc=True)
    df = df.dropna(subset=[timestamp_col])

    group_keys = [item_id_col] if item_id_col else []

    def _resample_group(g: "pd.DataFrame") -> "pd.DataFrame":
        g = g.set_index(timestamp_col).sort_index()
        agg_map: dict[str, Any] = {}
        for col in g.columns:
            if col == item_id_col:
                continue
            if pd.api.types.is_numeric_dtype(g[col]):
                agg_map[col] = numeric_agg
            else:
                agg_map[col] = _categorical_func
        resampled = g.resample(freq).agg(agg_map)
        resampled = resampled.reset_index()
        if item_id_col and item_id_col in g.columns:
            resampled[item_id_col] = g[item_id_col].iloc[0] if len(g) else None
        return resampled

    if group_keys:
        out = df.groupby(group_keys, group_keys=False).apply(_resample_group)
        return out.reset_index(drop=True)
    return _resample_group(df).reset_index(drop=True)


def _fill_missing_values(
    df: "pd.DataFrame",
    *,
    target_col: str,
    strategy: str,
) -> "pd.DataFrame":
    """Fill missing values in the target column per the user's strategy.

    AutoGluon TimeSeries does NOT accept `missing_value_fill_strategy`
    as a fit() kwarg — we apply it here.

    Supported strategies: forward_fill, backward_fill, mean, median,
    zero, constant. Unknown strategy → no-op.
    """
    if target_col not in df.columns:
        return df

    df = df.copy()
    col = df[target_col]
    if strategy == "forward_fill":
        df[target_col] = col.ffill()
    elif strategy == "backward_fill":
        df[target_col] = col.bfill()
    elif strategy == "mean":
        df[target_col] = col.fillna(col.mean())
    elif strategy == "median":
        df[target_col] = col.fillna(col.median())
    elif strategy == "zero" or strategy == "constant":
        df[target_col] = col.fillna(0)
    return df


def _build_timeseries_df(
    df: "pd.DataFrame",
    *,
    target_col: str,
    timestamp_col: str,
    item_id_col: str | None,
) -> "TimeSeriesDataFrame":
    """Convert a wide pandas DataFrame into AutoGluon's
    :class:`TimeSeriesDataFrame` shape.

    When `item_id_col` is None the dataset has a single series — we
    synthesise an `item_id='series_0'` column so AutoGluon's API
    expectations are met without forcing the wizard to declare an
    item id for single-series cases.
    """
    from autogluon.timeseries import TimeSeriesDataFrame

    work_df = df.copy()
    effective_item_id = item_id_col
    if effective_item_id is None:
        work_df["item_id"] = "series_0"
        effective_item_id = "item_id"

    return TimeSeriesDataFrame.from_data_frame(
        work_df,
        id_column=effective_item_id,
        timestamp_column=timestamp_col,
    )


def _split_holdout_ts(
    ts_df: "TimeSeriesDataFrame",
    *,
    prediction_length: int,
) -> "tuple[TimeSeriesDataFrame, TimeSeriesDataFrame]":
    """Hold-out split for forecast: reserve the last `prediction_length`
    timesteps per series as the test set, the rest as train.

    AutoGluon's :meth:`split_before` is the canonical helper; using it
    here keeps the semantics consistent with what AG itself uses
    internally for backtesting.
    """
    # AG's split_before returns (train, test) where test is the
    # withheld future window.
    train_ts, test_ts = ts_df.split_before(
        ts_df.num_timesteps_per_item().min() - prediction_length
        if hasattr(ts_df, "num_timesteps_per_item")
        else len(ts_df) - prediction_length,
    )
    return train_ts, test_ts


# ───────────────────────────────────────────────────────────────────────
# Trainer
# ───────────────────────────────────────────────────────────────────────


class TimeSeriesTrainer(BaseTrainer):
    """AutoGluon TimeSeries wrapper for the forecast purpose."""

    capabilities = _TIMESERIES_CAPABILITIES

    _RUNTIME_CONFIG_FILENAME = "runtime_config.json"

    def __init__(self) -> None:
        self._predictor: "TimeSeriesPredictor | None" = None
        self._predictor_dir: Path | None = None
        self._engine_version: str = ""
        self._prediction_length: int = 0
        self._target_col: str | None = None
        self._timestamp_col: str | None = None
        self._item_id_col: str | None = None

    @property
    def engine(self) -> str:
        return "autogluon-timeseries"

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
        if request.forecast_column_mapping is None or request.forecast_training_config is None:
            raise ValueError(
                "TimeSeriesTrainer requires forecast_column_mapping + forecast_training_config",
            )

        # ── 1. Engine import (lazy) ────────────────────────────────────
        from autogluon.timeseries import TimeSeriesPredictor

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

        col_mapping = request.forecast_column_mapping
        fc_config: ForecastTrainingConfig = request.forecast_training_config

        # ── 3. Column kwargs validation + extraction ──────────────────
        column_kwargs = forecast_columns_to_kwargs(
            col_mapping,
            all_columns=all_columns,
        )

        self._target_col = column_kwargs["target"]
        self._timestamp_col = column_kwargs["timestamp_column"]
        self._item_id_col = column_kwargs.get("id_column")
        self._prediction_length = fc_config.forecast_horizon

        # Apply user-configured column include/exclude filter
        dropped_columns = column_kwargs.get("dropped_columns", [])
        if dropped_columns:
            present = [c for c in dropped_columns if c in df.columns]
            df = df.drop(columns=present)
            all_columns = list(df.columns)

        # ── 4. Phase 7.1c — duplicates pre-fit validation ────────────
        _check_duplicates_ratio(
            df,
            timestamp_col=self._timestamp_col,
            item_id_col=self._item_id_col,
            max_ratio=fc_config.max_allowed_duplicates_ratio,
        )

        # ── 4b. Resample preprocessing (NOT an AutoGluon kwarg) ───────
        if fc_config.resample_enabled:
            df = _resample_dataframe(
                df,
                timestamp_col=self._timestamp_col,
                item_id_col=self._item_id_col,
                resample_config=fc_config.resample_config,
            )

        # ── 4c. Missing-value fill strategy (NOT an AutoGluon kwarg) ──
        if fc_config.missing_value_fill_strategy is not None:
            df = _fill_missing_values(
                df,
                target_col=self._target_col,
                strategy=fc_config.missing_value_fill_strategy,
            )

        # ── 5. Build TimeSeriesDataFrame + train/test split ──────────
        ts_df = _build_timeseries_df(
            df,
            target_col=self._target_col,
            timestamp_col=self._timestamp_col,
            item_id_col=self._item_id_col,
        )

        try:
            train_ts, test_ts = _split_holdout_ts(
                ts_df, prediction_length=self._prediction_length,
            )
        except Exception:  # noqa: BLE001 — fallback when series too short to split
            logger.warning(
                "TimeSeriesDataFrame too short to carve a hold-out window; "
                "training on full series without test split",
            )
            train_ts, test_ts = ts_df, None

        n_train = len(train_ts) if hasattr(train_ts, "__len__") else 0
        n_test = len(test_ts) if test_ts is not None and hasattr(test_ts, "__len__") else 0

        if progress is not None:
            await progress({"phase": "split", "n_train": n_train, "n_test": n_test})

        # ── 6. Build fit kwargs from the wizard config ──────────────
        fit_kwargs = forecast_config_to_fit_kwargs(
            fc_config,
            cpu_only=not request.resource_config.enable_gpu,
        )

        # ── 7. Predictor + fit ───────────────────────────────────────
        predictor_dir = work_dir / "ag_ts_predictor"
        predictor_dir.mkdir(parents=True, exist_ok=True)
        self._predictor_dir = predictor_dir

        if progress is not None:
            await progress({"phase": "fit", "engine": self.engine})

        # TimeSeriesPredictor constructor — pop the constructor-bound
        # kwargs from the fit kwargs dict. AutoGluon's `freq` and
        # `quantile_levels` are CONSTRUCTOR kwargs, not fit() kwargs.
        eval_metric = fit_kwargs.pop("eval_metric", "MASE")
        prediction_length = fit_kwargs.pop("prediction_length", self._prediction_length)
        quantile_levels = fit_kwargs.pop("quantile_levels", None)
        freq = fit_kwargs.pop("freq", None)

        # Discard preprocessing-only keys that we already applied to the
        # DataFrame above. AutoGluon does NOT accept these as fit() kwargs.
        for preproc_key in ("numeric_agg", "categorical_agg", "missing_value_fill_strategy"):
            fit_kwargs.pop(preproc_key, None)

        # `ensemble_hyperparameters` is offered in the wizard but is NOT
        # a TimeSeriesPredictor.fit() kwarg in AutoGluon 1.x. If user
        # provided values, merge them into `hyperparameters` under the
        # special `__ensemble__` key (AG ensemble convention) so they
        # at least reach the model selection layer; otherwise drop them
        # to prevent the unexpected-kwarg TypeError at fit() time.
        ensemble_hp = fit_kwargs.pop("ensemble_hyperparameters", None)
        if ensemble_hp:
            hp = fit_kwargs.get("hyperparameters") or {}
            if isinstance(hp, dict):
                hp = dict(hp)
                hp["__ensemble__"] = ensemble_hp
                fit_kwargs["hyperparameters"] = hp

        constructor_kwargs: dict[str, Any] = {
            "target": column_kwargs["target"],
            "prediction_length": prediction_length,
            "path": str(predictor_dir),
            "eval_metric": eval_metric,
            "known_covariates_names": column_kwargs.get("known_covariates_names"),
        }
        if freq is not None:
            constructor_kwargs["freq"] = freq
        if quantile_levels:
            constructor_kwargs["quantile_levels"] = quantile_levels

        predictor = TimeSeriesPredictor(**constructor_kwargs)
        predictor.fit(train_data=train_ts, **fit_kwargs)
        self._predictor = predictor

        # ── 8. Evaluate + leaderboard ────────────────────────────────
        if progress is not None:
            await progress({"phase": "eval"})

        if test_ts is not None:
            leaderboard_df = predictor.leaderboard(test_ts, silent=True)
        else:
            leaderboard_df = predictor.leaderboard(silent=True)

        leaderboard = self._leaderboard_to_entries(leaderboard_df)

        val_metrics = self._extract_metrics_from_leaderboard(leaderboard_df, scope="val")
        test_metrics = self._extract_metrics_from_leaderboard(leaderboard_df, scope="test")

        # ── 9. Persist runtime config + tarball ──────────────────────
        _write_runtime_config(
            predictor_dir,
            target_col=self._target_col,
            timestamp_col=self._timestamp_col,
            item_id_col=self._item_id_col,
            prediction_length=self._prediction_length,
        )

        if progress is not None:
            await progress({"phase": "persist"})

        model_bytes = self._tarball_dir(predictor_dir)
        best_model = leaderboard[0].model if leaderboard else None

        # ── 9b. Persist hold-out predictions (Phase 7.5 forecast) ────
        # Forecast-vs-actual + quantile bands plots read from this
        # artifact. Shape mirrors the tabular predictions_json contract
        # but instead of flat y_true/y_pred it carries one series per
        # item_id so multi-series datasets render correctly:
        #
        #   {
        #     "task": "forecast",
        #     "target_col": "sales",
        #     "quantile_levels": [0.1, 0.5, 0.9] | null,
        #     "series": [{"item_id", "timestamps", "y_true", "y_pred",
        #                 "quantiles": {"0.1": [...], "0.5": [...], ...}}],
        #   }
        #
        # When no hold-out window exists (series too short), we skip the
        # block — the chart shows an empty state without faking data.
        predictions_json: dict[str, Any] | None = None
        if test_ts is not None:
            try:
                predictions_json = self._build_forecast_predictions_json(
                    predictor=predictor,
                    train_ts=train_ts,
                    test_ts=test_ts,
                    target_col=self._target_col,
                    timestamp_col=self._timestamp_col,
                    item_id_col=self._item_id_col,
                    quantile_levels=quantile_levels,
                )
            except Exception:  # noqa: BLE001 — predictions are best-effort
                logger.warning(
                    "forecast predictions persistence failed",
                    exc_info=True,
                )
                predictions_json = None

        n_features = len(all_columns) - 1  # all except target
        return TrainResult(
            model_bytes=model_bytes,
            leaderboard=leaderboard,
            val_metrics=val_metrics,
            test_metrics=test_metrics,
            feature_importance=None,  # not surfaced for TS
            shap_json=None,
            predictions_json=predictions_json,
            n_train=n_train,
            n_val=0,
            n_test=n_test,
            n_features=n_features,
            best_model=best_model,
            engine=self.engine,
            engine_version=self._engine_version,
        )

    # ── predictions JSON (forecast_vs_actual + quantile_bands plots) ──

    @staticmethod
    def _build_forecast_predictions_json(
        *,
        predictor: "TimeSeriesPredictor",
        train_ts: Any,
        test_ts: Any,
        target_col: str,
        timestamp_col: str,
        item_id_col: str | None,
        quantile_levels: list[float] | None,
    ) -> dict[str, Any]:
        """Run ``predict()`` on the training context and zip with the
        hold-out actuals into a per-item-id series list. Carries quantile
        columns when ``quantile_levels`` was set so the QuantileBandsChart
        can shade prediction intervals.

        AutoGluon TimeSeries returns a multi-index DataFrame indexed by
        ``(item_id, timestamp)`` with one ``'mean'`` column and one
        column per quantile level (e.g. ``'0.1'``). We project these
        back to one record per item_id with parallel arrays — easier
        for the JS plotting code to index than the multi-index shape.
        """
        # Predict against the training context (predictor expects the
        # historical observation window, not the future).
        preds_df = predictor.predict(train_ts)

        # AG TimeSeries indexes by (item_id, timestamp). Reset for
        # straightforward dict access; identify mean + quantile cols.
        preds_flat = preds_df.reset_index()
        actuals_flat = (
            test_ts.reset_index()
            if hasattr(test_ts, "reset_index") else None
        )
        if actuals_flat is None:
            # Pathological — caller already gated on test_ts being non-None.
            return {
                "task": "forecast",
                "target_col": target_col,
                "quantile_levels": quantile_levels,
                "series": [],
            }

        # Identify columns. AutoGluon returns a 'mean' column plus
        # per-quantile-level string columns (e.g. '0.1', '0.5'). Anything
        # left is metadata (item_id, timestamp).
        non_data_cols = {"item_id", timestamp_col, "timestamp"}
        forecast_value_cols = [
            c for c in preds_flat.columns if c not in non_data_cols
        ]
        # 'mean' is the point forecast when available; otherwise fall
        # back to the median quantile (0.5).
        if "mean" in forecast_value_cols:
            point_col = "mean"
        elif "0.5" in forecast_value_cols:
            point_col = "0.5"
        else:
            # Defensive — pick the first column.
            point_col = forecast_value_cols[0] if forecast_value_cols else None

        # Quantile columns are everything that parses as float.
        quantile_cols: list[str] = []
        for c in forecast_value_cols:
            try:
                float(c)
                quantile_cols.append(c)
            except (TypeError, ValueError):
                continue

        # Group by item_id; in single-series forecasts AutoGluon still
        # uses a synthetic item_id, so this path is uniform.
        item_id_field = "item_id" if "item_id" in preds_flat.columns else None
        ts_field = (
            timestamp_col if timestamp_col in preds_flat.columns
            else "timestamp"
        )

        # Build a lookup from item_id → actuals timestamp → y_true so we
        # can zip without depending on row order alignment.
        actuals_target_col = target_col if target_col in actuals_flat.columns else None

        def _key_of(row: Any) -> str:
            if item_id_field and item_id_field in row:
                return str(row[item_id_field])
            return "_"

        actuals_lookup: dict[str, dict[str, float]] = {}
        if actuals_target_col is not None:
            ts_field_actuals = (
                timestamp_col if timestamp_col in actuals_flat.columns
                else "timestamp"
            )
            for _, row in actuals_flat.iterrows():
                key = _key_of(row)
                ts_val = row.get(ts_field_actuals)
                actuals_lookup.setdefault(key, {})[str(ts_val)] = _safe_float(
                    row.get(actuals_target_col),
                )

        # Now build series list grouped by item_id.
        if item_id_field is None:
            grouped = [("_", preds_flat)]
        else:
            grouped = list(preds_flat.groupby(item_id_field))

        series: list[dict[str, Any]] = []
        for raw_key, group_df in grouped:
            item_id_str = str(raw_key)
            timestamps = [str(ts) for ts in group_df[ts_field].tolist()] if ts_field in group_df.columns else []
            y_pred = (
                [_safe_float(v) for v in group_df[point_col].tolist()]
                if point_col is not None and point_col in group_df.columns
                else []
            )
            actuals_for_item = actuals_lookup.get(item_id_str, {})
            y_true = [actuals_for_item.get(ts) for ts in timestamps]
            quantiles: dict[str, list[float | None]] = {}
            for qc in quantile_cols:
                if qc in group_df.columns:
                    quantiles[qc] = [
                        _safe_float(v) for v in group_df[qc].tolist()
                    ]
            series.append({
                "item_id": item_id_str,
                "timestamps": timestamps,
                "y_true": y_true,
                "y_pred": y_pred,
                "quantiles": quantiles,
            })

        return {
            "task": "forecast",
            "target_col": target_col,
            "timestamp_col": timestamp_col,
            "item_id_col": item_id_col,
            "quantile_levels": quantile_levels,
            "series": series,
        }

    # ── predict ───────────────────────────────────────────────────────

    def predict(
        self,
        instances: list[dict[str, Any]],
        *,
        with_probabilities: bool = False,
    ) -> PredictResult:
        """Run a forecast over `instances` cast as historical context.

        For a multi-series forecast each row in `instances` is one
        observation point; the user is expected to supply at least
        `prediction_length` timesteps per series. AutoGluon predicts
        the next `prediction_length` steps per item_id.
        """
        if self._predictor is None:
            raise RuntimeError("predict() called before fit() / deserialize()")
        if self._target_col is None or self._timestamp_col is None:
            raise RuntimeError("trainer missing target/timestamp columns; was deserialize() run?")

        import pandas as pd

        df = pd.DataFrame(instances)
        ts_df = _build_timeseries_df(
            df,
            target_col=self._target_col,
            timestamp_col=self._timestamp_col,
            item_id_col=self._item_id_col,
        )
        preds_df = self._predictor.predict(ts_df)
        # AG TimeSeries returns a multi-index DataFrame (item_id,
        # timestamp); flatten to records so the JSON wire stays simple.
        preds_records = preds_df.reset_index().to_dict(orient="records")

        return PredictResult(
            task="forecast",
            predictions=preds_records,
        )

    # ── serialize / deserialize ───────────────────────────────────────

    def serialize(self) -> bytes:
        if self._predictor_dir is None:
            raise RuntimeError("serialize() called before fit()")
        return self._tarball_dir(self._predictor_dir)

    @classmethod
    def deserialize(cls, blob: bytes) -> "TimeSeriesTrainer":
        from autogluon.timeseries import TimeSeriesPredictor

        inst = cls()
        tmp = Path(tempfile.mkdtemp(prefix="ag_ts_predictor_"))
        with tarfile.open(fileobj=BytesIO(blob), mode="r:gz") as tar:
            tar.extractall(tmp, filter="data")  # type: ignore[arg-type]
        inner = next((p for p in tmp.iterdir() if p.is_dir()), None)
        if inner is None:
            raise ValueError("deserialized tarball did not contain a predictor directory")
        inst._predictor_dir = inner
        inst._predictor = TimeSeriesPredictor.load(str(inner))
        try:
            import autogluon  # type: ignore[import-not-found]
            inst._engine_version = getattr(autogluon, "__version__", "")
        except ImportError:
            inst._engine_version = ""
        rc = _read_runtime_config(inner)
        if rc is not None:
            inst._target_col = rc.get("target_col")
            inst._timestamp_col = rc.get("timestamp_col")
            inst._item_id_col = rc.get("item_id_col")
            inst._prediction_length = int(rc.get("prediction_length", 0))
        return inst

    # ── internal helpers ──────────────────────────────────────────────

    @staticmethod
    def _leaderboard_to_entries(df: "pd.DataFrame") -> list[LeaderboardEntry]:
        """AutoGluon TimeSeries leaderboard columns: ``model``, ``score_val``,
        ``score_test``, ``pred_time_val``, ``pred_time_test``, ``fit_time_marginal``."""
        entries: list[LeaderboardEntry] = []
        for _, row in df.iterrows():
            entries.append(
                LeaderboardEntry(
                    model=str(row.get("model", "")),
                    score_val=_safe_float(row.get("score_val")),
                    score_test=_safe_float(row.get("score_test")),
                    pred_time_val=_safe_float(row.get("pred_time_val")),
                    pred_time_test=_safe_float(row.get("pred_time_test")),
                    fit_time=_safe_float(
                        row.get("fit_time_marginal") or row.get("fit_time"),
                    ),
                    stack_level=None,
                    can_infer=True,
                ),
            )
        return entries

    @staticmethod
    def _extract_metrics_from_leaderboard(
        df: "pd.DataFrame", *, scope: str,
    ) -> dict[str, float]:
        if len(df) == 0:
            return {}
        top = df.iloc[0]
        key = f"score_{scope}"
        val = _safe_float(top.get(key))
        return {"score": val} if val is not None else {}

    @staticmethod
    def _tarball_dir(directory: Path) -> bytes:
        buf = BytesIO()
        with tarfile.open(fileobj=buf, mode="w:gz") as tar:
            tar.add(str(directory), arcname=directory.name)
        return buf.getvalue()


# ───────────────────────────────────────────────────────────────────────
# Runtime config sidecar — mirrors the tabular pattern but stores TS
# column mapping (forecast trainer needs them at predict time).
# ───────────────────────────────────────────────────────────────────────


def _write_runtime_config(
    predictor_dir: Path,
    *,
    target_col: str | None,
    timestamp_col: str | None,
    item_id_col: str | None,
    prediction_length: int,
) -> None:
    payload = {
        "target_col": target_col,
        "timestamp_col": timestamp_col,
        "item_id_col": item_id_col,
        "prediction_length": prediction_length,
        "schema_version": 1,
    }
    (predictor_dir / TimeSeriesTrainer._RUNTIME_CONFIG_FILENAME).write_text(
        json.dumps(payload, indent=2), encoding="utf-8",
    )


def _read_runtime_config(predictor_dir: Path) -> dict[str, Any] | None:
    target = predictor_dir / TimeSeriesTrainer._RUNTIME_CONFIG_FILENAME
    if not target.exists():
        return None
    try:
        return json.loads(target.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        logger.warning(
            "TS runtime_config.json present but unreadable; falling back to defaults",
            extra={"path": str(target)},
        )
        return None


def _safe_float(value: Any) -> float | None:
    if value is None:
        return None
    try:
        f = float(value)
    except (TypeError, ValueError):
        return None
    if f != f:  # NaN
        return None
    return f


__all__ = ["TimeSeriesTrainer"]
