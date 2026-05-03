"""Algorithm-agnostic Optuna-driven hyperparameter sampling.

Dispatch model:
  - Each adapter exposes ``SEARCH_SPACE: optuna.Trial -> TrainHyperparameters``.
  - HPO calls ``algo.fit(...)`` + ``algo.evaluate(...)`` and pulls the
    primary metric for the task from the returned dict.
  - The Optuna study maximizes that metric.

Algorithms without a ``SEARCH_SPACE`` (e.g. ``sklearn_linear_regression``
which has no hyperparams to tune) raise :class:`HpoError` upfront.

Optuna's ``study.optimize`` is sync; we run it on a worker thread so
the event loop stays responsive. Per-trial progress is bridged back
to the loop via :func:`asyncio.run_coroutine_threadsafe`.
"""

from __future__ import annotations

import asyncio
import logging
import math
from dataclasses import dataclass
from typing import Any, Awaitable, Callable

import optuna
import pandas as pd

from ..schemas import SupportedTask, TrainHyperparameters
from .algorithms import get_algorithm
from .errors import HpoError

logger = logging.getLogger(__name__)

# Suppress Optuna's per-trial INFO logging — we surface progress via
# our own SSE callback. WARNING+ still flow to stderr.
optuna.logging.set_verbosity(optuna.logging.WARNING)


HpoProgressCallback = Callable[[int, int], Awaitable[None]]
"""``async (trial_number, total_trials) -> None``."""


# ──────────────────────────────────────────────────────────────────
# Per-task primary HPO metric
# ──────────────────────────────────────────────────────────────────


# Maps each task to a list of metric keys, tried in order. The first
# non-NaN scalar found in the algorithm's ``evaluate`` output is used as
# the trial's score. All directions assume "higher is better"; for
# losses (mse, log_loss) we'd negate at the call site.
_PRIMARY_METRIC_BY_TASK: dict[SupportedTask, tuple[str, ...]] = {
    "binary_classification": ("roc_auc", "f1", "accuracy"),
    "multiclass_classification": ("f1_macro", "accuracy"),
    "regression": ("r2",),
    "clustering": ("silhouette",),
    "anomaly_detection": ("roc_auc",),  # requires labels in the val split
}


@dataclass(frozen=True)
class HpoResult:
    best_hyperparameters: TrainHyperparameters
    best_params: dict[str, float | int | str | bool]
    best_score: float
    n_trials_completed: int


# ──────────────────────────────────────────────────────────────────
# Public API
# ──────────────────────────────────────────────────────────────────


