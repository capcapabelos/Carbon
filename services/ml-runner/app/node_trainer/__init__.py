"""Node Trainer — engine-agnostic training abstraction.

This package defines what it means to "train a model in Node",
independently of which underlying engine performs the fit. Engines
are pluggable; the orchestrator (``app.training.pipeline``) only ever
holds a :class:`BaseTrainer` and calls its abstract methods.

Layout
------

- :mod:`base`     — :class:`BaseTrainer` ABC + result dataclasses
                    (TrainResult, PredictResult, LeaderboardEntry, …).
- :mod:`mapping`  — Pure functions: wizard config ↔ engine kwargs.
                    No engine imports here — fully testable in isolation.
- :mod:`tabular`  — :class:`TabularTrainer` wrapping AutoGluon Tabular
                    (regression + classification). Imports autogluon
                    lazily so the package is importable in environments
                    without the runtime dependency.

Adding an engine
----------------
1. Subclass :class:`BaseTrainer` in a new module under this package.
2. Implement the five abstract methods; declare ``supported_purposes``.
3. Register it in :func:`get_trainer`.

Note on AutoGluon
-----------------
AutoGluon is the engine for Phase 1 (tabular) and Phase 6 (timeseries).
We avoid leaking AutoGluon types into :mod:`base` so an engine swap
(FLAML, H2O.ai, a homegrown trainer) only touches one ``tabular.py``-
style module — never the orchestrator, never the contract.
"""

from __future__ import annotations

from .base import (
    BaseTrainer,
    LeaderboardEntry,
    PredictResult,
    PurposeNotSupportedError,
    TrainerCapabilities,
    TrainResult,
)
from .factory import get_trainer

__all__ = [
    "BaseTrainer",
    "LeaderboardEntry",
    "PredictResult",
    "PurposeNotSupportedError",
    "TrainerCapabilities",
    "TrainResult",
    "get_trainer",
]
