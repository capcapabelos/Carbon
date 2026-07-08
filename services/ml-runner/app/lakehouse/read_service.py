"""Iceberg read service (Stage 0b · P1) — read dataset rows from the lakehouse.

Reads an Iceberg table via PyIceberg (reusing the proven build_catalog + scan
path from Stage 0a) and serializes it as NDJSON (for Node consumers) or Arrow
IPC (for Python consumers). Like the writer, this stays a DUMB executor: complex
/semantic columns come back exactly as Stage 0a stored them (JSON strings) — the
CONSUMER decodes them against datasets.schema (lib/types/iceberg-decode.ts in
Node, app/lakehouse/decode.py in Python), the BASE_TYPE source of truth.

Fase 2 (WS3): the table now carries reserved identity columns (__row_index,
__row_id), so this endpoint gains predicate pushdown (row_filter), ordering by
__row_index, and keyset pagination (after_row_index). Ordering/keyset require the
identity columns — a table not yet backfilled (no __row_index) is rejected loudly
so the Node capability gate (WS4) keeps such datasets on Postgres.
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

ROW_INDEX_COL = "__row_index"
ROW_ID_COL = "__row_id"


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


def build_row_filter(
    filters: list[dict[str, Any]] | None,
    after_row_index: int | None,
) -> Any:
    """Compose the AND of all predicate specs + the keyset cursor (if any) into a
    single PyIceberg row_filter. Empty → AlwaysTrue (full scan)."""
    from pyiceberg import expressions as E

    expr: Any = E.AlwaysTrue()
    for p in filters or []:
        expr = E.And(expr, _predicate(p))
    if after_row_index is not None:
        expr = E.And(expr, E.GreaterThan(ROW_INDEX_COL, after_row_index))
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
    after_row_index: int | None = None,
    order_by_row_index: bool = False,
) -> pa.Table:
    catalog = build_catalog(catalog_config_from_env())
    identifier = resolve_existing_identifier(catalog, namespace, dataset_id) or _table_identifier(namespace, dataset_id)
    table = catalog.load_table(identifier)

    have_identity = ROW_INDEX_COL in set(table.schema().column_names)
    keyset = after_row_index is not None
    ordered = order_by_row_index or keyset
    if ordered and not have_identity:
        raise ValueError(
            f"{identifier} has no {ROW_INDEX_COL} (not Fase-2 backfilled) — "
            "ordered/keyset reads require the identity columns"
        )

    # `contains` predicates have no pushdown → refine post-scan. Split them out so
    # build_row_filter only sees pushable ops, and make sure the refined columns
    # survive projection.
    pushable, contains = _split_contains(filters)

    # When specific columns are projected, always carry the identity columns too
    # (cheap, two columns): the consumer needs __row_index for the keyset cursor
    # and may want __row_id; read-client strips them unless includeIdentity.
    selected: tuple[str, ...] = ("*",)
    if columns:
        cols = list(columns)
        if have_identity:
            for c in (ROW_INDEX_COL, ROW_ID_COL):
                if c not in cols:
                    cols.append(c)
        for f in contains:  # keep post-scan-filtered columns in the projection
            if f["column"] not in cols:
                cols.append(f["column"])
        selected = tuple(cols)

    row_filter = build_row_filter(pushable, after_row_index)
    has_contains = bool(contains)

    if ordered:
        # Sort+head AFTER the (file-pruned) scan: the scan `limit` caps the
        # UNORDERED scan, so it can't be used with ordering. Pruning on
        # __row_index (writes land in order → file min/max stats) keeps the scan
        # bounded despite no pushdown LIMIT.
        arrow = table.scan(selected_fields=selected, row_filter=row_filter).to_arrow()
        arrow = _apply_contains(arrow, contains)
        arrow = arrow.sort_by([(ROW_INDEX_COL, "ascending")])
        if limit is not None:
            arrow = arrow.slice(0, limit)
        return arrow

    # Unordered: a scan `limit` can only be pushed when nothing is refined
    # post-scan — otherwise it would cap rows BEFORE the substring filter and
    # under-return. With `contains`, scan unbounded (still predicate/file-pruned),
    # refine, then head.
    scan_limit = None if has_contains else limit
    arrow = table.scan(
        selected_fields=selected, row_filter=row_filter, limit=scan_limit
    ).to_arrow()
    arrow = _apply_contains(arrow, contains)
    if has_contains and limit is not None:
        arrow = arrow.slice(0, limit)
    return arrow


async def read_dataset_arrow(
    namespace: str,
    dataset_id: str,
    columns: list[str] | None = None,
    limit: int | None = None,
    filters: list[dict[str, Any]] | None = None,
    after_row_index: int | None = None,
    order_by_row_index: bool = False,
) -> pa.Table:
    """Read the Iceberg table off the event loop (PyIceberg + S3 are blocking)."""
    return await asyncio.to_thread(
        _read_arrow,
        namespace,
        dataset_id,
        columns,
        limit,
        filters,
        after_row_index,
        order_by_row_index,
    )


def _aggregate_distinct_values(
    namespace: str,
    dataset_id: str,
    column: str,
    contains: str | None,
    limit: int | None,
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
    catalog = build_catalog(catalog_config_from_env())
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
) -> list[dict[str, Any]]:
    """Run the distinct-values aggregation off the event loop (PyIceberg + S3 are
    blocking), mirroring read_dataset_arrow."""
    return await asyncio.to_thread(
        _aggregate_distinct_values, namespace, dataset_id, column, contains, limit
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
