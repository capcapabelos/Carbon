"""Shadow verification (Phase 3) — Iceberg snapshot row count vs Postgres.

Reads the actual Iceberg tables (via the catalog) and compares their row count
to the live Postgres `dataset_rows` count, per dataset. Proves the lakehouse
holds the data, not just that the worker claimed it did.
"""

from __future__ import annotations

import asyncio
from typing import Any
from uuid import UUID

from .writer import build_catalog, catalog_config_from_env


def _iceberg_count(table: Any) -> int:
    """Row count from the snapshot summary (metadata-only) when available,
    else a full scan as a fallback.

    NB: `total-records` is exact for Stage 0a (every publish is a full
    OVERWRITE). When Stage 0b introduces append / merge-on-read with delete
    files, re-validate against the scan fallback — delete files can make
    total-records drift from the visible row count."""
    snap = table.current_snapshot()
    if snap is None:
        return 0
    props = getattr(snap.summary, "additional_properties", None) or {}
    if "total-records" in props:
        try:
            return int(props["total-records"])
        except (TypeError, ValueError):
            pass
    return table.scan().to_arrow().num_rows


def _iceberg_counts(namespace: str, dataset_ids: list[str] | None) -> list[dict[str, Any]]:
    catalog = build_catalog(catalog_config_from_env())

    if dataset_ids is None:
        hexids = [
            ident[-1][len("ds_"):]
            for ident in catalog.list_tables(namespace)
            if ident[-1].startswith("ds_")
        ]
    else:
        hexids = [d.replace("-", "") for d in dataset_ids]

    out: list[dict[str, Any]] = []
    for hexid in hexids:
        identifier = f"{namespace}.ds_{hexid}"
        rec: dict[str, Any] = {"hexid": hexid, "table": identifier}
        try:
            table = catalog.load_table(identifier)
            rec["iceberg_rows"] = _iceberg_count(table)
            snap = table.current_snapshot()
            rec["snapshot_id"] = snap.snapshot_id if snap else None
        except Exception as err:  # noqa: BLE001
            rec["error"] = f"{type(err).__name__}: {err}"
        out.append(rec)
    return out


async def _pg_count(pg: Any, ds_uuid: UUID) -> int:
    async with pg.pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "SELECT count(*) FROM public.dataset_rows WHERE dataset_id = %s",
                (ds_uuid,),
            )
            row = await cur.fetchone()
    return int(row[0]) if row else 0


async def verify_datasets(
    pg: Any, namespace: str, dataset_ids: list[str] | None
) -> dict[str, Any]:
    # Iceberg side is sync (PyIceberg) — off the event loop.
    counts = await asyncio.to_thread(_iceberg_counts, namespace, dataset_ids)

    results: list[dict[str, Any]] = []
    for rec in counts:
        if "error" not in rec and rec.get("hexid"):
            try:
                pg_rows = await _pg_count(pg, UUID(rec["hexid"]))
                rec["pg_rows"] = pg_rows
                rec["match"] = rec.get("iceberg_rows") == pg_rows
            except Exception as err:  # noqa: BLE001
                rec["pg_error"] = f"{type(err).__name__}: {err}"
        rec.pop("hexid", None)
        results.append(rec)

    checked = [r for r in results if "match" in r]
    return {
        "datasets": len(results),
        "matched": sum(1 for r in checked if r["match"]),
        "mismatched": sum(1 for r in checked if not r["match"]),
        "all_match": bool(checked) and all(r["match"] for r in checked),
        "results": results,
    }
