"""Register existing SqlCatalog tables into the REST catalog (Stage 0b · P3 · A3).

⚠️ LEGACY / one-shot ya consumido (P2.5). Las 84 tablas ya están en Lakekeeper y
prod corre type='rest'. Este tool es "romper cristal" para re-adoptar y es el ÚNICO
que aún fuerza type='sql' (lo que mantiene viva la rama SqlCatalog de build_catalog).
No es régimen permanente; se elimina al desmantelar el Postgres iceberg_catalog.
Ver docs/INFRA.md.

ADOPTION (Iceberg register-table), not migration: links each table's existing
metadata.json — written by the PyIceberg SqlCatalog — into the Lakekeeper REST
catalog. No data/metadata rewrite.

Also runs a SOAK read: after registering, it loads + scans one table THROUGH the
REST catalog and reports whether the read succeeded. This is the open-question
check — does PyIceberg-via-Lakekeeper read the data files correctly (with the
client-side PyArrow FileIO, metadata-only REST) or get pushed onto a broken
signing path.
"""

from __future__ import annotations

import asyncio
import os
from typing import Any

from .writer import build_catalog, catalog_config_from_env


def _register(
    namespace: str,
    rest_uri: str,
    rest_warehouse: str | None,
    dry_run: bool,
) -> dict[str, Any]:
    # Source = the current SqlCatalog (Postgres-backed metadata, pointing at R2).
    # Force type+uri to SQL/Postgres so this works even when the runtime env is
    # already staged for REST (LAKEHOUSE_CATALOG_TYPE=rest).
    base = catalog_config_from_env()
    base["type"] = "sql"
    base["uri"] = os.environ["LAKEHOUSE_CATALOG_URI"]
    source = build_catalog(base, use_cache=False)

    # Target = the Lakekeeper REST catalog. warehouse = the catalog NAME, not a path.
    rest_cfg = dict(base)
    rest_cfg["type"] = "rest"
    rest_cfg["uri"] = rest_uri
    if rest_warehouse:
        rest_cfg["warehouse"] = rest_warehouse
    target = build_catalog(rest_cfg, use_cache=False)

    try:
        target.create_namespace(namespace)
    except Exception:  # noqa: BLE001 — already-exists is fine
        pass

    results: list[dict[str, Any]] = []
    registered = already = failed = 0
    last_ok_table: str | None = None

    for ident in source.list_tables(namespace):
        name = ident[-1]
        try:
            metadata_location = source.load_table(ident).metadata_location
        except Exception as err:  # noqa: BLE001
            results.append({"table": name, "status": "load_failed", "error": str(err)})
            failed += 1
            continue

        if dry_run:
            results.append({"table": name, "status": "would_register", "metadata_location": metadata_location})
            last_ok_table = last_ok_table or name
            continue

        try:
            target.register_table((namespace, name), metadata_location)
            results.append({"table": name, "status": "registered"})
            registered += 1
            last_ok_table = last_ok_table or name
        except Exception as err:  # noqa: BLE001
            if "already exists" in str(err).lower():
                results.append({"table": name, "status": "already"})
                already += 1
                last_ok_table = last_ok_table or name
            else:
                results.append({"table": name, "status": "failed", "error": str(err)})
                failed += 1

    # SOAK: read one table THROUGH the REST catalog (the real metadata-only check).
    soak: dict[str, Any] = {"ran": False}
    if not dry_run and last_ok_table:
        try:
            table = target.load_table((namespace, last_ok_table))
            arrow = table.scan(limit=1).to_arrow()
            soak = {"ran": True, "ok": True, "table": last_ok_table, "rows": arrow.num_rows}
        except Exception as err:  # noqa: BLE001
            soak = {"ran": True, "ok": False, "table": last_ok_table, "error": f"{type(err).__name__}: {err}"}

    return {
        "namespace": namespace,
        "registered": registered,
        "already": already,
        "failed": failed,
        "soak": soak,
        "results": results,
    }


async def register_all(
    namespace: str,
    rest_uri: str,
    rest_warehouse: str | None = None,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Register all SqlCatalog tables in a namespace into the REST catalog + soak."""
    return await asyncio.to_thread(_register, namespace, rest_uri, rest_warehouse, dry_run)
