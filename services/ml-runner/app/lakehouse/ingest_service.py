"""Async orchestration for POST /lakehouse/ingest (Stage 0c · P2a).

The iceberg-native write path. Unlike sync_service (which READS dataset_rows and
mirrors), this receives the rows IN THE REQUEST and writes them straight to the
lakehouse as one snapshot — Postgres is out of the loop. The rows arrive as an
async iterator of the JSONB `data` payloads (the endpoint parses the NDJSON
stream); we stamp row_index = stream ordinal, coerce each cell into the resolved
Iceberg type, and run the (blocking) PyIceberg write off the event loop.

Memory note: cells are buffered column-wise before the write (same as the Stage-0a
mirror). That bounds RAM by the dataset, not by Postgres' 10M ceiling — fine for
oleada 1. A chunked multi-file commit (RAM bound by chunk, for billions of rows)
is a documented follow-on optimization, not a correctness change.
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from typing import Any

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


async def run_lakehouse_ingest(
    namespace: str,
    dataset_id: str,
    fields: list[dict[str, Any]],
    rows: AsyncIterator[dict[str, Any]],
    write_mode: str = "replace",
) -> SyncResult:
    """Ingest streamed rows into the dataset's iceberg-native table.

    `fields` is the resolved BUSINESS schema ([{name, type(iceberg), nullable}]);
    row_index is added here. `write_mode` is 'replace' (full snapshot) — the only
    mode oleada 1 supports; anything else is rejected by the caller.
    """
    if write_mode != "replace":
        raise ValueError(f"unsupported write_mode {write_mode!r} (oleada 1 = replace only)")

    all_fields = native_fields(fields)
    arrow_schema = arrow_schema_from_fields(all_fields)
    buffers: dict[str, list[Any]] = {f["name"]: [] for f in all_fields}

    idx = 0
    async for row in rows:
        buffers["row_index"].append(idx)
        for f in fields:
            buffers[f["name"]].append(coerce_value(row.get(f["name"]), f["type"]))
        idx += 1

    def _write() -> SyncResult:
        catalog = build_catalog(catalog_config_from_env())
        table = build_arrow_table(buffers, all_fields, arrow_schema)
        return write_snapshot(catalog, namespace, dataset_id, table, arrow_schema)

    # PyIceberg + S3 writes are blocking — keep them off the event loop.
    return await asyncio.to_thread(_write)
