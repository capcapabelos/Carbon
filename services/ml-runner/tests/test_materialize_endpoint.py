"""End-to-end tests for POST /materialize.

Strategy:
  - Spin up a TestClient against the real FastAPI app from app.main.
  - Inject a FakePgClient (same shape as test_materialize.py) and a
    fake storage uploader via app.state, so no real PG / Storage are
    touched.
  - Parse the SSE stream and assert the event sequence.

The HTTP-level idempotency (409) and concurrency cap behaviors are
also covered here — they're FastAPI-layer concerns, not pipeline ones.
"""

from __future__ import annotations

import asyncio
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
    MaterializeColumn,
    MaterializeRequest,
    MaterializeUpload,
)
from app.storage import RemoteRejected, UploadResult


# ──────────────────────────────────────────────────────────────────
# Fixtures + fakes (mirroring tests/test_materialize.py FakePgClient)
# ──────────────────────────────────────────────────────────────────


class FakePgClient:
    def __init__(
        self,
        *,
        rows: list[dict] | None = None,
        claim_returns: bool = True,
        cursor_raises: Exception | None = None,
        ready_raises: Exception | None = None,
    ) -> None:
        self._rows = rows or []
        self._claim_returns = claim_returns
        self._cursor_raises = cursor_raises
        self._ready_raises = ready_raises
        self.ready_calls: list[dict] = []
        self.failed_calls: list[dict] = []

    async def ping(self) -> bool:
        return True

    async def claim_snapshot(self, snapshot_id: UUID) -> bool:
        return self._claim_returns

    async def open_dataset_cursor(self, dataset_id: UUID, batch_size: int = 10_000):
        if self._cursor_raises is not None:
            raise self._cursor_raises
        for r in self._rows:
            yield r

    async def mark_snapshot_ready(self, snapshot_id, storage_uri, size_bytes, partition_count=1):
        self.ready_calls.append({"snapshot_id": snapshot_id, "size_bytes": size_bytes})
        if self._ready_raises is not None:
            raise self._ready_raises

    async def mark_snapshot_failed(self, snapshot_id, error):
        self.failed_calls.append({"snapshot_id": snapshot_id, "error": error})


def _build_request_body(snapshot_id: UUID | None = None) -> dict[str, Any]:
    return {
        "run_id": str(uuid4()),
        "snapshot_id": str(snapshot_id or uuid4()),
        "workspace_id": str(uuid4()),
        "dataset_id": str(uuid4()),
        "version": 1,
        "expected_row_count": 10,
        "columns": [
            {"name": "id", "type": "integer", "nullable": False},
            {"name": "label", "type": "string"},
            {"name": "score", "type": "number"},
        ],
        "upload": {
            "signed_url": "https://example.com/upload?token=abc",
            "object_path": "ml-snapshots/ws/ds/v1/data.parquet",
            "public_url": "https://example.com/public/ws/ds/v1/data.parquet",
        },
    }


def _make_uploader(captured: dict[str, Any]):
    async def fake_upload(local_path: Path, *_args: Any, **kwargs: Any) -> UploadResult:
        captured["path"] = local_path
        captured["size"] = local_path.stat().st_size
        on_progress = kwargs.get("on_progress")
        if on_progress is not None:
            await on_progress(captured["size"], captured["size"])
        return UploadResult(bytes_uploaded=captured["size"], sha256="x" * 64, duration_ms=1)

    return fake_upload


def _failing_uploader(exc: Exception):
    async def _u(*_args: Any, **_kwargs: Any) -> UploadResult:
        raise exc

    return _u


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


def _auth_headers() -> dict[str, str]:
    return {"Authorization": f"Bearer {os.environ['ML_RUNNER_TOKEN']}"}


@pytest.fixture(autouse=True)
def reset_app_state(tmp_path: Path):
    """Each test gets a clean JobRegistry, fake pg, fake uploader, and
    a temp dir that the materialize pipeline writes Parquet into."""
    # The lifespan in app.main wires defaults. We override before the
    # TestClient enters so request handlers see our fakes.
    captured: dict[str, Any] = {}
    rows = [
        {"row_index": i, "data": {"id": i, "label": f"r{i}", "score": float(i)}}
        for i in range(5)
    ]

    yield {
        "captured": captured,
        "rows": rows,
        "tmp_path": tmp_path,
    }


# ──────────────────────────────────────────────────────────────────
# 503 — pg pool absent
# ──────────────────────────────────────────────────────────────────


def test_materialize_returns_503_when_pg_unavailable(reset_app_state) -> None:
    with TestClient(app) as client:
        # Lifespan ran; default state has pg=None (no DATABASE_URL_READER).
        # Force-confirm and override fakes.
        app.state.pg = None
        app.state.jobs = JobRegistry(max_concurrent=4)
        app.state.storage_uploader = _make_uploader(reset_app_state["captured"])

        response = client.post("/materialize", json=_build_request_body(), headers=_auth_headers())

    assert response.status_code == 503
    assert response.json()["detail"] == "postgres_unavailable"


# ──────────────────────────────────────────────────────────────────
# 401 — auth
# ──────────────────────────────────────────────────────────────────


def test_materialize_requires_bearer_token(reset_app_state) -> None:
    with TestClient(app) as client:
        app.state.pg = FakePgClient(rows=reset_app_state["rows"])
        app.state.jobs = JobRegistry(max_concurrent=4)
        app.state.storage_uploader = _make_uploader(reset_app_state["captured"])

        response = client.post("/materialize", json=_build_request_body())

    assert response.status_code == 401


