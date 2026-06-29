"""Iceberg read service (Stage 0b · P1) — read dataset rows from the lakehouse.

Reads an Iceberg table via PyIceberg (reusing the proven build_catalog + scan
path from Stage 0a) and serializes it as NDJSON (for Node consumers) or Arrow
IPC (for Python consumers). Like the writer, this stays a DUMB executor: complex
/semantic columns come back exactly as Stage 0a stored them (JSON strings) — the
CONSUMER decodes them against datasets.schema (lib/types/iceberg-decode.ts in
Node, app/lakehouse/decode.py in Python), the BASE_TYPE source of truth.

Ordering note: Stage 0a discards row_index, so Iceberg scan order is NOT
guaranteed. P1 supports full-scan + column projection + a best-effort limit;
ordered keyset pagination + predicate pushdown are later phases (Phase 4
row_index / Stage 1 compute).
"""

from __future__ import annotations

import asyncio
import base64
import json
from collections.abc import Iterator
from datetime import date, datetime, time
from decimal import Decimal
from typing import Any

import pyarrow as pa

from .writer import build_catalog, catalog_config_from_env


def _table_identifier(namespace: str, dataset_id: str) -> str:
    return f"{namespace}.ds_{dataset_id.replace('-', '')}"


def _read_arrow(
    namespace: str,
    dataset_id: str,
    columns: list[str] | None,
    limit: int | None,
) -> pa.Table:
    catalog = build_catalog(catalog_config_from_env())
    table = catalog.load_table(_table_identifier(namespace, dataset_id))
    scan = table.scan(
        selected_fields=tuple(columns) if columns else ("*",),
        limit=limit,
    )
    return scan.to_arrow()


async def read_dataset_arrow(
    namespace: str,
    dataset_id: str,
    columns: list[str] | None = None,
    limit: int | None = None,
) -> pa.Table:
    """Read the Iceberg table off the event loop (PyIceberg + S3 are blocking)."""
    return await asyncio.to_thread(_read_arrow, namespace, dataset_id, columns, limit)


def _json_default(o: Any) -> Any:
    if isinstance(o, (datetime, date, time)):
        return o.isoformat()
    if isinstance(o, Decimal):
        return str(o)
    if isinstance(o, (bytes, bytearray)):
        return base64.b64encode(bytes(o)).decode("ascii")
    raise TypeError(f"not JSON-serializable: {type(o).__name__}")


def ndjson_lines(table: pa.Table) -> Iterator[str]:
    """Newline-delimited JSON, one object per row, streamed batch-by-batch so a
    large table is not fully realized as a single Python list."""
    for batch in table.to_batches():
        for row in batch.to_pylist():
            yield json.dumps(row, default=_json_default, ensure_ascii=False) + "\n"


def table_to_ipc(table: pa.Table) -> bytes:
    """Serialize the table as an Arrow IPC stream (for PyArrow consumers)."""
    sink = pa.BufferOutputStream()
    with pa.ipc.new_stream(sink, table.schema) as writer:
        writer.write_table(table)
    return sink.getvalue().to_pybytes()
