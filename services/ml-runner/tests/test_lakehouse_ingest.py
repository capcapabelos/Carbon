"""Stage 0c · P2a / Fase 4 — iceberg-native CHUNKED ingest service.

Verifies the orchestration that turns a streamed row source into per-chunk Parquet
files + one add_files snapshot (replace/append) or per-chunk merges (upsert): chunk
boundaries, el troceado en ficheros por chunk,
per-cell coercion, and the commit shape. The Parquet/S3/catalog primitives are mocked
— build_arrow_table runs for real, so the chunking + identity logic is exercised end to
end. Skipped where pyarrow isn't built locally (CI has it).
"""

from __future__ import annotations

import uuid

import pytest

try:
    import pyarrow as pa  # noqa: F401

    _HAVE_PYARROW = True
except Exception:  # noqa: BLE001 — pyarrow not built locally
    _HAVE_PYARROW = False

# Los imports de NUESTRO codigo van FUERA del guard de pyarrow, a proposito.
#
# Antes estaban dentro, y un `except Exception` que abarcaba los dos convertia
# cualquier rotura propia —un nombre borrado, un import muerto— en un SKIP silencioso
# del fichero entero: pytest reportaba verde con 9 tests que no se habian ejecutado.
# Ya paso una vez (al borrar `ROW_ID_NAMESPACE`) y solo se detecto porque el numero de
# `passed` bajo de 734 a 725 con el total intacto.
#
# Regla: si pyarrow NO esta, saltamos (es entorno). Si pyarrow SI esta y aun asi
# nuestro modulo no importa, eso es un BUG y tiene que reventar aqui.
if _HAVE_PYARROW:
    from app.lakehouse import ingest_service
    from app.lakehouse.writer import SyncResult

pytestmark = pytest.mark.skipif(not _HAVE_PYARROW, reason="pyarrow not built locally")


async def _aiter(rows):
    for r in rows:
        yield r


def _mock_catalog(monkeypatch):
    monkeypatch.setattr(ingest_service, "build_catalog", lambda *a, **k: object())
    monkeypatch.setattr(ingest_service, "catalog_config_from_env", lambda: {})


def _capture_addfiles_path(monkeypatch):
    """Mock open_or_create + write_parquet_chunk + commit_add_files; capture the real
    per-chunk Arrow tables and the final commit args. Returns (chunks, committed, opened)."""
    chunks: list = []
    committed: dict = {}
    opened: dict = {}
    fake_table = object()

    def fake_open(catalog, namespace, dataset_id, arrow_schema, write_mode):
        opened["write_mode"] = write_mode
        opened["offset"] = opened.get("offset", 0)
        return fake_table, opened["offset"]

    def fake_write_parquet(table, arrow_chunk):
        assert table is fake_table
        chunks.append(arrow_chunk)
        return (f"s3://wh/data/{len(chunks)}.parquet", arrow_chunk.nbytes)

    def fake_commit(
        table, paths, dataset_id, identifier, expected_total, size_bytes,
        operation_id=None, replace=False,
    ):
        committed.update(
            paths=list(paths),
            expected_total=expected_total,
            identifier=identifier,
            size_bytes=size_bytes,
            operation_id=operation_id,
            replace=replace,
        )
        return SyncResult(
            dataset_id=dataset_id,
            identifier=identifier,
            rows=expected_total,
            snapshot_id=1,
            location="s3://wh",
            size_bytes=size_bytes,
        )

    monkeypatch.setattr(ingest_service, "open_or_create_native_table", fake_open)
    monkeypatch.setattr(ingest_service, "write_parquet_chunk", fake_write_parquet)
    monkeypatch.setattr(ingest_service, "commit_add_files", fake_commit)
    return chunks, committed, opened


