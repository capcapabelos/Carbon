"""Versioned contract surface for the ml-runner.

Each ``train_vN`` module defines the request/response shape for one
generation of the Node Trainer protocol. The legacy ``app.schemas``
module (``TrainRequest`` v1, 12 sklearn-family algorithms) is frozen
and remains the contract for ``config_version=1`` runs. New runs are
``config_version=2`` and flow through ``train_v2``.
"""

from __future__ import annotations
