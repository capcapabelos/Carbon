"""Thin Sentry wrappers for the /train pipeline.

sentry_sdk is initialized in :mod:`app.main` only when ``SENTRY_DSN``
is set. Every helper here is a no-op when Sentry isn't initialized —
``set_tag`` / ``add_breadcrumb`` / ``capture_exception`` are designed
that way by sentry_sdk itself, so we don't gate the calls behind a
boolean flag.

Captures are selective: routine adapter errors (claim race, download
404, schema mismatch from a typo) are not interesting in Sentry; the
SSE error event + ``ml_training_runs.error_code`` already cover those.
We only capture the codes where a Sentry alert should fire: feasibility
violations (likely real ops issue), fit crashes (algorithm bugs or
OOM), and run-persistence failures (DB consistency).
"""

from __future__ import annotations

import logging
from typing import Any
from uuid import UUID

import sentry_sdk

from .errors import TrainingError

logger = logging.getLogger(__name__)


# Error codes whose exception we forward to Sentry as a captured event.
# Other codes (RUN_NOT_PENDING, SNAPSHOT_DOWNLOAD_FAILED, DATA_LOAD_FAILED,
# EVAL_FAILED, ARTIFACT_UPLOAD_FAILED, HPO_FAILED) stay out of Sentry —
# they're either transient or user-config issues.
SENTRY_CAPTURE_CODES = frozenset({
    "FEASIBILITY_FAILED",
    "FIT_FAILED",
    "RUN_PERSIST_FAILED",
    "UNKNOWN",
})


# ──────────────────────────────────────────────────────────────────
# Public API
# ──────────────────────────────────────────────────────────────────


def set_run_context(
    *,
    run_id: UUID | str,
    algorithm: str,
    task: str,
    hpo_enabled: bool,
) -> None:
    """Tag the current Sentry scope with the run's identity. Anything
    captured downstream (breadcrumbs, exceptions) carries these tags."""
    try:
        sentry_sdk.set_tag("ml.run_id", str(run_id))
        sentry_sdk.set_tag("ml.algorithm", algorithm)
        sentry_sdk.set_tag("ml.task", task)
        sentry_sdk.set_tag("ml.hpo_enabled", "true" if hpo_enabled else "false")
    except Exception as err:  # noqa: BLE001 — Sentry must never break a run
        logger.warning("set_run_context failed", extra={"err": str(err)})


def breadcrumb(phase: str, message: str = "", /, **data: Any) -> None:
    """Append a breadcrumb to the current scope. Cheap; called per phase."""
    try:
        sentry_sdk.add_breadcrumb(
            category="ml.train",
            message=f"{phase}: {message}" if message else phase,
            level="info",
            data={"phase": phase, **data},
        )
    except Exception as err:  # noqa: BLE001
        logger.warning("sentry breadcrumb failed", extra={"err": str(err)})


def capture_training_error(err: TrainingError) -> None:
    """Capture only when the error code is in ``SENTRY_CAPTURE_CODES``.

    Tags the scope with the code so Sentry's grouping + alerts can
    fan out by error class.
    """
    if err.code not in SENTRY_CAPTURE_CODES:
        return
    try:
        sentry_sdk.set_tag("ml.error_code", err.code)
        sentry_sdk.capture_exception(err)
    except Exception as inner:  # noqa: BLE001
        logger.warning("sentry capture failed", extra={"err": str(inner)})


__all__ = [
    "SENTRY_CAPTURE_CODES",
    "set_run_context",
    "breadcrumb",
    "capture_training_error",
]
