"""Latency bench (Stage 0b · P3a) — SERVER-measured Iceberg scan timing.

This is the gate input. It times the ONLY real-data path — table.scan().to_arrow()
(the S3 GET + Parquet decode in read_service) — and NEVER the metadata-only
snapshot.summary['total-records'] path that verify_service uses (that touches zero
S3 bytes and would false-PASS every reader onto Iceberg, then detonate in
production on the first cold scan).

Why server-side: measuring at the Node read-client folds Vercel→runner WAN +
NDJSON encode + the freshness RPC into the number — none of which is engine
capability. The gate verdict must be the scan_ms emitted here.

Cold mode builds a throwaway, UNCACHED catalog (first-touch metadata + S3 client)
WITHOUT mutating the shared catalog cache, so it never evicts the catalog out from
under concurrent production reads. CAVEAT: this does NOT reset the OS page cache or
Supabase's S3 gateway warmth — true cold fidelity needs a fresh process/container;
the caller must pin that before trusting the cold distribution.
"""

from __future__ import annotations

import asyncio
from time import perf_counter
from typing import Any

from .read_service import _table_identifier
from .writer import build_catalog, catalog_config_from_env


def _selected(columns: list[str] | None) -> tuple[str, ...]:
    return tuple(columns) if columns else ("*",)


def _bench(
    namespace: str,
    dataset_id: str,
    columns: list[str] | None,
    limit: int | None,
    cold: bool,
) -> dict[str, Any]:
    # cold → a throwaway uncached catalog (first-touch metadata + S3 client) that
    # does NOT mutate the shared cache, so concurrent production reads aren't
    # evicted. (OS page cache / S3 gateway warmth still isn't reset — see module
    # docstring; the caller pins true-cold fidelity with a fresh process.)
    t0 = perf_counter()
    catalog = build_catalog(catalog_config_from_env(), use_cache=not cold)
    table = catalog.load_table(_table_identifier(namespace, dataset_id))
    t1 = perf_counter()

    # THE real-data path — S3 GET + Parquet decode. Never snapshot.summary.
    scan = table.scan(selected_fields=_selected(columns), limit=limit)
    arrow = scan.to_arrow()
    t2 = perf_counter()

    snap = table.current_snapshot()
    # Total data files the snapshot plans over — the PRE-prune baseline an index
    # would reduce ('files-pruned-if-indexed' counterfactual). plan_files() ignores
    # the row-level `limit`, so this is the whole-snapshot count, NOT "files
    # actually read" for a limited scan. Untimed (separate plan pass) → never
    # contaminates scan_ms.
    try:
        files_in_snapshot = sum(
            1 for _ in table.scan(selected_fields=_selected(columns)).plan_files()
        )
    except Exception:  # noqa: BLE001
        files_in_snapshot = None

    return {
        "dataset_id": dataset_id,
        "snapshot_id": snap.snapshot_id if snap else None,
        "cold": cold,
        "plan_ms": round((t1 - t0) * 1000, 3),
        "scan_ms": round((t2 - t1) * 1000, 3),  # the gate input
        "num_rows": arrow.num_rows,  # from the real scan, NOT the summary
        "bytes": arrow.nbytes,
        "files_in_snapshot": files_in_snapshot,
    }


async def run_bench(
    namespace: str,
    dataset_id: str,
    columns: list[str] | None = None,
    limit: int | None = None,
    cold: bool = False,
) -> dict[str, Any]:
    """Time a single scan off the event loop (PyIceberg + S3 are blocking)."""
    return await asyncio.to_thread(_bench, namespace, dataset_id, columns, limit, cold)
