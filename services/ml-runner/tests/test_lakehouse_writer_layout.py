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


def test_row_index_sort_order_targets_field_one():
    """__row_index is column 0 → Iceberg field-id 1 on a fresh table."""
    so = writer._row_index_sort_order()
    assert len(so.fields) == 1
    assert so.fields[0].source_id == 1


def test_create_native_table_applies_layout():
    captured: dict = {}

    class FakeCatalog:
        def create_table(self, identifier, schema, sort_order, properties):
            captured["identifier"] = identifier
            captured["schema"] = schema
            captured["sort_order"] = sort_order
            captured["properties"] = properties
            return "TABLE"

    # __row_index leads, as native_fields guarantees for every native/mirror write.
    schema = pa.schema(
        [
            ("__row_index", pa.int64()),
            ("__row_id", pa.string()),
            ("id", pa.int64()),
        ]
    )
    out = writer._create_native_table(FakeCatalog(), "datasets.ds_x", schema)

    assert out == "TABLE"
    assert captured["properties"] == writer.TABLE_WRITE_PROPERTIES
    assert captured["sort_order"].fields[0].source_id == 1
