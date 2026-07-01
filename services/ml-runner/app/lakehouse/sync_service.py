"""Async orchestration for POST /lakehouse/sync.

Reads the dataset's current rows via the shared async PG pool, coerces them
into the resolved Iceberg schema, and runs the (blocking) PyIceberg overwrite
off the event loop.
"""

from __future__ import annotations

import asyncio
from typing import Any
from uuid import UUID

from .types import coerce_value
from .writer import (
    SyncResult,
    arrow_schema_from_fields,
    build_arrow_table,
    build_catalog,
    catalog_config_from_env,
    native_fields,
    write_snapshot,
)


async def run_lakehouse_sync(
    pg: Any,  # app.pg.AsyncPgClient
    namespace: str,
    dataset_id: str,
    fields: list[dict[str, Any]],
) -> SyncResult:
    # Fase 2: the mirror now carries row identity — __row_index/__row_id lead the
    # schema (native_fields), filled from the PG row's row_index/id so a mirrored
    # table shares Postgres' identity (objects.dataset_row_id resolves on Iceberg).
    all_fields = native_fields(fields)
    arrow_schema = arrow_schema_from_fields(all_fields)
    buffers: dict[str, list[Any]] = {f["name"]: [] for f in all_fields}

    # Stream rows server-side; coerce each cell into its column buffer.
    async for row in pg.open_dataset_cursor(UUID(dataset_id)):
        data = row.get("data") or {}
        buffers["__row_index"].append(int(row["row_index"]))
        buffers["__row_id"].append(str(row["id"]))
        buffers["__created_at"].append(coerce_value(row.get("created_at"), "timestamptz"))
        for f in fields:
            buffers[f["name"]].append(coerce_value(data.get(f["name"]), f["type"]))

    def _write() -> SyncResult:
        catalog = build_catalog(catalog_config_from_env())
        table = build_arrow_table(buffers, all_fields, arrow_schema)
        # write_snapshot (not write_overwrite): recreates the table when the schema
        # changed — exactly the backfill case where an existing identity-less mirror
        # table must be replaced by the identity-bearing schema.
        return write_snapshot(catalog, namespace, dataset_id, table, arrow_schema)

    # PyIceberg + S3 writes are blocking — keep them off the event loop.
    return await asyncio.to_thread(_write)
