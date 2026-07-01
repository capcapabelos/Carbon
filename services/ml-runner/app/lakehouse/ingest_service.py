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
import uuid
from collections.abc import AsyncIterator
from datetime import datetime, timezone
from typing import Any

from .types import coerce_value
from .writer import (
    ROW_ID_NAMESPACE,
    SyncResult,
    arrow_schema_from_fields,
    build_arrow_table,
    build_catalog,
    catalog_config_from_env,
    native_fields,
    write_append,
    write_snapshot,
    write_upsert,
)


async def run_lakehouse_ingest(
    namespace: str,
    dataset_id: str,
    fields: list[dict[str, Any]],
    rows: AsyncIterator[dict[str, Any]],
    write_mode: str = "replace",
    primary_key: list[str] | None = None,
) -> SyncResult:
    """Ingest streamed rows into the dataset's iceberg-native table.

    `fields` is the resolved BUSINESS schema ([{name, type(iceberg), nullable}]);
    row_index is added here (stream ordinal).
      - write_mode 'replace' → full overwrite snapshot (full_sync).
      - write_mode 'upsert'  → merge the delta by `primary_key` (incremental_sync):
        update matched rows, insert new, never delete absent. row_index here is
        non-canonical for these datasets — the PK is the identity.
    """
    if write_mode not in ("replace", "upsert", "append"):
        raise ValueError(f"unsupported write_mode {write_mode!r} (replace | upsert | append)")
    if write_mode == "upsert" and not primary_key:
        raise ValueError("write_mode=upsert requires primary_key")

    all_fields = native_fields(fields)
    arrow_schema = arrow_schema_from_fields(all_fields)
    buffers: dict[str, list[Any]] = {f["name"]: [] for f in all_fields}

    # __row_id is the stable per-row identity. For an upsert (keyed) dataset it is
    # DETERMINISTIC from the PK — uuid5(ns, "<dataset_id>:<pk values>") — so a row's
    # id survives across merges (matched rows keep their id). For replace/append
    # (PK-less or changelog) a fresh uuid4 per row is correct: a full snapshot
    # replaces identity wholesale (mirrors PG REPLACE re-minting ids), and each CDC
    # event is a distinct append.
    keyed = write_mode == "upsert" and bool(primary_key)

    def _row_id(row: dict[str, Any]) -> str:
        if keyed:
            pk_repr = ":".join(str(row.get(c)) for c in (primary_key or []))
            return str(uuid.uuid5(ROW_ID_NAMESPACE, f"{dataset_id}:{pk_repr}"))
        return str(uuid.uuid4())

    # Native rows have no source creation time — stamp ingest time (one value for
    # the whole batch, since they are created together).
    now_iso = datetime.now(timezone.utc).isoformat()

    idx = 0
    async for row in rows:
        buffers["__row_index"].append(idx)
        buffers["__row_id"].append(_row_id(row))
        buffers["__created_at"].append(coerce_value(now_iso, "timestamptz"))
        for f in fields:
            buffers[f["name"]].append(coerce_value(row.get(f["name"]), f["type"]))
        idx += 1

    def _write() -> SyncResult:
        catalog = build_catalog(catalog_config_from_env())
        table = build_arrow_table(buffers, all_fields, arrow_schema)
        if write_mode == "upsert":
            return write_upsert(
                catalog, namespace, dataset_id, table, arrow_schema, list(primary_key or [])
            )
        if write_mode == "append":
            return write_append(catalog, namespace, dataset_id, table, arrow_schema)
        return write_snapshot(catalog, namespace, dataset_id, table, arrow_schema)

    # PyIceberg + S3 writes are blocking — keep them off the event loop.
    return await asyncio.to_thread(_write)
