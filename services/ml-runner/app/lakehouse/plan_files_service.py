"""POST /lakehouse/plan-files — resolve a dataset to its snapshot's data-file paths.

The **catalog binding for the Karma engine** (native SQL over Iceberg). PyIceberg does
the metadata mechanics (load the table via the SqlCatalog, plan the current snapshot's
data files); we hand back ONLY the object-store paths of those files + the snapshot id.
Karma then reads those Parquet files itself from R2 with its own zone-map/bloom pruning —
so the heavy scan is Karma's, the metadata is the catalog's. This is the Rust-engine
sibling of `/lakehouse/read` (which reads rows server-side); here only *paths* cross the
boundary, mirroring the Karma <-> lakehouse I/O contract
(docs/runbooks/karma-lakehouse-io-contract.md).
"""

from __future__ import annotations

import asyncio
from typing import Any


def _table_identifier(namespace: str, dataset_id: str) -> str:
    # Same coordinate the rest of the lakehouse uses: datasets.ds_<uuid-no-dashes>.
    return f"{namespace}.ds_{dataset_id.replace('-', '')}"


def _files_from_table(table: Any, namespace: str, dataset_id: str) -> dict[str, Any]:
    """Pure (duck-typed) extraction of the current snapshot's data-file paths from a
    loaded table — no catalog / pyiceberg import, so it is unit-testable with a fake
    table. `plan_files()` yields the whole current snapshot's data files (column
    projection is a within-file concern Karma handles; we return every file)."""
    snap = table.current_snapshot()
    if snap is None:
        return {"dataset_id": dataset_id, "namespace": namespace, "snapshot_id": None, "files": []}
    files = [task.file.file_path for task in table.scan().plan_files()]
    return {
        "dataset_id": dataset_id,
        "namespace": namespace,
        "snapshot_id": snap.snapshot_id,
        "files": files,
    }


def _plan_files(namespace: str, dataset_id: str) -> dict[str, Any]:
    # Lazy import so this module (and its pure helper above) can be imported without
    # pyiceberg present — keeps the unit test infra-free.
    from .writer import build_catalog, catalog_config_from_env

    catalog = build_catalog(catalog_config_from_env())
    table = catalog.load_table(_table_identifier(namespace, dataset_id))
    return _files_from_table(table, namespace, dataset_id)


async def plan_files(namespace: str, dataset_id: str) -> dict[str, Any]:
    """Resolve a dataset's current-snapshot data-file paths off the event loop
    (PyIceberg + the catalog are blocking)."""
    return await asyncio.to_thread(_plan_files, namespace, dataset_id)
