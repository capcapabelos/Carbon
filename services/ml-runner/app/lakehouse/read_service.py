"""Iceberg read service (Stage 0b · P1) — read dataset rows from the lakehouse.

Reads an Iceberg table via PyIceberg (reusing the proven build_catalog + scan
path from Stage 0a) and serializes it as NDJSON (for Node consumers) or Arrow
IPC (for Python consumers). Like the writer, this stays a DUMB executor: complex
/semantic columns come back exactly as Stage 0a stored them (JSON strings) — the
CONSUMER decodes them against datasets.schema (lib/types/iceberg-decode.ts in
Node, app/lakehouse/decode.py in Python), the BASE_TYPE source of truth.

Fase 2 (WS3) gave this endpoint predicate pushdown (row_filter). P·1 replaced the
keyset-over-__row_index pagination it also gained: A PAGE IS A WINDOW OF A RESULT,
not a property of a row. The caller declares the order (`order_by`), asks for a
window (`offset`/`limit`) and may pin a `snapshot_id` so successive windows agree.
Nothing here requires a synthetic identity column any more — which is what let the
writers stop stamping one. See docs/architecture/p1-pagination-of-the-result.md.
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
import pyarrow.compute as pc

from .writer import build_catalog, catalog_config_from_env, resolve_existing_identifier

# D-4 - Aqui vivian ROW_INDEX_COL / ROW_ID_COL: las columnas de identidad que el
# lector arrastraba en toda proyeccion. Se fueron con el esquema de identidad.


def _table_identifier(namespace: str, dataset_id: str) -> str:
    return f"{namespace}.ds_{dataset_id.replace('-', '')}"


def _predicate(p: dict[str, Any]) -> Any:
    """One {column, op, value} filter spec → a PyIceberg expression.

    PyIceberg is imported lazily (matching writer.build_catalog) so this module
    loads in environments without the lakehouse deps."""
    from pyiceberg import expressions as E

    col = p["column"]
    op = p["op"]
    val = p.get("value")
    if op == "eq":
        return E.EqualTo(col, val)
    if op == "ne":
        return E.NotEqualTo(col, val)
    if op == "gt":
        return E.GreaterThan(col, val)
    if op == "gte":
        return E.GreaterThanOrEqual(col, val)
    if op == "lt":
        return E.LessThan(col, val)
    if op == "lte":
        return E.LessThanOrEqual(col, val)
    if op == "in":
        return E.In(col, list(val or []))
    if op == "is_null":
        return E.IsNull(col)
    if op == "not_null":
        return E.NotNull(col)
    if op == "starts_with":
        return E.StartsWith(col, val)
    raise ValueError(f"unsupported filter op: {op!r}")


def build_row_filter(filters: list[dict[str, Any]] | None) -> Any:
    """Compose the AND of all predicate specs into a single PyIceberg row_filter.
    Empty → AlwaysTrue (full scan)."""
    from pyiceberg import expressions as E

    expr: Any = E.AlwaysTrue()
    for p in filters or []:
        expr = E.And(expr, _predicate(p))
    return expr


def _split_contains(
    filters: list[dict[str, Any]] | None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Partition filters into (pushable, contains). `contains` (case-insensitive
    substring, the graph-explorer ILIKE '%v%' semantics) has NO Iceberg predicate,
    so it is refined post-scan in PyArrow rather than pushed to the row_filter.
    Everything else maps to a real PyIceberg expression via ``_predicate``."""
    pushable: list[dict[str, Any]] = []
    contains: list[dict[str, Any]] = []
    for f in filters or []:
        (contains if f.get("op") == "contains" else pushable).append(f)
    return pushable, contains


def _apply_contains(arrow: pa.Table, contains: list[dict[str, Any]]) -> pa.Table:
    """Post-scan substring refinement (case-insensitive) for `contains` filters.
    No pushdown exists → we scan (file-pruned by any pushable predicates) and mask
    in memory, mirroring Postgres ``data->>col ILIKE '%v%'``. Non-string columns are
    cast to string first so a numeric/temporal column still matches by its text form.
    A null value is a no-op (matches everything, like an empty filter)."""
    for f in contains:
        val = f.get("value")
        if val is None:
            continue
        col = pc.cast(arrow.column(f["column"]), pa.string())
        arrow = arrow.filter(pc.match_substring(col, str(val), ignore_case=True))
    return arrow