async def sample_hyperparameters(
    algorithm: str,
    X_train: pd.DataFrame,
    y_train: pd.Series | None,
    X_val: pd.DataFrame,
    y_val: pd.Series | None,
    *,
    task: SupportedTask,
    n_trials: int,
    timeout_seconds: int | None = None,
    seed: int = 42,
    on_trial_complete: HpoProgressCallback | None = None,
) -> HpoResult:
    """Run TPE search and return the winning hyperparameters."""
    if len(X_train) == 0:
        raise HpoError("X_train is empty")
    if n_trials < 1:
        raise HpoError(f"n_trials must be >= 1, got {n_trials}")

    algo = get_algorithm(algorithm)
    search_space_fn = getattr(algo, "SEARCH_SPACE", None)
    if search_space_fn is None:
        raise HpoError(
            f"algorithm {algorithm!r} has no SEARCH_SPACE — HPO is not supported",
        )

    metric_keys = _PRIMARY_METRIC_BY_TASK.get(task)
    if metric_keys is None:
        raise HpoError(f"unsupported task for HPO: {task!r}")

    loop = asyncio.get_event_loop()

    def _trial_callback(study: optuna.Study, trial: optuna.trial.FrozenTrial) -> None:
        if on_trial_complete is None:
            return
        future = asyncio.run_coroutine_threadsafe(
            on_trial_complete(trial.number + 1, n_trials),
            loop,
        )
        try:
            future.result(timeout=5.0)
        except Exception as err:  # noqa: BLE001
            logger.warning(
                "hpo progress callback raised",
                extra={"trial": trial.number, "err": str(err)},
            )

    def _objective(trial: optuna.Trial) -> float:
        hp = search_space_fn(trial)
        model = algo.fit(X_train, y_train, X_val, y_val, hp)
        metrics = algo.evaluate(model, X_val, y_val)
        return _score_from_metrics(metrics, metric_keys, task)

    try:
        study = await asyncio.to_thread(
            _run_study,
            _objective,
            _trial_callback,
            n_trials=n_trials,
            timeout_seconds=timeout_seconds,
            seed=seed,
        )
    except Exception as err:  # noqa: BLE001
        raise HpoError(f"optuna study failed: {err}") from err

    n_completed = sum(1 for t in study.trials if t.state == optuna.trial.TrialState.COMPLETE)
    if n_completed == 0:
        raise HpoError("all hpo trials failed or returned NaN scores")

    best_trial = study.best_trial
    best_params = best_trial.params
    best_score = float(best_trial.value) if best_trial.value is not None else float("nan")
    if math.isnan(best_score):
        raise HpoError("best trial score was NaN")

    best_hp = search_space_fn(_FrozenTrialAdapter(best_params))

    logger.info(
        "hpo done",
        extra={
            "algorithm": algorithm,
            "task": task,
            "n_trials": n_trials,
            "n_completed": n_completed,
            "best_score": best_score,
            "best_params": best_params,
        },
    )

    return HpoResult(
        best_hyperparameters=best_hp,
        best_params=best_params,
        best_score=best_score,
        n_trials_completed=n_completed,
    )


# ──────────────────────────────────────────────────────────────────
# Internals
# ──────────────────────────────────────────────────────────────────


def _run_study(
    objective: Callable[[optuna.Trial], float],
    trial_callback: Callable[[optuna.Study, optuna.trial.FrozenTrial], None],
    *,
    n_trials: int,
    timeout_seconds: int | None,
    seed: int,
) -> optuna.Study:
    sampler = optuna.samplers.TPESampler(seed=seed)
    study = optuna.create_study(direction="maximize", sampler=sampler)
    study.optimize(
        objective,
        n_trials=n_trials,
        timeout=timeout_seconds,
        callbacks=[trial_callback],
        catch=(Exception,),
    )
    return study


def _score_from_metrics(
    metrics: dict[str, float],
    metric_keys: tuple[str, ...],
    task: SupportedTask,
) -> float:
    """Pick the first non-NaN metric from the priority list. Raises a
    clear error if all preferred keys are missing or NaN — this lets
    Optuna mark the trial as PRUNED instead of crashing the study."""
    for key in metric_keys:
        if key in metrics:
            value = float(metrics[key])
            if not math.isnan(value):
                return value
    available = sorted(metrics.keys())
    raise ValueError(
        f"no usable HPO metric for task {task!r} in adapter output; "
        f"tried {list(metric_keys)}, got {available}",
    )


class _FrozenTrialAdapter:
    """Wraps a flat ``best_params`` dict so the SEARCH_SPACE function
    can be re-played to materialize the winning :class:`TrainHyperparameters`.

    Optuna trial objects expose ``suggest_*`` methods that record + return
    a value. After a study finishes we have the values in ``best_params``;
    re-calling the search space with this adapter just looks them up.
    """

    def __init__(self, params: dict[str, Any]) -> None:
        self._params = params

    def suggest_int(self, name: str, *_args: Any, **_kw: Any) -> int:
        return int(self._params[name])

    def suggest_float(self, name: str, *_args: Any, **_kw: Any) -> float:
        return float(self._params[name])

    def suggest_categorical(self, name: str, *_args: Any, **_kw: Any) -> Any:
        return self._params[name]


__all__ = [
    "HpoProgressCallback",
    "HpoResult",
    "sample_hyperparameters",
]
