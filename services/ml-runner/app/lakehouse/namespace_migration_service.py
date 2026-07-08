"""D3.1 — re-catalog a dataset's native table to its canonical namespace.

The physical-namespace migration ({catalog.slug}.{schema.slug},
docs/architecture/warehouse-object-model.md delta D3). A **pure catalog** operation:
`rename_table` moves the catalog pointer; the data files stay in R2 (a table's
`location` lives in its metadata, independent of the namespace). Paired with the
resilient resolution (D3.0, writer.resolve_existing_identifier), so reads/writes never
404 or FORK across the rename window.

Idempotent (already-at-target → no-op) and dry-run capable. The caller — the Node
driver `scripts/migrate-warehouse-namespace.ts` — computes `target_namespace` from the
PG slugs (`catalogs.slug` + `schemas.slug`), skips datasets with an active chunked
ingest, and stamps `datasets.iceberg_namespace` after a successful rename.
"""

from __future__ import annotations

from typing import Any

from .writer import (
    _ensure_namespace,
    build_catalog,
    catalog_config_from_env,
    catalog_lock,
    native_table_identifier,
    resolve_existing_identifier,
)


def migrate_native_namespace(
    dataset_id: str, target_namespace: str, dry_run: bool = False
) -> dict[str, Any]:
    """Rename a dataset's native table to ``{target_namespace}.ds_<hex>``.

    Returns ``{dataset_id, status, from, to, renamed}`` where ``status`` ∈
    ``{already_at_target, not_found, planned, renamed}``. Serialized on the shared
    catalog session (matches the single-shot writers). Verifies the pointer moved
    before reporting success (fail-loud).
    """
    catalog = build_catalog(catalog_config_from_env())
    target = native_table_identifier(target_namespace, dataset_id)

    with catalog_lock:
        # Idempotent: already at the canonical namespace → no-op.
        if catalog.table_exists(target):
            return {
                "dataset_id": dataset_id, "status": "already_at_target",
                "from": target, "to": target, "renamed": False,
            }

        # Where does it live now? (target absent → legacy 'datasets', per D3.0)
        current = resolve_existing_identifier(catalog, target_namespace, dataset_id)
        if current is None:
            return {
                "dataset_id": dataset_id, "status": "not_found",
                "from": None, "to": target, "renamed": False,
            }

        if dry_run:
            return {
                "dataset_id": dataset_id, "status": "planned",
                "from": current, "to": target, "renamed": False,
            }

        _ensure_namespace(catalog, target_namespace)
        catalog.rename_table(current, target)

        # Verify the pointer moved and the table is loadable at the target.
        if not catalog.table_exists(target):
            raise RuntimeError(
                f"rename verify failed: {target} absent after rename from {current}"
            )
        catalog.load_table(target)

    return {
        "dataset_id": dataset_id, "status": "renamed",
        "from": current, "to": target, "renamed": True,
    }