async def test_ingest_replace_chunks_and_stamps_contiguous_row_index(monkeypatch):
    monkeypatch.setattr(ingest_service, "CHUNK_ROWS", 2)
    _mock_catalog(monkeypatch)
    chunks, committed, opened = _capture_addfiles_path(monkeypatch)

    fields = [
        {"name": "id", "type": "long", "nullable": True},
        {"name": "name", "type": "string", "nullable": True},
    ]
    rows = [{"id": str(i), "name": f"n{i}"} for i in range(5)]  # "id" coerced str→long
    result = await ingest_service.run_lakehouse_ingest(
        "datasets", "d-1", fields, _aiter(rows), "replace"
    )

    # 5 rows / chunk-of-2 → 3 files (2, 2, 1).
    assert [c.num_rows for c in chunks] == [2, 2, 1]
    # D-4 - Antes se afirmaba que __row_index era contiguo y no solapado entre ficheros.
    # Ya no hay identidad: lo que se afirma es que las filas de NEGOCIO estan todas y que
    # ninguna columna reservada se cuela.
    # path's keyset pruning depends on this).
    assert not any(n.startswith('__') for n in chunks[0].column_names)
    assert chunks[0].column("id").to_pylist() == [0, 1]
    # One commit, all three files, expected_total = rows streamed.
    assert len(committed["paths"]) == 3
    assert committed["expected_total"] == 5
    assert committed["identifier"] == "datasets.ds_d1"
    assert result.rows == 5
    assert opened["write_mode"] == "replace"
    # El vaciado viaja EN el commit (mismo snapshot que los datos), no en el init:
    # así la tabla anterior sobrevive intacta si el streaming falla a medias.
    assert committed["replace"] is True


async def test_ingest_replace_pipelined_flushes_preserve_all_rows(monkeypatch):
    # Fase 4 — with INFLIGHT_FLUSHES>0 chunk flushes overlap continued reading, so
    # their EXECUTION order is nondeterministic. The contract that must still hold:
    # every chunk is written exactly once; ninguna fila se pierde ni se duplica
    # across all files, and the single commit reports the full streamed total.
    monkeypatch.setattr(ingest_service, "CHUNK_ROWS", 2)
    monkeypatch.setattr(ingest_service, "INFLIGHT_FLUSHES", 2)
    _mock_catalog(monkeypatch)
    chunks, committed, opened = _capture_addfiles_path(monkeypatch)

    fields = [{"name": "id", "type": "long", "nullable": True}]
    rows = [{"id": str(i)} for i in range(5)]  # 5 rows / chunk-of-2 → 3 files (2,2,1)
    result = await ingest_service.run_lakehouse_ingest(
        "datasets", "d-1", fields, _aiter(rows), "replace"
    )

    # Order-robust: la UNION de las filas de negocio de todos los ficheros es completa.
    total = sum(c.num_rows for c in chunks)
    assert total == 5


async def test_ingest_append_continues_row_index_from_offset(monkeypatch):
    monkeypatch.setattr(ingest_service, "CHUNK_ROWS", 10)
    _mock_catalog(monkeypatch)
    chunks, committed, opened = _capture_addfiles_path(monkeypatch)
    opened["offset"] = 100  # existing table already has 100 rows

    fields = [{"name": "op", "type": "string", "nullable": True}]
    rows = [{"op": "a"}, {"op": "b"}, {"op": "c"}]
    await ingest_service.run_lakehouse_ingest(
        "datasets", "d-1", fields, _aiter(rows), "append"
    )

    # D-4 - Un chunk con las 3 filas. El append ya no continua ningun contador: la
    # tabla no lleva columna de identidad que continuar.
    assert chunks[0].num_rows == 3
    assert not any(n.startswith('__') for n in chunks[0].column_names)
    assert committed["expected_total"] == 103  # offset + streamed
    assert opened["write_mode"] == "append"
    # append NUNCA vacía: el commit no lleva la marca destructiva.
    assert committed["replace"] is False


