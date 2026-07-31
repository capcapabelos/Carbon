"""Layout de tabla en la creacion nativa.

Verifica que las tablas Iceberg se crean con target-file-size / parquet row-group-size
acotados y reintento de commit. El layout vive en UN chokepoint
-writer._create_native_table- para que no derive entre snapshot / append / upsert.

D-4 - Aqui se verificaba ademas un `SortOrder ASC` declarado sobre __row_index. Esa
declaracion es la que impedia INSERT y UPDATE (la extension Iceberg de DuckDB rehusa
escribir en tablas ordenadas), asi que el test AHORA AFIRMA LO CONTRARIO: que la tabla
se crea SIN sort order. Ver seccion 0 de docs/architecture/legacy-plane-removal.md.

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

    # Solo columnas de negocio: native_fields ya no antepone identidad.
    schema = pa.schema([("id", pa.int64()), ("nombre", pa.string())])
    table = writer._create_native_table(catalog, "ns.ds_x", schema)

    # Write properties (file/row-group size + commit-retry) landed at create time.
    for key, value in writer.TABLE_WRITE_PROPERTIES.items():
        assert table.properties.get(key) == value

    # SIN sort order: es lo que devuelve los verbos de escritura al motor.
    assert len(table.sort_order().fields) == 0

    # Y ninguna columna reservada en el esquema creado.
    assert all(not f.name.startswith("__") for f in table.schema().fields)