def _read_arrow(
    namespace: str,
    dataset_id: str,
    columns: list[str] | None,
    limit: int | None,
    filters: list[dict[str, Any]] | None = None,
    offset: int | None = None,
    order_by: list[dict[str, Any]] | None = None,
    snapshot_id: int | None = None,
    warehouse: str | None = None,
) -> tuple[pa.Table, int | None]:
    """Return (rows, snapshot_id) — the window, plus the snapshot it was served
    against so the caller can pin the next window to the SAME result."""
    catalog = build_catalog(catalog_config_from_env(warehouse))
    identifier = resolve_existing_identifier(catalog, namespace, dataset_id) or _table_identifier(namespace, dataset_id)
    table = catalog.load_table(identifier)

    # `contains` predicates have no pushdown → refine post-scan. Split them out so
    # build_row_filter only sees pushable ops, and make sure the refined columns
    # survive projection.
    pushable, contains = _split_contains(filters)

    present = set(table.schema().column_names)
    order_by = [o for o in (order_by or []) if o.get("column") in present]

    # When specific columns are projected, carry along anything we still need on
    # this side: the sort keys, the post-scan-filtered columns, and — while they
    # exist — the reserved identity columns (cheap; read-client strips them unless
    # the caller asked for them).
    selected: tuple[str, ...] = ("*",)
    if columns:
        cols = list(columns)
        for extra in (
            [o["column"] for o in order_by] + [f["column"] for f in contains]
        ):
            if extra not in cols:
                cols.append(extra)
        selected = tuple(cols)

    row_filter = build_row_filter(pushable)
    has_contains = bool(contains)
    start = max(0, offset or 0)

    # The scan `limit` truncates the UNORDERED scan, so it can only be pushed down
    # when nothing reorders or removes rows afterwards — a sort would pick a
    # different head, and `contains` would cap rows BEFORE the substring filter and
    # under-return. In those cases scan unbounded (still predicate/file-pruned) and
    # window in memory.
    can_push_limit = limit is not None and not has_contains and not order_by
    scan_limit = (start + limit) if (can_push_limit and limit is not None) else None

    scan_kwargs: dict[str, Any] = {
        "selected_fields": selected,
        "row_filter": row_filter,
        "limit": scan_limit,
    }
    if snapshot_id is not None:
        scan_kwargs["snapshot_id"] = snapshot_id

    arrow = table.scan(**scan_kwargs).to_arrow()
    arrow = _apply_contains(arrow, contains)
    if order_by:
        arrow = arrow.sort_by(
            [(o["column"], "descending" if o.get("desc") else "ascending") for o in order_by]
        )

    # The window. `slice` is a zero-copy view, so paying O(offset) here is memory,
    # not a second materialisation.
    if start or limit is not None:
        arrow = arrow.slice(start, limit)

    served = snapshot_id
    if served is None:
        snap = table.current_snapshot()
        served = snap.snapshot_id if snap else None
    return arrow, served


async def read_dataset_arrow(
    namespace: str,
    dataset_id: str,
    columns: list[str] | None = None,
    limit: int | None = None,
    filters: list[dict[str, Any]] | None = None,
    offset: int | None = None,
    order_by: list[dict[str, Any]] | None = None,
    snapshot_id: int | None = None,
    warehouse: str | None = None,
) -> tuple[pa.Table, int | None]:
    """Read the Iceberg table off the event loop (PyIceberg + S3 are blocking).

    P4-bis · `warehouse` es el espacio de la organizacion, igual que en la
    escritura. **Sin esto, una tabla escrita en el warehouse del inquilino no se
    puede leer**: la lectura ira al compartido y devolvera `NoSuchTable`, un 404
    que parece que la tabla no existe cuando lo que pasa es que se busca en el
    sitio equivocado. Medido el 2026-08-05 con facade-smoke.
    """
    return await asyncio.to_thread(
        _read_arrow,
        namespace,
        dataset_id,
        columns,
        limit,
        filters,
        offset,
        order_by,
        snapshot_id,
        warehouse,
    )


def _aggregate_distinct_values(
    namespace: str,
    dataset_id: str,
    column: str,
    contains: str | None,
    limit: int | None,
    warehouse: str | None = None,
) -> list[dict[str, Any]]:
    """Distinct values + occurrence counts for ONE column — the Stage-1 faceted
    aggregation behind graph.explorer.values (the "pick a value" UI).

    Projects a SINGLE column (columnar → cheap even on wide tables), optionally
    narrows by a case-insensitive substring (the typed `q`), counts with PyArrow,
    drops nulls, and returns the top `limit` values by count desc (value asc for a
    stable tie-break). Unlike the Postgres path — which samples 500 rows then counts
    within the sample — this counts GLOBALLY, so faceted counts are accurate; there
    is no substring index yet, so a `contains` narrow still scans the whole column
    (Karma territory). Raises on a missing column → the Node router falls back to PG.
    """
    catalog = build_catalog(catalog_config_from_env(warehouse))
    identifier = resolve_existing_identifier(catalog, namespace, dataset_id) or _table_identifier(namespace, dataset_id)
    table = catalog.load_table(identifier)

    if column not in set(table.schema().column_names):
        raise ValueError(f"{identifier} has no column {column!r}")

    arrow = table.scan(selected_fields=(column,)).to_arrow()
    col: Any = arrow.column(column)
    if contains:
        as_str = pc.cast(col, pa.string())
        col = col.filter(pc.match_substring(as_str, contains, ignore_case=True))

    counts = pc.value_counts(col)  # StructArray<values: T, counts: int64>
    values_arr = counts.field("values")
    counts_arr = counts.field("counts")

    out: list[dict[str, Any]] = []
    for i in range(len(counts)):
        v = values_arr[i].as_py()
        if v is None:  # match the PG path, which skips null column values
            continue
        out.append({"value": str(v), "count": int(counts_arr[i].as_py())})

    out.sort(key=lambda r: (-r["count"], r["value"]))
    return out[:limit] if limit is not None else out


async def aggregate_distinct_values(
    namespace: str,
    dataset_id: str,
    column: str,
    contains: str | None = None,
    limit: int | None = None,
    warehouse: str | None = None,
) -> list[dict[str, Any]]:
    """Run the distinct-values aggregation off the event loop (PyIceberg + S3 are
    blocking), mirroring read_dataset_arrow."""
    return await asyncio.to_thread(
        _aggregate_distinct_values, namespace, dataset_id, column, contains, limit, warehouse
    )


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
