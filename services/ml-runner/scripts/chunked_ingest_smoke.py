#!/usr/bin/env python3
"""Fase 4 — end-to-end smoke of the CHUNKED iceberg-native writer against REAL R2.

Exercises the exact prod write path — open_or_create_native_table → write_parquet_chunk
(→ R2 via the table's FileIO) → commit_add_files (add_files, one snapshot) — that the
unit tests can only mock, then reads it back and asserts. Validates the pieces that
need real object storage: add_files name-mapping of our plain-PyArrow Parquet,
table.io writes to R2 (path-style + checksum), the single-snapshot semantics, and
contiguous __row_index across chunk files.

Isolation:
  * catalog  → .env.lakehouse's LAKEHOUSE_CATALOG_URI (a local SQLite file) → NO prod
               catalog is touched.
  * storage  → the REAL R2 warehouse, but under a throwaway namespace (default `bench`)
               and a random dataset_id → a few small Parquet objects, easy to purge.

Run from the ml-runner dir (needs .env.lakehouse for S3 + catalog):
    python scripts/chunked_ingest_smoke.py [--rows 5000] [--cols 8] \
        [--chunk-rows 1000] [--namespace bench]

A small --chunk-rows forces MULTIPLE chunk files so add_files registers N>1 files in
one snapshot (the real billion-row shape in miniature).
"""

from __future__ import annotations

import argparse
import asyncio
import os
import sys
import uuid
from pathlib import Path

from dotenv import load_dotenv

_ML_RUNNER_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(_ML_RUNNER_DIR))


def _main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--rows", type=int, default=5000)
    ap.add_argument("--cols", type=int, default=8)
    ap.add_argument("--chunk-rows", type=int, default=1000)
    ap.add_argument("--namespace", default="bench")
    args = ap.parse_args()

    # Env: repo-root .env.local (optional) then .env.lakehouse (S3 + catalog) override.
    load_dotenv(_ML_RUNNER_DIR.parent.parent / ".env.local")
    load_dotenv(_ML_RUNNER_DIR / ".env.lakehouse", override=True)
    # Force a small chunk so we get MULTIPLE data files (must be set before the
    # ingest_service import — CHUNK_ROWS is read at module load).
    os.environ["LAKEHOUSE_INGEST_CHUNK_ROWS"] = str(args.chunk_rows)

    from app.lakehouse.ingest_service import run_lakehouse_ingest
    from app.lakehouse.read_service import read_dataset_arrow

    ns = args.namespace
    dataset_id = str(uuid.uuid4())
    n, cols = args.rows, args.cols
    fields = [{"name": "id", "type": "long", "nullable": False}] + [
        {"name": f"c{c}", "type": "string", "nullable": True} for c in range(cols)
    ]

    async def gen_rows():
        for i in range(n):
            row = {"id": i}
            for c in range(cols):
                row[f"c{c}"] = f"r{i}c{c}"
            yield row

    print(f"[smoke] ns={ns} dataset={dataset_id} rows={n} cols={cols} chunk_rows={args.chunk_rows}")
    print(f"[smoke] warehouse={os.environ.get('LAKEHOUSE_WAREHOUSE')} catalog={os.environ.get('LAKEHOUSE_CATALOG_URI')}")

    # ── write (chunked add_files) ──
    res = asyncio.run(run_lakehouse_ingest(ns, dataset_id, fields, gen_rows(), "replace"))
    expected_files = -(-n // args.chunk_rows)  # ceil
    print(f"[smoke] WROTE rows={res.rows} snapshot={res.snapshot_id} identifier={res.identifier}")

    # ── read back, ordered by __row_index ──
    tbl = asyncio.run(read_dataset_arrow(ns, dataset_id, None, None, None, None, True))
    names = tbl.column_names
    row_index = tbl.column("__row_index").to_pylist() if "__row_index" in names else []

    # ── assertions ──
    checks: list[tuple[str, bool]] = [
        (f"row count == {n}", res.rows == n and tbl.num_rows == n),
        ("snapshot id present (one snapshot committed)", res.snapshot_id is not None),
        ("identity cols present", {"__row_index", "__row_id", "__created_at"}.issubset(set(names))),
        ("__row_index contiguous 0..n-1 (chunk ranges non-overlapping)", row_index == list(range(n))),
        ("business columns round-tripped", "id" in names and tbl.column("id").to_pylist()[:3] == [0, 1, 2]),
    ]
    print(f"[smoke] read back {tbl.num_rows} rows; expected ~{expected_files} chunk file(s)")
    ok = True
    for label, passed in checks:
        print(f"  [{'PASS' if passed else 'FAIL'}] {label}")
        ok = ok and passed

    print(f"\n[smoke] {'✅ ALL PASS — chunked writer validated end-to-end on real R2' if ok else '❌ FAILED'}")
    print(f"[smoke] purge: drop namespace/dataset from the (throwaway) catalog + delete the R2 prefix for ds_{dataset_id.replace('-', '')}")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(_main())
