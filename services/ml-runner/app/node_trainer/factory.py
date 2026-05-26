"""Trainer factory — purpose → engine routing.

The single entry point the orchestrator uses to obtain a trainer.
Engine selection is centralised here so adding / swapping an engine
is one diff with no caller changes.

Lazy import of engine modules
-----------------------------
Each engine module (``tabular``, ``timeseries``) imports its heavy
runtime dependency (autogluon) at module-import time. We delay that
import to the first call to :func:`get_trainer` for that purpose so
the package as a whole stays importable in environments that don't
have AutoGluon installed (tests, the worker bridge, ad-hoc REPLs).

This is the same trick the LLM adapters use for the optional
``openai`` / ``google-generativeai`` deps.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from app.contracts.train_v2 import Purpose

if TYPE_CHECKING:  # pragma: no cover
    from .base import BaseTrainer


class TrainerNotAvailableError(RuntimeError):
    """Raised when an engine cannot be loaded (missing dep, version
    mismatch, etc.). The pipeline translates this to error_code
    ``ENGINE_UNAVAILABLE`` on the run row."""


def get_trainer(purpose: Purpose) -> "BaseTrainer":
    """Return a fresh :class:`BaseTrainer` instance for ``purpose``.

    For tabular purposes (regression, classification) the AutoGluon
    Tabular wrapper is constructed. For forecast (Phase 7.1) the
    AutoGluon TimeSeries wrapper is constructed.

    A new instance is returned per call (trainers are stateful after
    fit). The factory does not memoise.
    """
    if purpose in ("regression", "classification"):
        try:
            from .tabular import TabularTrainer
        except ImportError as err:
            raise TrainerNotAvailableError(
                "autogluon.tabular is not installed; "
                "run `pip install autogluon.tabular` in the ml-runner venv "
                "or rebuild the Docker image with the updated requirements.txt",
            ) from err
        return TabularTrainer()

    if purpose == "forecast":
        # Phase 7.1 — TimeSeriesTrainer is now wired. Same lazy-import
        # pattern as the tabular branch so environments without
        # autogluon.timeseries surface a clean ENGINE_UNAVAILABLE
        # instead of crashing the runner at module-load time.
        try:
            from .timeseries import TimeSeriesTrainer
        except ImportError as err:
            raise TrainerNotAvailableError(
                "autogluon.timeseries is not installed; "
                "run `pip install autogluon.timeseries` in the ml-runner venv "
                "or rebuild the Docker image with the updated requirements.txt",
            ) from err
        return TimeSeriesTrainer()

    raise ValueError(f"unknown purpose: {purpose!r}")


__all__ = ["TrainerNotAvailableError", "get_trainer"]
