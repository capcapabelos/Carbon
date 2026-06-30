"""Stage 0c · P2a — iceberg-native ingest service.

Verifies the orchestration that turns a streamed row source into the Arrow table
handed to the writer: row_index stamping (= stream ordinal) and per-cell coercion
into the resolved Iceberg types. The actual PyIceberg/S3 write is mocked — this is
a pure-orchestration test. Skipped where pyarrow isn't built locally (CI has it).
"""

from __future__ import annotations

import pytest

try:
    import pyarrow as pa  # noqa: F401

    from app.lakehouse import ingest_service
    from app.lakehouse.writer import SyncResult

    _HAVE_PYARROW = True
except Exception:  # noqa: BLE001 — pyarrow not built locally
    _HAVE_PYARROW = False

pytestmark = pytest.mark.skipif(not _HAVE_PYARROW, reason="pyarrow not built locally")


async def _aiter(rows):
    for r in rows:
        yield r


async def test_ingest_stamps_row_index_and_coerces(monkeypatch):
    captured: dict = {}

    def fake_write_snapshot(catalog, namespace, dataset_id, arrow_table, arrow_schema):
        captured["table"] = arrow_table
        captured["namespace"] = namespace
        captured["dataset_id"] = dataset_id
        return SyncResult(
            dataset_id=dataset_id,
            identifier=f"{namespace}.ds_x",
            rows=arrow_table.num_rows,
            snapshot_id=1,
            location="s3://x",
            size_bytes=arrow_table.nbytes,
        )

    monkeypatch.setattr(ingest_service, "build_catalog", lambda *a, **k: object())
    monkeypatch.setattr(ingest_service, "catalog_config_from_env", lambda: {})
    monkeypatch.setattr(ingest_service, "write_snapshot", fake_write_snapshot)

    fields = [
        {"name": "id", "type": "long", "nullable": True},
        {"name": "name", "type": "string", "nullable": True},
    ]
    rows = [
        {"id": "10", "name": "a"},   # "10" → 10
        {"id": 7, "name": None},      # passthrough; null name
        {"id": "bad", "name": "c"},  # unparseable → null
    ]

    result = await ingest_service.run_lakehouse_ingest(
        "datasets", "d-1", fields, _aiter(rows), "replace"
    )

    t = captured["table"]
    assert t.num_rows == 3
    # row_index leads the schema and is the stream ordinal.
    assert t.column_names[0] == "row_index"
    assert t.column("row_index").to_pylist() == [0, 1, 2]
    # business cells are coerced into the Iceberg type (permissive → null).
    assert t.column("id").to_pylist() == [10, 7, None]
    assert t.column("name").to_pylist() == ["a", None, "c"]
    assert result.rows == 3
    assert captured["dataset_id"] == "d-1"


async def test_ingest_rejects_non_replace_mode():
    fields = [{"name": "id", "type": "long", "nullable": True}]
    with pytest.raises(ValueError, match="replace only"):
        await ingest_service.run_lakehouse_ingest(
            "datasets", "d-1", fields, _aiter([]), "append"
        )