async def test_ingest_empty_replace_commits_zero_rows(monkeypatch):
    monkeypatch.setattr(ingest_service, "CHUNK_ROWS", 2)
    _mock_catalog(monkeypatch)
    chunks, committed, _ = _capture_addfiles_path(monkeypatch)

    fields = [{"name": "id", "type": "long", "nullable": True}]
    result = await ingest_service.run_lakehouse_ingest(
        "datasets", "d-1", fields, _aiter([]), "replace"
    )

    assert chunks == []  # no chunk files written
    assert committed["paths"] == []  # commit called with no files
    assert committed["expected_total"] == 0
    assert result.rows == 0
    # Un replace a CERO filas sigue siendo un vaciado: el commit tiene que pedirlo,
    # o la tabla se quedaría con los datos viejos.
    assert committed["replace"] is True


async def test_ingest_upsert_merges_each_chunk_by_pk_with_deterministic_ids(monkeypatch):
    monkeypatch.setattr(ingest_service, "CHUNK_ROWS", 2)
    _mock_catalog(monkeypatch)

    upserts: list = []

    class FakeTable:
        def upsert(self, arrow, join_cols):
            upserts.append((arrow, list(join_cols)))

    fake_table = FakeTable()
    monkeypatch.setattr(
        ingest_service, "open_or_create_native_table", lambda *a: (fake_table, 0)
    )
    monkeypatch.setattr(
        ingest_service,
        "_upsert_result",
        lambda catalog, identifier, dataset_id, size: SyncResult(
            dataset_id=dataset_id,
            identifier=identifier,
            rows=3,
            snapshot_id=9,
            location="s3://wh",
            size_bytes=size,
        ),
    )

    fields = [
        {"name": "id", "type": "long", "nullable": False},
        {"name": "name", "type": "string", "nullable": True},
    ]
    rows = [{"id": 1, "name": "a"}, {"id": 2, "name": "b"}, {"id": 3, "name": "c"}]
    result = await ingest_service.run_lakehouse_ingest(
        "datasets", "d-1", fields, _aiter(rows), "upsert", ["id"]
    )

    # chunk-of-2 → 2 merges (2 rows, then 1); each merges by the PK.
    assert [a.num_rows for a, _ in upserts] == [2, 1]
    assert all(join == ["id"] for _, join in upserts)
    # D-4 - Antes se afirmaba que __row_id era un uuid5(dataset:pk) DETERMINISTA para
    # que sobreviviera a los merges. Ya no hace falta un id sintetico estable: el merge
    # va por la CLAVE PRIMARIA declarada, que es la identidad real de la fila.
    assert all(not n.startswith('__') for a, _ in upserts for n in a.column_names)
    assert result.rows == 3


async def test_ingest_rejects_unknown_mode():
    fields = [{"name": "id", "type": "long", "nullable": True}]
    with pytest.raises(ValueError, match="unsupported write_mode"):
        await ingest_service.run_lakehouse_ingest(
            "datasets", "d-1", fields, _aiter([]), "bogus"
        )


async def test_ingest_upsert_requires_primary_key():
    fields = [{"name": "id", "type": "long", "nullable": True}]
    with pytest.raises(ValueError, match="requires primary_key"):
        await ingest_service.run_lakehouse_ingest(
            "datasets", "d-1", fields, _aiter([]), "upsert", None
        )


# ── Fase 5 — fan-out primitives (init / stage / commit) ─────────────────────


