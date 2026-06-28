#!/usr/bin/env python3
"""Stage 0a — Phase 0 Iceberg spike.

Proves the end-to-end loop on ONE real dataset:

    Postgres dataset_rows  →  PyIceberg overwrite  →  Iceberg table on
    Supabase S3  →  read back with PyIceberg AND DuckDB  →  compare counts.

Run from the ml-runner dir:

    python scripts/iceberg_spike.py        # lists candidate datasets if
                                           # LAKEHOUSE_SPIKE_DATASET_ID is unset

Config:
  * S3 / warehouse / catalog  → services/ml-runner/.env.lakehouse
  * Postgres DSN              → auto-resolved from the repo-root .env.local
                               (prefers DATABASE_URL_DIRECT, session mode)
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

import psycopg
from dotenv import load_dotenv
from psycopg.rows import dict_row

# Make `app` importable when run as a plain script.
_ML_RUNNER_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(_ML_RUNNER_DIR))

from app.lakehouse.writer import build_catalog, fetch_schema, sync_dataset  # noqa: E402

# DSN env vars to try, in order. DIRECT first: server-side named cursors
# need session mode; the pooler (6543) is transaction mode and would fail.
_DSN_VARS = (
    "LAKEHOUSE_PG_DSN",
    "DATABASE_URL_DIRECT",
    "SUPABASE_DB_URL",
    "DATABASE_URL_READER",
    "DATABASE_URL_POOLER",
)


def _load_env() -> None:
    # Repo root .env.local carries the DB DSN; .env.lakehouse carries S3.
    repo_root = _ML_RUNNER_DIR.parent.parent
    load_dotenv(repo_root / ".env.local")
    load_dotenv(_ML_RUNNER_DIR / ".env.lakehouse", override=True)


def _resolve_dsn() -> str:
    for var in _DSN_VARS:
        val = os.environ.get(var, "").strip()
        if val:
            print(f"  using DSN from {var}")
            return val
    sys.exit(
        "✗ no Postgres DSN found. Expected one of "
        f"{', '.join(_DSN_VARS)} in .env.local / .env.lakehouse."
    )


def _require(name: str) -> str:
    val = os.environ.get(name, "").strip()
    if not val:
        sys.exit(f"✗ missing required env var: {name} (set it in .env.lakehouse)")
    return val


def list_candidates(conn: psycopg.Connection) -> None:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            SELECT id, name, row_count, column_count, schema
              FROM public.datasets
             WHERE status = 'active' AND row_count BETWEEN 50 AND 500000
             ORDER BY row_count DESC
             LIMIT 25
            """
        )
        rows = cur.fetchall()

    if not rows:
        print("\nNo active datasets with 50..500k rows. Widen the filter or check the DB.")
        return

    print("\nCandidate datasets (active, 50..500k rows):\n")
    print(f"  {'rows':>8}  {'cols':>4}  {'id':36}  name  [types]")
    print(f"  {'-'*8}  {'-'*4}  {'-'*36}  {'-'*30}")
    for r in rows:
        schema = r["schema"] or []
        types = sorted({c.get("type") for c in schema if isinstance(c, dict) and c.get("type")})
        ncols = r["column_count"] or len(schema)
        print(
            f"  {r['row_count']:>8}  {ncols:>4}  {str(r['id']):36}  "
            f"{r['name']}  [{', '.join(types)}]"
        )


def main() -> int:
    _load_env()

    print("→ resolving Postgres DSN …")
    dsn = _resolve_dsn()
    dataset_id = os.environ.get("LAKEHOUSE_SPIKE_DATASET_ID", "").strip()

    with psycopg.connect(dsn) as conn:
        if not dataset_id:
            print("→ no LAKEHOUSE_SPIKE_DATASET_ID set — listing candidates …")
            list_candidates(conn)
            print(
                "\nPick one id above, set LAKEHOUSE_SPIKE_DATASET_ID in "
                ".env.lakehouse, then re-run."
            )
            return 0

        print(f"→ reading dataset {dataset_id} …")
        cols = fetch_schema(conn, dataset_id)
        print(f"  schema: {len(cols)} columns → {[c['name'] for c in cols]}")

        with conn.cursor() as cur:
            cur.execute(
                "SELECT count(*)::bigint FROM public.dataset_rows WHERE dataset_id = %s",
                (dataset_id,),
            )
            pg_count = cur.fetchone()[0]
        print(f"  Postgres row count: {pg_count:,}")

        catalog = build_catalog(
            {
                "uri": _require("LAKEHOUSE_CATALOG_URI"),
                "warehouse": _require("LAKEHOUSE_WAREHOUSE"),
                "s3.endpoint": _require("LAKEHOUSE_S3_ENDPOINT"),
                "s3.access-key-id": _require("LAKEHOUSE_S3_ACCESS_KEY_ID"),
                "s3.secret-access-key": _require("LAKEHOUSE_S3_SECRET_ACCESS_KEY"),
                "s3.region": os.environ.get("LAKEHOUSE_S3_REGION", "us-east-1"),
            }
        )
        namespace = os.environ.get("LAKEHOUSE_NAMESPACE", "datasets")

        print("→ writing Iceberg snapshot (overwrite) …")
        result = sync_dataset(conn, catalog, namespace, dataset_id)
        print(f"  table:    {result.identifier}")
        print(f"  location: {result.location}")
        print(f"  snapshot: {result.snapshot_id}")
        print(f"  rows written: {result.rows:,}")

    # ── Read-back #1: PyIceberg ──
    print("→ read-back via PyIceberg …")
    table = catalog.load_table(result.identifier)
    ice_count = table.scan().to_arrow().num_rows
    print(f"  PyIceberg scan count: {ice_count:,}")

    # ── Read-back #2: DuckDB (independent engine; non-fatal if it can't
    #    reach the custom S3 endpoint — a known quirk we de-risk here,
    #    not a blocker for the core proof). ──
    duck_count: object
    try:
        import duckdb

        con = duckdb.connect()
        con.execute("INSTALL iceberg; LOAD iceberg;")
        con.execute("INSTALL httpfs; LOAD httpfs;")
        con.execute(
            "CREATE SECRET supabase (TYPE S3, KEY_ID ?, SECRET ?, ENDPOINT ?, "
            "REGION ?, URL_STYLE 'path', USE_SSL true);",
            [
                os.environ["LAKEHOUSE_S3_ACCESS_KEY_ID"],
                os.environ["LAKEHOUSE_S3_SECRET_ACCESS_KEY"],
                os.environ["LAKEHOUSE_S3_ENDPOINT"].replace("https://", ""),
                os.environ.get("LAKEHOUSE_S3_REGION", "us-east-1"),
            ],
        )
        duck_count = con.execute(
            "SELECT count(*) FROM iceberg_scan(?)", [table.metadata_location]
        ).fetchone()[0]
        print(f"  DuckDB iceberg_scan count: {duck_count:,}")
    except Exception as err:  # noqa: BLE001 — second-engine check is best-effort
        duck_count = f"skipped ({type(err).__name__}: {err})"
        print(f"  DuckDB read-back {duck_count}")

    # ── Verdict ──
    ok = pg_count == result.rows == ice_count
    print("\n" + ("✓ PASS" if ok else "✗ FAIL"))
    print(
        f"  Postgres={pg_count:,}  written={result.rows:,}  "
        f"PyIceberg={ice_count:,}  DuckDB={duck_count}"
    )
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
