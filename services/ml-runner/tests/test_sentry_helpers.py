"""Tests for app.training.sentry_helpers.

Without a real DSN sentry_sdk's calls are no-ops by design. We don't
init Sentry in tests; the contract here is "don't crash, route to the
right entry point". For the route check we monkey-patch sentry_sdk
to capture call arguments.
"""

from __future__ import annotations

from uuid import uuid4

import pytest

import app.training.sentry_helpers as helpers
from app.training.errors import (
    ClaimRunError,
    FeasibilityError,
    FitError,
    PersistError,
    TrainingError,
)


# ──────────────────────────────────────────────────────────────────
# No-op safety (no Sentry initialized in the test process)
# ──────────────────────────────────────────────────────────────────


def test_set_run_context_does_not_raise_without_sentry() -> None:
    helpers.set_run_context(
        run_id=uuid4(),
        algorithm="xgboost_classifier",
        task="binary_classification",
        hpo_enabled=False,
    )


def test_breadcrumb_does_not_raise_without_sentry() -> None:
    helpers.breadcrumb("fit", "subprocess started", subprocess=True)
    helpers.breadcrumb("split", n_train=600, n_val=200, n_test=200)
    helpers.breadcrumb("claim")


def test_capture_training_error_does_not_raise_without_sentry() -> None:
    helpers.capture_training_error(FitError("xgb crashed"))
    helpers.capture_training_error(FeasibilityError("too small"))
    helpers.capture_training_error(PersistError("pg race"))


# ──────────────────────────────────────────────────────────────────
# Selective capture: only configured codes hit Sentry
# ──────────────────────────────────────────────────────────────────


@pytest.fixture
def sentry_spy(monkeypatch):
    """Spy on the sentry_sdk calls we make."""
    captured: list[Exception] = []
    tags: dict[str, str] = {}
    breadcrumbs: list[dict] = []

    def fake_capture_exception(exc):
        captured.append(exc)

    def fake_set_tag(key, value):
        tags[key] = value

    def fake_add_breadcrumb(*, category, message, level, data):
        breadcrumbs.append({
            "category": category,
            "message": message,
            "level": level,
            "data": data,
        })

    monkeypatch.setattr(helpers.sentry_sdk, "capture_exception", fake_capture_exception)
    monkeypatch.setattr(helpers.sentry_sdk, "set_tag", fake_set_tag)
    monkeypatch.setattr(helpers.sentry_sdk, "add_breadcrumb", fake_add_breadcrumb)

    return {"captured": captured, "tags": tags, "breadcrumbs": breadcrumbs}


def test_capture_only_for_configured_codes(sentry_spy) -> None:
    helpers.capture_training_error(FitError("X"))           # FIT_FAILED — captured
    helpers.capture_training_error(FeasibilityError("Y"))   # FEASIBILITY_FAILED — captured
    helpers.capture_training_error(PersistError("Z"))       # RUN_PERSIST_FAILED — captured

    helpers.capture_training_error(ClaimRunError("not pending"))  # NOT captured
    helpers.capture_training_error(TrainingError("HPO_FAILED", "x"))  # NOT captured

    captured_codes = [
        getattr(e, "code", None) for e in sentry_spy["captured"]
    ]
    assert sorted(captured_codes) == sorted([
        "FIT_FAILED",
        "FEASIBILITY_FAILED",
        "RUN_PERSIST_FAILED",
    ])


def test_capture_unknown_code_is_captured(sentry_spy) -> None:
    helpers.capture_training_error(TrainingError("UNKNOWN", "kaboom"))
    assert len(sentry_spy["captured"]) == 1


def test_capture_sets_error_code_tag(sentry_spy) -> None:
    helpers.capture_training_error(FitError("xgb crashed"))
    assert sentry_spy["tags"]["ml.error_code"] == "FIT_FAILED"


def test_set_run_context_routes_all_tags(sentry_spy) -> None:
    helpers.set_run_context(
        run_id="run-abc",
        algorithm="lightgbm_classifier",
        task="binary_classification",
        hpo_enabled=True,
    )
    assert sentry_spy["tags"]["ml.run_id"] == "run-abc"
    assert sentry_spy["tags"]["ml.algorithm"] == "lightgbm_classifier"
    assert sentry_spy["tags"]["ml.task"] == "binary_classification"
    assert sentry_spy["tags"]["ml.hpo_enabled"] == "true"


def test_set_run_context_hpo_disabled_serializes_false(sentry_spy) -> None:
    helpers.set_run_context(
        run_id=uuid4(),
        algorithm="xgboost_classifier",
        task="regression",
        hpo_enabled=False,
    )
    assert sentry_spy["tags"]["ml.hpo_enabled"] == "false"


def test_breadcrumb_data_includes_phase(sentry_spy) -> None:
    helpers.breadcrumb("fit", "subprocess starting", subprocess=True)

    assert len(sentry_spy["breadcrumbs"]) == 1
    crumb = sentry_spy["breadcrumbs"][0]
    assert crumb["category"] == "ml.train"
    assert "fit" in crumb["message"]
    assert crumb["level"] == "info"
    assert crumb["data"]["phase"] == "fit"
    assert crumb["data"]["subprocess"] is True


def test_breadcrumb_without_message(sentry_spy) -> None:
    helpers.breadcrumb("claim")
    crumb = sentry_spy["breadcrumbs"][0]
    assert crumb["message"] == "claim"
