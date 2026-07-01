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
    # __row_index + __row_id + __created_at lead the schema (reserved columns).
    assert t.column_names[:3] == ["__row_index", "__row_id", "__created_at"]
    assert t.column("__row_index").to_pylist() == [0, 1, 2]
    # native ingest stamps one ingest timestamp for the whole batch (non-null).
    assert all(v is not None for v in t.column("__created_at").to_pylist())
    # replace → a fresh uuid per row (non-null, distinct).
    rids = t.column("__row_id").to_pylist()
    assert all(isinstance(r, str) and r for r in rids)
    assert len(set(rids)) == 3
    # business cells are coerced into the Iceberg type (permissive → null).
    assert t.column("id").to_pylist() == [10, 7, None]
    assert t.column("name").to_pylist() == ["a", None, "c"]
    assert result.rows == 3
    assert captured["dataset_id"] == "d-1"


async def test_ingest_rejects_unknown_mode():
    fields = [{"name": "id", "type": "long", "nullable": True}]
    with pytest.raises(ValueError, match="unsupported write_mode"):
        await ingest_service.run_lakehouse_ingest(
            "datasets", "d-1", fields, _aiter([]), "bogus"
        )


async def test_ingest_upsert_requires_primary_key():
    fields = [{"name": "id", "type": "long", "nullable": True}]
    with pytest.raises(ValueError, match="requires primary_key"):
        await ingest_service.run_lakehouse_ingest(
            "datasets", "d-1", fields, _aiter([]), "upsert", None
        )


async def test_ingest_upsert_routes_to_write_upsert_with_pk(monkeypatch):
    captured: dict = {}

    def fake_write_upsert(catalog, namespace, dataset_id, arrow_table, arrow_schema, primary_key):
        captured["pk"] = primary_key
        captured["table"] = arrow_table
        return SyncResult(
            dataset_id=dataset_id,
            identifier=f"{namespace}.ds_x",
            rows=arrow_table.num_rows,
            snapshot_id=2,
            location="s3://x",
            size_bytes=arrow_table.nbytes,
        )

    monkeypatch.setattr(ingest_service, "build_catalog", lambda *a, **k: object())
    monkeypatch.setattr(ingest_service, "catalog_config_from_env", lambda: {})
    monkeypatch.setattr(ingest_service, "write_upsert", fake_write_upsert)

    fields = [
        {"name": "id", "type": "long", "nullable": False},
        {"name": "name", "type": "string", "nullable": True},
    ]
    rows = [{"id": 1, "name": "a"}, {"id": 2, "name": "b"}]
    await ingest_service.run_lakehouse_ingest(
        "datasets", "d-1", fields, _aiter(rows), "upsert", ["id"]
    )

    assert captured["pk"] == ["id"]
    # __row_index/__row_id/__created_at lead the merged table (row_index non-canonical
    # for PK datasets; __row_id is DETERMINISTIC from the PK so it survives merges).
    assert captured["table"].column_names[:3] == ["__row_index", "__row_id", "__created_at"]
    assert captured["table"].column("id").to_pylist() == [1, 2]
    import uuid as _uuid
    from app.lakehouse.writer import ROW_ID_NAMESPACE
    expected = [str(_uuid.uuid5(ROW_ID_NAMESPACE, f"d-1:{i}")) for i in (1, 2)]
    assert captured["table"].column("__row_id").to_pylist() == expected


async def test_ingest_append_routes_to_write_append(monkeypatch):
    captured: dict = {}

    def fake_write_append(catalog, namespace, dataset_id, arrow_table, arrow_schema):
        captured["table"] = arrow_table
        return SyncResult(
            dataset_id=dataset_id,
            identifier=f"{namespace}.ds_x",
            rows=arrow_table.num_rows,
            snapshot_id=3,
            location="s3://x",
            size_bytes=arrow_table.nbytes,
        )

    monkeypatch.setattr(ingest_service, "build_catalog", lambda *a, **k: object())
    monkeypatch.setattr(ingest_service, "catalog_config_from_env", lambda: {})
    monkeypatch.setattr(ingest_service, "write_append", fake_write_append)

    fields = [
        {"name": "op", "type": "string", "nullable": True},
        {"name": "__is_deleted", "type": "boolean", "nullable": True},
    ]
    rows = [{"op": "ins", "__is_deleted": False}, {"op": "del", "__is_deleted": True}]
    await ingest_service.run_lakehouse_ingest(
        "datasets", "d-1", fields, _aiter(rows), "append"
    )

    assert captured["table"].num_rows == 2
    assert captured["table"].column("__is_deleted").to_pylist() == [False, True]
