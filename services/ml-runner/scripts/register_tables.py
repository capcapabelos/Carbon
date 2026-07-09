"""Register Stage 0a Iceberg tables into a Lakekeeper REST catalog (Stage 0b · P3 · A3).

⚠️ LEGACY / one-shot ya consumido (P2.5) — CLI hermano de register_service.py. Las
84 tablas ya están en Lakekeeper; prod corre type='rest'. Break-glass para re-adoptar;
único (con register_service) que fuerza type='sql'. Ver docs/INFRA.md.

ADOPTION, not migration: links the metadata.json files the SqlCatalog already wrote
into the REST catalog via the Iceberg register-table op — no data/metadata rewrite,
no file copy. Iceberg table identity is a single metadata pointer; this just points
the REST catalog at the existing one.

Run this DURING the coexist window, BEFORE flipping LAKEHOUSE_CATALOG_TYPE=rest —
i.e. while LAKEHOUSE_CATALOG_URI is still the Postgres DSN (the SqlCatalog source).
The REST target comes from LAKEHOUSE_REST_URI (+ the same LAKEHOUSE_CATALOG_* auth
env the runtime will use). After this succeeds, do the writer-first single-owner
cutover (set LAKEHOUSE_CATALOG_TYPE=rest on the writer only, soak, verify, then
readers) — never let both catalogs accept commits to the same table.

USAGE (inside ml-runner, python:3.12, cwd = services/ml-runner):
  LAKEHOUSE_REST_URI=https://lakekeeper.example/catalog \\
    python -m scripts.register_tables [--namespace datasets] [--dry-run]
"""

from __future__ import annotations

import argparse
import os
import sys

from app.lakehouse.writer import build_catalog, catalog_config_from_env


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--namespace", default=os.environ.get("LAKEHOUSE_NAMESPACE", "datasets"))
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    rest_uri = os.environ.get("LAKEHOUSE_REST_URI")
    if not rest_uri:
        print("LAKEHOUSE_REST_URI not set (the Lakekeeper /catalog endpoint)")
        sys.exit(1)

    # Source = the current SqlCatalog (the Postgres-backed metadata store). Force
    # 'sql' regardless of LAKEHOUSE_CATALOG_TYPE so this works whether run before or
    # after the env is staged for the flip.
    base = catalog_config_from_env()
    base["type"] = "sql"
    base["uri"] = os.environ["LAKEHOUSE_CATALOG_URI"]
    source = build_catalog(base, use_cache=False)

    # Target = the Lakekeeper REST catalog over the SAME warehouse, with the same
    # client-side PyArrow FileIO (metadata-only REST).
    rest_cfg = dict(base)
    rest_cfg["type"] = "rest"
    rest_cfg["uri"] = rest_uri
    rest_wh = os.environ.get("LAKEHOUSE_REST_WAREHOUSE")
    if rest_wh:
        rest_cfg["warehouse"] = rest_wh  # REST warehouse = catalog name, not s3 path
    for env_key, prop in (
        ("LAKEHOUSE_CATALOG_TOKEN", "token"),
        ("LAKEHOUSE_CATALOG_CREDENTIAL", "credential"),
        ("LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI", "oauth2-server-uri"),
        ("LAKEHOUSE_CATALOG_SCOPE", "scope"),
    ):
        val = os.environ.get(env_key)
        if val:
            rest_cfg[prop] = val
    target = build_catalog(rest_cfg, use_cache=False)

    # Ensure the namespace exists on the REST side.
    try:
        target.create_namespace(args.namespace)
    except Exception as err:  # noqa: BLE001
        if "already exists" not in str(err).lower():
            print(f"(create_namespace non-fatal: {err})")

    identifiers = source.list_tables(args.namespace)
    print(f"[register] {len(identifiers)} table(s) in namespace '{args.namespace}'")

    registered = already = failed = 0
    for ident in identifiers:
        name = ident[-1]
        try:
            tbl = source.load_table(ident)
            metadata_location = tbl.metadata_location
        except Exception as err:  # noqa: BLE001
            print(f"  ✗ {name}: load failed: {err}")
            failed += 1
            continue

        if args.dry_run:
            print(f"  would register {args.namespace}.{name} → {metadata_location}")
            continue

        try:
            target.register_table((args.namespace, name), metadata_location)
            print(f"  ✓ registered {name}")
            registered += 1
        except Exception as err:  # noqa: BLE001
            if "already exists" in str(err).lower():
                print(f"  = {name} already registered")
                already += 1
            else:
                print(f"  ✗ {name}: {err}")
                failed += 1

    print(f"[register] done: registered={registered} already={already} failed={failed}")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
