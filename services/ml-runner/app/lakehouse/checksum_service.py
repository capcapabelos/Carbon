"""Stage 0c · P2d — content checksum parity (Postgres vs Iceberg).

The gate for the P3 cutover: proves the lakehouse holds the SAME VALUES as
Postgres, not just the same row count.

Two design choices make this robust:

  1. Computed ENTIRELY in Python on BOTH sides — so canonicalization is identical
     by construction (no TS/Py drift, the load-bearing risk of a value checksum).
     The PG side replays coerce_value (the EXACT write transform), so for an
     unchanged dataset its per-row payload equals what Iceberg physically holds.

  2. Order-INDEPENDENT: a modular sum of per-row hashes + a row count. The Stage-0a
     mirror discards row_index, so there is no common order to hash by; a
     commutative combine sidesteps that. row_index itself is excluded from the
     digest (compare the business payload), so the digest is identical whether the
     table is a mirror (no row_index) or iceberg-native (has row_index).

Collision caveat: a modular sum can in principle collide (e.g. two rows swapping a
value), so it is a parity DETECTOR, not a cryptographic proof — acceptable, and
paired with the exact row-count check.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
from typing import Any, Iterable
from uuid import UUID

from .read_service import _json_default, _read_arrow
from .types import coerce_value
from .writer import arrow_schema_from_fields, build_arrow_table

_MOD = 1 << 64


def _row_hash(coerced: dict[str, Any], cols: list[str]) -> int:
    """64-bit hash of one row's business columns in a canonical form.

    sort_keys + the shared _json_default scalar normalization (datetime→isoformat,
    Decimal→str, bytes→base64) make the string identical for equal values on both
    sides. Complex types are already JSON strings (coerce_value serialized them),
    so they hash identically too.
    """
    payload = json.dumps(
        {c: coerced.get(c) for c in cols},
        sort_keys=True,
        ensure_ascii=False,
        default=_json_default,
    )
    return int.from_bytes(hashlib.sha256(payload.encode("utf-8")).digest()[:8], "big")


def digest_rows(rows: Iterable[dict[str, Any]], cols: list[str]) -> tuple[int, int]:
    """Order-independent (digest, count) over already-coerced row dicts."""
    total = 0
    count = 0
    for row in rows:
        total = (total + _row_hash(row, cols)) % _MOD
        count += 1
    return total, count


def _iceberg_digest(namespace: str, dataset_id: str, cols: list[str]) -> tuple[int, int]:
    # Project to the business columns only — ignores row_index uniformly across
    # mirror and iceberg-native tables. Scanned values are already coerced types.
    table, _snapshot = _read_arrow(namespace, dataset_id, cols, None)

    def _iter() -> Iterable[dict[str, Any]]:
        for batch in table.to_batches():
            yield from batch.to_pylist()

    return digest_rows(_iter(), cols)


def _digest_buffers(buffers: dict[str, list[Any]], fields: list[dict[str, Any]]) -> tuple[int, int]:
    """Route the coerced PG buffers through the SAME Arrow pipeline the writer uses
    (build_arrow_table → to_pylist), so the PG digest reflects the identical
    storage normalization Iceberg applied — float32 precision, decimal scale,
    timestamp truncation. Otherwise a lossy/normalizing type mapping would make a
    faithful write look like a mismatch."""
    cols = [f["name"] for f in fields]
    arrow_schema = arrow_schema_from_fields(fields)
    table = build_arrow_table(buffers, fields, arrow_schema)

    def _iter() -> Iterable[dict[str, Any]]:
        for batch in table.to_batches():
            yield from batch.to_pylist()

    return digest_rows(_iter(), cols)


async def _pg_digest(pg: Any, ds_uuid: UUID, fields: list[dict[str, Any]]) -> tuple[int, int]:
    # Collect coerced columns (async cursor), then build + digest off the event loop
    # (PyArrow is blocking) — mirrors the writer's own buffer→Arrow path exactly.
    buffers: dict[str, list[Any]] = {f["name"]: [] for f in fields}
    async for row in pg.open_dataset_cursor(ds_uuid):
        data = row.get("data") or {}
        for f in fields:
            buffers[f["name"]].append(coerce_value(data.get(f["name"]), f["type"]))
    return await asyncio.to_thread(_digest_buffers, buffers, fields)


async def compute_checksum(
    pg: Any, namespace: str, dataset_id: str, fields: list[dict[str, Any]]
) -> dict[str, Any]:
    """Compare PG vs Iceberg content for one dataset. Digests are returned as
    strings (a 64-bit int is not JS-safe). match = digests AND row counts agree."""
    cols = [f["name"] for f in fields]
    # Iceberg side is sync (PyIceberg) — off the event loop.
    ice_total, ice_rows = await asyncio.to_thread(_iceberg_digest, namespace, dataset_id, cols)
    pg_total, pg_rows = await _pg_digest(pg, UUID(dataset_id), fields)
    return {
        "dataset_id": dataset_id,
        "pg_digest": str(pg_total),
        "iceberg_digest": str(ice_total),
        "pg_rows": pg_rows,
        "iceberg_rows": ice_rows,
        "match": pg_total == ice_total and pg_rows == ice_rows,
    }
