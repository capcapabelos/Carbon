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
    write_overwrite,
)


async def run_lakehouse_sync(
    pg: Any,  # app.pg.AsyncPgClient
    namespace: str,
    dataset_id: str,
    fields: list[dict[str, Any]],
) -> SyncResult:
    arrow_schema = arrow_schema_from_fields(fields)
    buffers: dict[str, list[Any]] = {f["name"]: [] for f in fields}

    # Stream rows server-side; coerce each cell into its column buffer.
    async for row in pg.open_dataset_cursor(UUID(dataset_id)):
        data = row.get("data") or {}
        for f in fields:
            buffers[f["name"]].append(coerce_value(data.get(f["name"]), f["type"]))

    def _write() -> SyncResult:
        catalog = build_catalog(catalog_config_from_env())
        table = build_arrow_table(buffers, fields, arrow_schema)
        return write_overwrite(catalog, namespace, dataset_id, table, arrow_schema)

    # PyIceberg + S3 writes are blocking — keep them off the event loop.
    return await asyncio.to_thread(_write)
