"""End-to-end tests for POST /train (FastAPI routing layer).

Strategy mirrors test_materialize_endpoint.py:
  - TestClient against the real FastAPI app from app.main.
  - app.state.pg / .jobs / .storage_uploader overridden with fakes.
  - Pipeline patched to a stub that emits canned events instead of
    running the real download/load/fit/upload chain.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

from app.jobs import JobRegistry
from app.main import app
from app.schemas import (
    TrainArtifactKind,
    TrainDoneEvent,
    TrainProgressEvent,
)
from app.training.errors import DownloadError, FitError


def _auth_headers() -> dict[str, str]:
    return {"Authorization": f"Bearer {os.environ['ML_RUNNER_TOKEN']}"}


def _build_request_body(run_id: UUID | None = None) -> dict[str, Any]:
    def _t(name: str) -> dict:
        return {
            "signed_url": f"https://example.com/upload/{name}?token=abc",
            "object_path": f"ml-artifacts/run/{name}",
            "public_url": f"https://example.com/public/run/{name}",
        }

    return {
        "run_id": str(run_id or uuid4()),
        "workspace_id": str(uuid4()),
        "dataset_id": str(uuid4()),
        "snapshot_id": str(uuid4()),
        "snapshot_download_url": "https://example.com/parquet?token=xyz",
        "algorithm": "xgboost_classifier",
        "target": {"column": "y", "task": "binary_classification"},
        "feature_columns": [
            {"name": "age", "type": "number"},
            {"name": "country", "type": "string"},
        ],
        "artifact_uploads": {
            "model": _t("model.joblib"),
            "metrics": _t("metrics.json"),
            "feature_importance": _t("importance.json"),
        },
    }


def _parse_sse_events(text: str) -> list[tuple[str, dict]]:
    out: list[tuple[str, dict]] = []
    for block in text.split("\n\n"):
        if not block.strip():
            continue
        name = None
        data = None
        for line in block.split("\n"):
            if line.startswith("event: "):
                name = line[len("event: "):].strip()
            elif line.startswith("data: "):
                data = json.loads(line[len("data: "):].strip())
        if name is not None and data is not None:
            out.append((name, data))
    return out


# ──────────────────────────────────────────────────────────────────
# Stubbing the pipeline
# ──────────────────────────────────────────────────────────────────


def _stub_pipeline_success(monkeypatch) -> None:
    """Replace train_run with a stub that emits a few progress events
    + a done event. Never touches PG or Storage."""

    async def fake_train_run(request, pg, *, progress=None, **_kw: Any) -> TrainDoneEvent:
        if progress is not None:
            await progress(TrainProgressEvent(phase="claim"))
            await progress(TrainProgressEvent(phase="download", bytes_downloaded=100, bytes_total=100))
            await progress(TrainProgressEvent(phase="fit"))
            await progress(TrainProgressEvent(phase="upload", artifact="model" , bytes_uploaded=10, bytes_total=10))
        return TrainDoneEvent(
            run_id=request.run_id,
            model_uri=request.artifact_uploads.model.public_url,
            metrics_uri=request.artifact_uploads.metrics.public_url,
            feature_importance_uri=request.artifact_uploads.feature_importance.public_url,
            metrics={"val.accuracy": 0.91, "test.accuracy": 0.88},
            best_params=None,
            n_train=600,
            n_val=200,
            n_test=200,
            n_features=2,
            duration_ms=12345,
        )

    monkeypatch.setattr("app.routers.train.train_run", fake_train_run)


def _stub_pipeline_raises(monkeypatch, exc: Exception) -> None:
    async def fake_train_run(*_a: Any, **_kw: Any) -> TrainDoneEvent:
        raise exc

    monkeypatch.setattr("app.routers.train.train_run", fake_train_run)


# ──────────────────────────────────────────────────────────────────
# 503 — pg pool absent
# ──────────────────────────────────────────────────────────────────


def test_train_returns_503_when_pg_unavailable() -> None:
    with TestClient(app) as client:
        app.state.pg = None
        app.state.jobs = JobRegistry(max_concurrent=4)
        app.state.storage_uploader = lambda *a, **kw: None  # never called

        response = client.post("/train", json=_build_request_body(), headers=_auth_headers())

    assert response.status_code == 503
    assert response.json()["detail"] == "postgres_unavailable"


# ──────────────────────────────────────────────────────────────────
# 401 — auth
# ──────────────────────────────────────────────────────────────────


def test_train_requires_bearer_token() -> None:
    with TestClient(app) as client:
        app.state.pg = object()  # truthy stand-in
        app.state.jobs = JobRegistry(max_concurrent=4)
        app.state.storage_uploader = lambda *a, **kw: None

        response = client.post("/train", json=_build_request_body())

    assert response.status_code == 401


# ──────────────────────────────────────────────────────────────────
# 422 — body validation
# ──────────────────────────────────────────────────────────────────


def test_train_rejects_invalid_body() -> None:
    with TestClient(app) as client:
        app.state.pg = object()
        app.state.jobs = JobRegistry(max_concurrent=4)
        app.state.storage_uploader = lambda *a, **kw: None

        response = client.post("/train", json={"foo": "bar"}, headers=_auth_headers())

    assert response.status_code == 422


# ──────────────────────────────────────────────────────────────────
# Happy path — full SSE stream
# ──────────────────────────────────────────────────────────────────


def test_train_streams_progress_then_done(monkeypatch) -> None:
    _stub_pipeline_success(monkeypatch)

    with TestClient(app) as client:
        app.state.pg = object()
        app.state.jobs = JobRegistry(max_concurrent=4)
        app.state.storage_uploader = lambda *a, **kw: None

        body = _build_request_body()
        response = client.post("/train", json=body, headers=_auth_headers())

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")

    events = _parse_sse_events(response.text)
    names = [n for n, _ in events]
    assert names[0] == "progress" and events[0][1]["phase"] == "claim"
    assert "done" in names
    assert "error" not in names

    done_payload = next(p for n, p in events if n == "done")
    assert done_payload["run_id"] == body["run_id"]
    assert done_payload["n_features"] == 2
    assert done_payload["metrics"]["val.accuracy"] == 0.91


# ──────────────────────────────────────────────────────────────────
# Error path — pipeline raises TrainingError → SSE error event
# ──────────────────────────────────────────────────────────────────


def test_train_emits_sse_error_on_training_error(monkeypatch) -> None:
    _stub_pipeline_raises(monkeypatch, FitError("xgb crashed"))

    with TestClient(app) as client:
        app.state.pg = object()
        app.state.jobs = JobRegistry(max_concurrent=4)
        app.state.storage_uploader = lambda *a, **kw: None

        response = client.post("/train", json=_build_request_body(), headers=_auth_headers())

    assert response.status_code == 200
    events = _parse_sse_events(response.text)
    error_events = [p for n, p in events if n == "error"]
    assert error_events, "expected at least one error event"
    err = error_events[0]
    assert err["code"] == "FIT_FAILED"
    assert "xgb crashed" in err["message"]


def test_train_emits_sse_error_on_unknown_exception(monkeypatch) -> None:
    _stub_pipeline_raises(monkeypatch, RuntimeError("disk full"))

    with TestClient(app) as client:
        app.state.pg = object()
        app.state.jobs = JobRegistry(max_concurrent=4)
        app.state.storage_uploader = lambda *a, **kw: None

        response = client.post("/train", json=_build_request_body(), headers=_auth_headers())

    assert response.status_code == 200
    events = _parse_sse_events(response.text)
    error_events = [p for n, p in events if n == "error"]
    assert error_events
    assert error_events[0]["code"] == "UNKNOWN"


def test_train_emits_sse_error_with_download_failed_code(monkeypatch) -> None:
    _stub_pipeline_raises(monkeypatch, DownloadError("403 expired"))

    with TestClient(app) as client:
        app.state.pg = object()
        app.state.jobs = JobRegistry(max_concurrent=4)
        app.state.storage_uploader = lambda *a, **kw: None

        response = client.post("/train", json=_build_request_body(), headers=_auth_headers())

    events = _parse_sse_events(response.text)
    err = next(p for n, p in events if n == "error")
    assert err["code"] == "SNAPSHOT_DOWNLOAD_FAILED"


# ──────────────────────────────────────────────────────────────────
# 409 — duplicate run in flight
# ──────────────────────────────────────────────────────────────────


async def test_train_returns_409_when_run_already_active(monkeypatch) -> None:
    _stub_pipeline_success(monkeypatch)
    registry = JobRegistry(max_concurrent=4)

    body = _build_request_body()
    rid = UUID(body["run_id"])
    await registry.add(rid, "train")

    with TestClient(app) as client:
        app.state.pg = object()
        app.state.jobs = registry
        app.state.storage_uploader = lambda *a, **kw: None

        response = client.post("/train", json=body, headers=_auth_headers())

    assert response.status_code == 409
    assert response.json()["detail"] == "training_already_active"


# ──────────────────────────────────────────────────────────────────
# /jobs reflects the train job kind
# ──────────────────────────────────────────────────────────────────


async def test_jobs_endpoint_lists_train_kind() -> None:
    registry = JobRegistry(max_concurrent=4)
    rid = uuid4()
    await registry.add(rid, "train")

    with TestClient(app) as client:
        app.state.pg = object()
        app.state.jobs = registry
        app.state.storage_uploader = lambda *a, **kw: None

        response = client.get("/jobs", headers=_auth_headers())

    assert response.status_code == 200
    body = response.json()
    assert body["jobs"][0]["snapshot_id"] == str(rid)
    assert body["jobs"][0]["kind"] == "train"