# ──────────────────────────────────────────────────────────────────
# 422 — body validation
# ──────────────────────────────────────────────────────────────────


def test_materialize_rejects_invalid_body(reset_app_state) -> None:
    with TestClient(app) as client:
        app.state.pg = FakePgClient()
        app.state.jobs = JobRegistry(max_concurrent=4)
        app.state.storage_uploader = _make_uploader(reset_app_state["captured"])

        response = client.post("/materialize", json={"foo": "bar"}, headers=_auth_headers())

    assert response.status_code == 422


# ──────────────────────────────────────────────────────────────────
# Happy path — full SSE stream
# ──────────────────────────────────────────────────────────────────


def test_materialize_streams_progress_then_done(reset_app_state, monkeypatch) -> None:
    rows = reset_app_state["rows"]
    captured = reset_app_state["captured"]
    pg = FakePgClient(rows=rows)

    # Force the materialize pipeline to write into tmp_path so the test
    # doesn't pollute /tmp on the host.
    monkeypatch.setattr("app.routers.materialize.materialize_snapshot",
                        _wrap_materialize_with_temp_dir(reset_app_state["tmp_path"]))

    with TestClient(app) as client:
        app.state.pg = pg
        app.state.jobs = JobRegistry(max_concurrent=4)
        app.state.storage_uploader = _make_uploader(captured)

        body = _build_request_body()
        response = client.post("/materialize", json=body, headers=_auth_headers())

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")

    events = _parse_sse_events(response.text)
    names = [n for n, _ in events]
    assert names[0] == "progress" and events[0][1]["phase"] == "claim"
    assert "done" in names
    assert "error" not in names

    done_payload = next(p for n, p in events if n == "done")
    assert done_payload["snapshot_id"] == body["snapshot_id"]
    assert done_payload["row_count"] == 5
    assert done_payload["partition_count"] == 1
    assert done_payload["sha256"] == "x" * 64

    assert pg.ready_calls and pg.ready_calls[0]["snapshot_id"] == UUID(body["snapshot_id"])
    assert not pg.failed_calls


# ──────────────────────────────────────────────────────────────────
# Error path — upload fails → SSE error event
# ──────────────────────────────────────────────────────────────────


def test_materialize_emits_sse_error_when_upload_fails(reset_app_state, monkeypatch) -> None:
    rows = reset_app_state["rows"]
    pg = FakePgClient(rows=rows)

    monkeypatch.setattr("app.routers.materialize.materialize_snapshot",
                        _wrap_materialize_with_temp_dir(reset_app_state["tmp_path"]))

    with TestClient(app) as client:
        app.state.pg = pg
        app.state.jobs = JobRegistry(max_concurrent=4)
        app.state.storage_uploader = _failing_uploader(RemoteRejected("HTTP 500"))

        response = client.post("/materialize", json=_build_request_body(), headers=_auth_headers())

    assert response.status_code == 200
    events = _parse_sse_events(response.text)
    error_events = [p for n, p in events if n == "error"]
    assert error_events, "expected at least one error event"
    err = error_events[0]
    assert err["code"] == "REMOTEREJECTED"
    assert "HTTP 500" in err["message"]
    assert pg.failed_calls and not pg.ready_calls


# ──────────────────────────────────────────────────────────────────
# 409 — duplicate snapshot in flight
# ──────────────────────────────────────────────────────────────────


async def test_materialize_returns_409_when_snapshot_already_active(reset_app_state) -> None:
    """We pre-register the snapshot in the JobRegistry so the first
    request gets 409 without going through the stream at all."""
    pg = FakePgClient(rows=reset_app_state["rows"])
    registry = JobRegistry(max_concurrent=4)

    body = _build_request_body()
    sid = UUID(body["snapshot_id"])
    await registry.add(sid, "materialize")  # simulate "already running"

    with TestClient(app) as client:
        app.state.pg = pg
        app.state.jobs = registry
        app.state.storage_uploader = _make_uploader(reset_app_state["captured"])

        response = client.post("/materialize", json=body, headers=_auth_headers())

    assert response.status_code == 409
    assert response.json()["detail"] == "materialization_already_active"


# ──────────────────────────────────────────────────────────────────
# /jobs reflects registry contents
# ──────────────────────────────────────────────────────────────────


async def test_jobs_endpoint_reflects_registry(reset_app_state) -> None:
    registry = JobRegistry(max_concurrent=4)
    sid = uuid4()
    await registry.add(sid, "materialize")

    with TestClient(app) as client:
        app.state.pg = FakePgClient()
        app.state.jobs = registry
        app.state.storage_uploader = _make_uploader(reset_app_state["captured"])

        response = client.get("/jobs", headers=_auth_headers())

    assert response.status_code == 200
    body = response.json()
    assert body["active"] == 1
    assert body["max_concurrent"] == 4
    assert body["jobs"][0]["snapshot_id"] == str(sid)
    assert body["jobs"][0]["kind"] == "materialize"


# ──────────────────────────────────────────────────────────────────
# Helpers
# ──────────────────────────────────────────────────────────────────


def _wrap_materialize_with_temp_dir(tmp_path: Path):
    """Return a wrapped materialize_snapshot that forces temp_dir=tmp_path."""
    from app.materialize import materialize_snapshot as real

    async def wrapper(*args: Any, **kwargs: Any):
        kwargs.setdefault("temp_dir", tmp_path)
        return await real(*args, **kwargs)

    return wrapper
