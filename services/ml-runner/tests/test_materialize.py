"""Tests for app.materialize.materialize_snapshot.

Strategy:
  - Use a small in-memory ``FakePgClient`` to avoid mocking psycopg's
    async-context-manager soup. The fake exposes the same methods as
    :class:`AsyncPgClient` and records every call.
  - Use a fake storage uploader (a regular async function) injected
    via the ``storage_uploader`` parameter. The real httpx + signed-url
    plumbing is already covered by tests/test_storage.py.
  - Real pyarrow runs against tmp_path so we exercise the actual
    Parquet writer end-to-end and can read the file back to verify it.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import pyarrow.parquet as pq
import pytest

from app.materialize import (
    CursorError,
    LifecycleRaceError,
    MaterializeError,
    SchemaMappingError,
    SnapshotNotPending,
    WriteError,
    build_arrow_schema,
    materialize_snapshot,
)
from app.schemas import (
    MaterializeColumn,
    MaterializeRequest,
    MaterializeUpload,
)
from app.storage import RemoteRejected, UploadResult


# ──────────────────────────────────────────────────────────────────
# Fakes
# ──────────────────────────────────────────────────────────────────


class FakePgClient:
    """Stand-in for AsyncPgClient. Records every call."""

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

        self.claim_calls: list[Any] = []
        self.ready_calls: list[dict] = []
        self.failed_calls: list[dict] = []
        self.cursor_calls: list[dict] = []

    async def claim_snapshot(self, snapshot_id: UUID) -> bool:
        self.claim_calls.append(snapshot_id)
        return self._claim_returns

    async def open_dataset_cursor(
        self,
        dataset_id: UUID,
        batch_size: int = 10_000,
    ):
        self.cursor_calls.append({"dataset_id": dataset_id, "batch_size": batch_size})
        if self._cursor_raises is not None:
            raise self._cursor_raises
        for row in self._rows:
            yield row

    async def mark_snapshot_ready(
        self,
        snapshot_id: UUID,
        storage_uri: str,
        size_bytes: int,
        partition_count: int = 1,
    ) -> None:
        self.ready_calls.append({
            "snapshot_id": snapshot_id,
            "storage_uri": storage_uri,
            "size_bytes": size_bytes,
            "partition_count": partition_count,
        })
        if self._ready_raises is not None:
            raise self._ready_raises

    async def mark_snapshot_failed(self, snapshot_id: UUID, error: str) -> None:
        self.failed_calls.append({"snapshot_id": snapshot_id, "error": error})


def _build_request(columns: list[MaterializeColumn] | None = None) -> MaterializeRequest:
    return MaterializeRequest(
        run_id=uuid4(),
        snapshot_id=uuid4(),
        workspace_id=uuid4(),
        dataset_id=uuid4(),
        version=1,
        expected_row_count=10,
        columns=columns or [
            MaterializeColumn(name="id", type="integer", nullable=False),
            MaterializeColumn(name="label", type="string"),
            MaterializeColumn(name="score", type="number"),
        ],
        upload=MaterializeUpload(
            signed_url="https://example.com/upload?token=abc",
            object_path="ml-snapshots/ws/ds/v1/data.parquet",
            public_url="https://example.com/public/ws/ds/v1/data.parquet",
        ),
    )


def _make_uploader_capturing_path(captured: dict[str, Path]):
    async def fake_upload(local_path: Path, *_args: Any, **kwargs: Any) -> UploadResult:
        captured["path"] = local_path
        captured["size"] = local_path.stat().st_size
        # Fire one progress event so we can assert it propagates if test wants
        on_progress = kwargs.get("on_progress")
        if on_progress is not None:
            await on_progress(captured["size"], captured["size"])
        return UploadResult(
            bytes_uploaded=captured["size"],
            sha256="deadbeef",
            duration_ms=42,
        )

    return fake_upload


# ──────────────────────────────────────────────────────────────────
# build_arrow_schema
# ──────────────────────────────────────────────────────────────────


def test_build_arrow_schema_maps_supported_types() -> None:
    schema = build_arrow_schema([
        MaterializeColumn(name="i", type="integer"),
        MaterializeColumn(name="n", type="number"),
        MaterializeColumn(name="s", type="string"),
        MaterializeColumn(name="b", type="boolean"),
        MaterializeColumn(name="t", type="timestamp"),
    ])
    assert [f.name for f in schema] == ["i", "n", "s", "b", "t"]
    assert str(schema.field("i").type) == "int64"
    assert str(schema.field("n").type) == "double"
    assert str(schema.field("s").type) == "string"
    assert str(schema.field("b").type) == "bool"
    assert str(schema.field("t").type).startswith("timestamp")


def test_build_arrow_schema_rejects_duplicate_names() -> None:
    with pytest.raises(SchemaMappingError, match="duplicate"):
        build_arrow_schema([
            MaterializeColumn(name="x", type="integer"),
            MaterializeColumn(name="x", type="number"),
        ])


def test_build_arrow_schema_rejects_empty() -> None:
    with pytest.raises(SchemaMappingError, match="empty"):
        build_arrow_schema([])


# ──────────────────────────────────────────────────────────────────
# Happy path
# ──────────────────────────────────────────────────────────────────


async def test_materialize_writes_parquet_uploads_and_marks_ready(tmp_path: Path) -> None:
    rows = [
        {"row_index": i, "data": {"id": i, "label": f"row-{i}", "score": float(i) / 10.0}}
        for i in range(50)
    ]
    pg = FakePgClient(rows=rows)
    request = _build_request()
    captured: dict[str, Any] = {}

    progress_calls: list[dict] = []

    async def on_progress(event):
        progress_calls.append(event.model_dump())

    result = await materialize_snapshot(
        request,
        pg,
        progress=on_progress,
        storage_uploader=_make_uploader_capturing_path(captured),
        batch_size=10,
        temp_dir=tmp_path,
    )

    # ── DB transitions
    assert pg.claim_calls == [request.snapshot_id]
    assert len(pg.ready_calls) == 1
    ready = pg.ready_calls[0]
    assert ready["snapshot_id"] == request.snapshot_id
    assert ready["storage_uri"] == request.upload.public_url
    assert ready["size_bytes"] == captured["size"]
    assert ready["partition_count"] == 1
    assert pg.failed_calls == []

    # ── Parquet file was uploaded and then cleaned
    assert "path" in captured
    assert not captured["path"].exists(), "temp parquet should be deleted after upload"

    # ── Result event
    assert result.row_count == 50
    assert result.size_bytes == captured["size"]
    assert result.sha256 == "deadbeef"
    assert result.partition_count == 1
    assert result.duration_ms >= 0

    # ── Progress events: 1 claim + (50/10 = 5) stream + ≥1 upload
    phases = [e["phase"] for e in progress_calls]
    assert phases[0] == "claim"
    assert phases.count("stream") == 5
    assert phases.count("upload") >= 1


async def test_materialize_writes_a_valid_parquet_with_correct_rows(tmp_path: Path) -> None:
    """Read the Parquet back from disk *before* upload to verify it's
    well-formed. We do this by hooking the uploader to read the file."""
    rows = [
        {"row_index": i, "data": {"id": i, "label": f"r-{i}", "score": float(i)}}
        for i in range(7)
    ]
    pg = FakePgClient(rows=rows)
    request = _build_request()
    parsed: dict[str, Any] = {}

    async def reading_uploader(local_path: Path, *_args: Any, **kwargs: Any) -> UploadResult:
        table = pq.read_table(local_path)
        parsed["table"] = table
        return UploadResult(
            bytes_uploaded=local_path.stat().st_size,
            sha256="x",
            duration_ms=0,
        )

    await materialize_snapshot(
        request,
        pg,
        storage_uploader=reading_uploader,
        batch_size=3,
        temp_dir=tmp_path,
    )

    table = parsed["table"]
    assert table.num_rows == 7
    assert table.column_names == ["id", "label", "score"]
    assert table.column("id").to_pylist() == list(range(7))
    assert table.column("label").to_pylist() == [f"r-{i}" for i in range(7)]


# ──────────────────────────────────────────────────────────────────
# Failure modes
# ──────────────────────────────────────────────────────────────────


async def test_claim_returns_false_raises_snapshot_not_pending(tmp_path: Path) -> None:
    pg = FakePgClient(claim_returns=False)
    request = _build_request()

    with pytest.raises(SnapshotNotPending):
        await materialize_snapshot(
            request,
            pg,
            storage_uploader=_make_uploader_capturing_path({}),
            temp_dir=tmp_path,
        )

    # ── Critical: never mark_failed when we never owned the row.
    assert pg.failed_calls == []
    assert pg.ready_calls == []


async def test_cursor_raises_marks_failed_and_propagates(tmp_path: Path) -> None:
    pg = FakePgClient(
        rows=[],
        cursor_raises=RuntimeError("connection terminated"),
    )
    request = _build_request()

    with pytest.raises(CursorError):
        await materialize_snapshot(
            request,
            pg,
            storage_uploader=_make_uploader_capturing_path({}),
            temp_dir=tmp_path,
        )

    assert len(pg.failed_calls) == 1
    assert "PG_CURSOR_FAILED" in pg.failed_calls[0]["error"] or \
           "connection terminated" in pg.failed_calls[0]["error"]
    assert pg.ready_calls == []


async def test_storage_upload_failure_marks_failed_and_cleans_temp(tmp_path: Path) -> None:
    rows = [{"row_index": 0, "data": {"id": 1, "label": "x", "score": 0.5}}]
    pg = FakePgClient(rows=rows)
    request = _build_request()

    captured_path: dict[str, Path] = {}

    async def failing_uploader(local_path: Path, *_args: Any, **_kwargs: Any) -> UploadResult:
        captured_path["path"] = local_path
        # File exists at this point; should be cleaned up after the failure.
        raise RemoteRejected("HTTP 500 from storage")

    with pytest.raises(RemoteRejected):
        await materialize_snapshot(
            request,
            pg,
            storage_uploader=failing_uploader,
            temp_dir=tmp_path,
        )

    assert len(pg.failed_calls) == 1
    assert "HTTP 500" in pg.failed_calls[0]["error"]
    assert pg.ready_calls == []
    assert not captured_path["path"].exists(), "temp file must be cleaned even on failure"


async def test_mark_ready_race_raises_lifecycle_race(tmp_path: Path) -> None:
    rows = [{"row_index": 0, "data": {"id": 1, "label": "x", "score": 0.5}}]
    pg = FakePgClient(
        rows=rows,
        ready_raises=RuntimeError("expected 1 row updated, got 0"),
    )
    request = _build_request()

    with pytest.raises(LifecycleRaceError):
        await materialize_snapshot(
            request,
            pg,
            storage_uploader=_make_uploader_capturing_path({}),
            temp_dir=tmp_path,
        )

    assert len(pg.failed_calls) == 1


async def test_unknown_exception_is_wrapped_in_materialize_error(tmp_path: Path) -> None:
    """Defensive: anything we didn't anticipate gets a tagged code so
    the SSE layer never emits an opaque traceback."""
    pg = FakePgClient(claim_returns=True)
    request = _build_request()

    async def boom_uploader(*_args: Any, **_kwargs: Any) -> UploadResult:
        raise ZeroDivisionError("math is broken")

    pg._rows = [{"row_index": 0, "data": {"id": 1, "label": "x", "score": 0.5}}]

    with pytest.raises(MaterializeError) as exc_info:
        await materialize_snapshot(
            request,
            pg,
            storage_uploader=boom_uploader,
            temp_dir=tmp_path,
        )

    assert exc_info.value.code == "UNKNOWN"
    assert len(pg.failed_calls) == 1
