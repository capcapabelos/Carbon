"""Fase 4 · step 1 — Karma-friendly table layout on native table creation.

Verifies that native/mirror Iceberg tables are created with a declared SortOrder on
__row_index plus bounded target-file-size / parquet row-group-size (so a cold scan
reads a small, prunable set of files and any engine can trust __row_index min/max
pruning). The layout lives in ONE chokepoint — writer._create_native_table — so it
cannot drift between the snapshot / append / upsert paths.

Needs pyiceberg (for SortOrder/SortField); skipped where it isn't installed locally
(CI has it).
"""

from __future__ import annotations

import pytest

try:
    import pyarrow as pa

    import pyiceberg  # noqa: F401 — presence gate for SortOrder construction

    from app.lakehouse import writer

    _HAVE_DEPS = True
except Exception:  # noqa: BLE001 — pyarrow/pyiceberg not built locally
    _HAVE_DEPS = False

pytestmark = pytest.mark.skipif(
    not _HAVE_DEPS, reason="pyarrow/pyiceberg not installed locally"
)


def test_write_properties_bound_file_and_rowgroup_size():
    props = writer.TABLE_WRITE_PROPERTIES
    assert props["write.target-file-size-bytes"] == str(writer.TARGET_FILE_SIZE_BYTES)
    assert props["write.parquet.row-group-size-bytes"] == str(writer.ROW_GROUP_SIZE_BYTES)
    # sane, non-zero defaults (256 MiB file / 128 MiB row group unless overridden).
    assert writer.TARGET_FILE_SIZE_BYTES > 0
    assert writer.ROW_GROUP_SIZE_BYTES > 0
    # G4 — commit-conflict retry is declared on the table (≥1 retry).
    assert int(props["commit.retry.num-retries"]) >= 1


def test_create_native_table_applies_layout(tmp_path):
    """REAL create against a scratch SqlCatalog (sqlite + file:// warehouse) — the mock
    version hid a bug where passing sort_order to create_table with a pyarrow schema
    raises "Could not find in old schema" on pyiceberg 0.11.1. This exercises the actual
    create + update_sort_order path."""
    from pyiceberg.catalog.sql import SqlCatalog

    catalog = SqlCatalog(
        "test",
        uri=f"sqlite:///{tmp_path}/catalog.db",
        warehouse=f"file://{tmp_path}/wh",
    )
    catalog.create_namespace("ns")

    # __row_index leads, as native_fields guarantees for every native/mirror write.
    schema = pa.schema(
        [
            ("__row_index", pa.int64()),
            ("__row_id", pa.string()),
            ("__created_at", pa.timestamp("us", tz="UTC")),
            ("id", pa.int64()),
        ]
    )
    table = writer._create_native_table(catalog, "ns.ds_x", schema)

    # Write properties (file/row-group size + commit-retry) landed at create time.
    for key, value in writer.TABLE_WRITE_PROPERTIES.items():
        assert table.properties.get(key) == value

    # SortOrder ASC on __row_index, resolved by name to the real field id.
    sort_order = table.sort_order()
    assert len(sort_order.fields) == 1
    row_index_id = table.schema().find_field("__row_index").field_id
    assert sort_order.fields[0].source_id == row_index_id