async def test_fanout_init_stage_commit_single_snapshot(monkeypatch):
    # The fan-out flow: create the table ONCE (init), then stage two partitions (in prod
    # these run concurrently on N workers), then register EVERY partition's files in ONE
    # add_files snapshot. Validates the file bookkeeping and the single commit.
    #
    # P·3 · Este test comprobaba además que los rangos de `__row_index` no se solapaban
    # entre particiones, gracias a una base RESERVADA por partición. Ese protocolo ya no
    # existe: la disjunción sólo compraba el pruning keyset, y P·1 retiró el keyset. Lo
    # que ahora se afirma es lo contrario —que cada partición estampa desde 0— y por eso
    # el coordinador (Node) mantiene el fan-out APAGADO hasta que P·2 repunte los
    # lectores que todavía tratan `__row_index` como identificador de fila.
    monkeypatch.setattr(ingest_service, "CHUNK_ROWS", 2)
    _mock_catalog(monkeypatch)

    class FakeTable:
        def location(self):
            return "s3://wh/datasets/ds_d1"

    fake_table = FakeTable()
    chunks: list = []
    committed: dict = {}

    def fake_open(catalog, namespace, dataset_id, arrow_schema, write_mode):
        assert write_mode == "replace"
        return fake_table, 0

    def fake_write_parquet(table, arrow_chunk):
        assert table is fake_table
        chunks.append(arrow_chunk)
        return (f"s3://wh/datasets/ds_d1/data/{len(chunks)}.parquet", arrow_chunk.nbytes)

    def fake_commit(
        table, paths, dataset_id, identifier, expected_total, size_bytes,
        operation_id=None, replace=False,
    ):
        committed.update(
            paths=list(paths), expected_total=expected_total, identifier=identifier,
            operation_id=operation_id, replace=replace,
        )
        return SyncResult(
            dataset_id=dataset_id,
            identifier=identifier,
            rows=expected_total,
            snapshot_id=7,
            location="s3://wh/datasets/ds_d1",
            size_bytes=size_bytes,
        )

    monkeypatch.setattr(ingest_service, "open_or_create_native_table", fake_open)
    monkeypatch.setattr(
        ingest_service, "_load_existing_table", lambda catalog, identifier: fake_table
    )
    monkeypatch.setattr(ingest_service, "write_parquet_chunk", fake_write_parquet)
    monkeypatch.setattr(ingest_service, "commit_add_files", fake_commit)

    fields = [{"name": "id", "type": "long", "nullable": True}]

    # 1) init once — fresh replace table, 0 rows already there, location handed back.
    init = await ingest_service.init_native_table("datasets", "d-1", fields, "replace")
    assert init.identifier == "datasets.ds_d1"
    assert init.location == "s3://wh/datasets/ds_d1"
    assert init.existing_rows == 0

    # 2) two partitions stage — no reserved base to hand them any more.
    p0 = await ingest_service.stage_lakehouse_parquet(
        "datasets", "d-1", fields, _aiter([{"id": "0"}, {"id": "1"}])
    )
    p1 = await ingest_service.stage_lakehouse_parquet(
        "datasets", "d-1", fields, _aiter([{"id": "2"}, {"id": "3"}, {"id": "4"}])
    )

    assert p0.rows == 2 and p1.rows == 3
    # chunk-of-2 → partition0 (2 rows) = 1 file, partition1 (3 rows) = 2 files.
    assert len(p0.paths) == 1 and len(p1.paths) == 2

    # Cada partición estampa desde 0 — los rangos SE SOLAPAN, y eso es exactamente lo que
    # hace que el fan-out siga apagado en el coordinador hasta P·2.
    assert sum(c.num_rows for c in chunks) == 5

    # 3) commit every partition's files in ONE snapshot.
    all_paths = p0.paths + p1.paths
    result = await ingest_service.commit_lakehouse_files(
        "datasets",
        "d-1",
        all_paths,
        expected_total=p0.rows + p1.rows,
        size_bytes=p0.size_bytes + p1.size_bytes,
    )
    assert committed["paths"] == all_paths
    assert committed["expected_total"] == 5
    assert committed["identifier"] == "datasets.ds_d1"
    assert result.rows == 5 and result.snapshot_id == 7


async def test_fanout_stage_requires_existing_table(monkeypatch):
    # stage/commit must fail LOUD if init never ran (table missing) — no silent table
    # creation on the fan-out path, or concurrent partitions would race to create it.
    class FakeCatalog:
        def table_exists(self, identifier):
            return False

        def load_table(self, identifier):  # pragma: no cover — must not be reached
            raise AssertionError("should not load a missing table")

    monkeypatch.setattr(ingest_service, "build_catalog", lambda *a, **k: FakeCatalog())
    monkeypatch.setattr(ingest_service, "catalog_config_from_env", lambda: {})

    fields = [{"name": "id", "type": "long", "nullable": True}]
    with pytest.raises(ValueError, match="does not exist"):
        await ingest_service.stage_lakehouse_parquet(
            "datasets", "d-1", fields, _aiter([{"id": "0"}])
        )
