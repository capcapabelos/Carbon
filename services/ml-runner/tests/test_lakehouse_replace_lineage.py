"""El `replace` que CONSERVA el linaje (docs/architecture/junction-replace-lineage.md).

Hasta aquí un `replace` hacía `drop_table` + create incondicional: destruía toda la
historia de snapshots de la tabla ⇒ sin time-travel, sin auditoría, sin compensación
posible, y con una ventana real de pérdida de datos (el init dropeaba la tabla y si
el stage/commit fallaba el dataset quedaba VACÍO).

Estos tests fijan el contrato del arreglo con dobles, sin necesitar pyiceberg: lo que
se comprueba es la FORMA del commit —una sola transacción, vaciado y alta dentro— y
las decisiones de `open_or_create_native_table`. La prueba semántica (que la historia
sobrevive de verdad) es el harness en vivo, scripts/dataspaces/jop-e2e-loop.ts.
"""

from __future__ import annotations

import sys
import types

import pytest

from app.lakehouse import writer


# ── Dobles ────────────────────────────────────────────────────────────


@pytest.fixture(autouse=True)
def _stub_pyiceberg_expressions(monkeypatch):
    """`commit_add_files` importa AlwaysTrue de forma perezosa. Aquí no hay pyiceberg
    instalado (ni hace falta: lo que se mide es la forma de la llamada), así que se
    inyecta un módulo mínimo. Si pyiceberg SÍ está, no se toca nada."""
    if "pyiceberg.expressions" in sys.modules:
        return
    try:
        import pyiceberg.expressions  # noqa: F401
        return
    except Exception:  # noqa: BLE001 — no instalado → stub
        pass

    class AlwaysTrue:
        def __repr__(self) -> str:
            return "AlwaysTrue()"

        def __eq__(self, other) -> bool:  # noqa: ANN001
            return isinstance(other, AlwaysTrue)

    pkg = types.ModuleType("pyiceberg")
    expressions = types.ModuleType("pyiceberg.expressions")
    expressions.AlwaysTrue = AlwaysTrue
    pkg.expressions = expressions
    monkeypatch.setitem(sys.modules, "pyiceberg", pkg)
    monkeypatch.setitem(sys.modules, "pyiceberg.expressions", expressions)


class FakeSummary:
    def __init__(self, total_records: int):
        self.additional_properties = {"total-records": str(total_records)}


class FakeSnapshot:
    def __init__(
        self, snapshot_id: int, total_records: int, parent_snapshot_id=None, op_id=None,
        sequence_number=None,
    ):
        self.snapshot_id = snapshot_id
        self.parent_snapshot_id = parent_snapshot_id
        self.sequence_number = snapshot_id if sequence_number is None else sequence_number
        self.timestamp_ms = 1_700_000_000_000 + snapshot_id
        self.summary = FakeSummary(total_records)
        if op_id is not None:
            self.summary.additional_properties[writer.OPERATION_ID_PROP] = op_id

    def __getitem__(self, key):  # el summary real es tipo-mapping
        raise KeyError(key)


class FakeTransaction:
    """Registra el ORDEN de las operaciones dentro de una única transacción."""

    def __init__(self, table: "FakeTable"):
        self._table = table

    def __enter__(self):
        self._table.transactions_opened += 1
        return self

    def __exit__(self, *exc):
        self._table.transactions_closed += 1
        return False

    def delete(self, delete_filter, snapshot_properties=None):  # noqa: ANN001
        self._table.ops.append(("delete", delete_filter, dict(snapshot_properties or {})))

    def add_files(self, file_paths, snapshot_properties=None, check_duplicate_files=True):  # noqa: ANN001
        self._table.ops.append(
            ("add_files", list(file_paths), dict(snapshot_properties or {}), check_duplicate_files)
        )


class FakeTable:
    def __init__(self, total_after_commit: int = 0, snapshots=None):
        self.ops: list = []
        self.transactions_opened = 0
        self.transactions_closed = 0
        self._total = total_after_commit
        self.metadata = types.SimpleNamespace(snapshots=list(snapshots or []))

    def transaction(self):
        return FakeTransaction(self)

    def add_files(self, file_paths, snapshot_properties=None, check_duplicate_files=True):  # noqa: ANN001
        self.ops.append(
            ("add_files", list(file_paths), dict(snapshot_properties or {}), check_duplicate_files)
        )

    def current_snapshot(self):
        return FakeSnapshot(99, self._total)

    def location(self):
        return "s3://wh/datasets/ds_d1"


# ── commit_add_files ──────────────────────────────────────────────────


def test_replace_publishes_delete_and_add_files_in_ONE_transaction():
    table = FakeTable(total_after_commit=5)

    res = writer.commit_add_files(
        table, ["s3://wh/a.parquet", "s3://wh/b.parquet"], "d-1", "datasets.ds_d1",
        expected_total=5, size_bytes=100, operation_id="txn-abc", replace=True,
    )

    # UNA transacción: el vaciado y el alta son un solo commit atómico (un solo CAS
    # sobre metadata.json). Si fueran dos, un fallo entre medias dejaría la tabla
    # vacía — cambiaríamos un problema por otro peor.
    assert table.transactions_opened == 1
    assert table.transactions_closed == 1

    kinds = [op[0] for op in table.ops]
    assert kinds == ["delete", "add_files"], "primero se vacía, luego se añade"

    _, _, delete_props = table.ops[0]
    _, paths, add_props, check_dupes = table.ops[1]
    assert paths == ["s3://wh/a.parquet", "s3://wh/b.parquet"]
    # Los DOS snapshots llevan la marca de procedencia: los dos son huella de la
    # misma operación.
    assert delete_props == {writer.OPERATION_ID_PROP: "txn-abc"}
    assert add_props == {writer.OPERATION_ID_PROP: "txn-abc"}
    # Conservar la tabla haría que el chequeo de duplicados leyera TODOS sus
    # manifests antes de cada full sync. Es innecesario: cada chunk se nombra con
    # uuid4 bajo el data/ de la propia tabla.
    assert check_dupes is False
    assert res.rows == 5


def test_replace_with_zero_rows_still_empties_the_table():
    """Un replace a cero filas es un vaciado, no un no-op: sin el delete la tabla se
    quedaría con los datos viejos."""
    table = FakeTable(total_after_commit=0)

    writer.commit_add_files(
        table, [], "d-1", "datasets.ds_d1",
        expected_total=0, size_bytes=0, operation_id="txn-zero", replace=True,
    )

    assert [op[0] for op in table.ops] == ["delete"]
    # La marca viaja igual en el delete, que aquí es el único snapshot: si no,
    # esta operación sería inatribuible y `ratify` no podría confirmarla.
    assert table.ops[0][2] == {writer.OPERATION_ID_PROP: "txn-zero"}


def test_append_never_deletes():
    table = FakeTable(total_after_commit=103)

    writer.commit_add_files(
        table, ["s3://wh/c.parquet"], "d-1", "datasets.ds_d1",
        expected_total=103, size_bytes=10, operation_id="txn-app", replace=False,
    )

    assert table.transactions_opened == 0  # add_files directo, sin transacción propia
    assert [op[0] for op in table.ops] == ["add_files"]


def test_replace_still_fails_loud_on_a_partial_write():
    """La defensa contra escrituras parciales no se relaja por conservar el linaje."""
    table = FakeTable(total_after_commit=3)  # el snapshot dice 3...

    with pytest.raises(ValueError, match="partial add_files"):
        writer.commit_add_files(
            table, ["s3://wh/a.parquet"], "d-1", "datasets.ds_d1",
            expected_total=5, size_bytes=10, replace=True,  # ...pero esperábamos 5
        )


# ── El tramo de snapshots de una operación ────────────────────────────


def test_operation_span_ratify_reads_the_last_and_compensate_the_first():
    """Con el linaje conservado una operación publica DOS snapshots. Quien pregunta
    "¿qué quedó publicado?" quiere el último; quien quiere el estado ANTERIOR necesita
    el padre del PRIMERO — el padre del último es la tabla vacía intermedia."""
    previous = FakeSnapshot(10, 100, parent_snapshot_id=None, op_id="txn-old")
    emptied = FakeSnapshot(11, 0, parent_snapshot_id=10, op_id="txn-new")
    published = FakeSnapshot(12, 5, parent_snapshot_id=11, op_id="txn-new")
    table = FakeTable(snapshots=[previous, emptied, published])

    span = writer.find_operation_snapshots(table, "txn-new")
    assert [s.snapshot_id for s in span] == [11, 12], "orden cronológico"

    # `ratify` → el estado publicado.
    assert writer.find_operation_snapshot(table, "txn-new").snapshot_id == 12
    # `compensate` → el padre del PRIMERO = el estado previo real, no el vacío.
    assert span[0].parent_snapshot_id == 10

    assert writer.find_operation_snapshots(table, "txn-desconocida") == []
    assert writer.find_operation_snapshot(table, "txn-desconocida") is None


def test_span_order_does_not_depend_on_the_array_the_catalog_returns():
    """MEDIDO en vivo contra Lakekeeper (2026-07-29): ocho llamadas idénticas
    devolvieron `metadata.snapshots` en DOS órdenes distintos. Con el tramo de dos
    snapshots eso hacía que `ratify` informase a veces del vaciado
    (`total-records=0`) como estado de una operación que había escrito 4 filas.
    El orden se toma de `sequence_number`, nunca de la posición."""
    emptied = FakeSnapshot(11, 0, parent_snapshot_id=10, op_id="txn-new", sequence_number=7)
    published = FakeSnapshot(12, 4, parent_snapshot_id=11, op_id="txn-new", sequence_number=8)

    # El catálogo devuelve el array AL REVÉS de la cronología real.
    table = FakeTable(snapshots=[published, emptied])

    span = writer.find_operation_snapshots(table, "txn-new")
    assert [s.snapshot_id for s in span] == [11, 12]
    # Lo que `ratify` publica es el alta, no el vaciado — pase lo que pase con el
    # orden del array.
    publicado = writer.find_operation_snapshot(table, "txn-new")
    assert publicado.snapshot_id == 12
    assert publicado.summary.additional_properties["total-records"] == "4"
    # Y `compensate` llega al estado PREVIO, no al vacío intermedio.
    assert span[0].parent_snapshot_id == 10


# ── open_or_create_native_table ───────────────────────────────────────


class FakeSchema:
    def __init__(self, names):
        self.column_names = list(names)


class FakeExistingTable:
    def __init__(self, names):
        self._names = list(names)
        self.unions: list = []

    def schema(self):
        return FakeSchema(self._names)

    def update_schema(self):
        table = self

        class _Update:
            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

            def union_by_name(self, arrow_schema):  # noqa: ANN001
                table.unions.append(list(arrow_schema.names))
                table._names = list(arrow_schema.names)

        return _Update()


class FakeCatalog:
    def __init__(self, existing: FakeExistingTable | None):
        self._existing = existing
        self.dropped: list = []
        self.created: list = []

    def table_exists(self, identifier):  # noqa: ANN001
        return self._existing is not None

    def load_table(self, identifier):  # noqa: ANN001
        return self._existing

    def drop_table(self, identifier):  # noqa: ANN001
        self.dropped.append(identifier)
        self._existing = None


class FakeArrowSchema:
    def __init__(self, names):
        self.names = list(names)


def _patch_create(monkeypatch, catalog):
    created = object()

    def _create(cat, identifier, arrow_schema):  # noqa: ANN001
        catalog.created.append(identifier)
        return created

    monkeypatch.setattr(writer, "_create_native_table", _create)
    monkeypatch.setattr(writer, "_ensure_namespace", lambda *a, **k: None)
    return created


def test_replace_keeps_the_table_when_the_schema_matches(monkeypatch):
    monkeypatch.setenv(writer.REPLACE_PRESERVES_HISTORY_ENV, "1")
    existing = FakeExistingTable(["__row_index", "id"])
    catalog = FakeCatalog(existing)
    _patch_create(monkeypatch, catalog)

    table, offset = writer.open_or_create_native_table(
        catalog, "datasets", "d-1", FakeArrowSchema(["__row_index", "id"]), "replace"
    )

    assert table is existing
    assert offset == 0
    assert catalog.dropped == [], "la historia de snapshots ES el linaje del dataset"
    assert catalog.created == []


def test_replace_evolves_an_additive_schema_instead_of_dropping(monkeypatch):
    """El motivo histórico del drop —«un cambio de esquema exige re-snapshot»— es falso
    en Iceberg: añadir una columna es metadata-only."""
    monkeypatch.setenv(writer.REPLACE_PRESERVES_HISTORY_ENV, "1")
    existing = FakeExistingTable(["__row_index", "id"])
    catalog = FakeCatalog(existing)
    _patch_create(monkeypatch, catalog)

    table, offset = writer.open_or_create_native_table(
        catalog, "datasets", "d-1", FakeArrowSchema(["__row_index", "id", "email"]), "replace"
    )

    assert existing.unions == [["__row_index", "id", "email"]]
    assert table is existing
    assert offset == 0
    assert catalog.dropped == []


def test_replace_drops_only_when_the_change_is_truly_incompatible(monkeypatch):
    """Una columna eliminada (o un reorden) no es expresable como evolución
    metadata-only: ahí sí se dropea — pero deja de ser silencioso."""
    monkeypatch.setenv(writer.REPLACE_PRESERVES_HISTORY_ENV, "1")
    existing = FakeExistingTable(["__row_index", "id", "obsoleta"])
    catalog = FakeCatalog(existing)
    created = _patch_create(monkeypatch, catalog)

    table, offset = writer.open_or_create_native_table(
        catalog, "datasets", "d-1", FakeArrowSchema(["__row_index", "id"]), "replace"
    )

    assert existing.unions == [], "no se intenta una evolución que no puede cuadrar"
    assert catalog.dropped == ["datasets.ds_d1"]
    assert table is created
    assert offset == 0


def test_canary_off_keeps_the_destructive_behaviour_byte_for_byte(monkeypatch):
    monkeypatch.delenv(writer.REPLACE_PRESERVES_HISTORY_ENV, raising=False)
    existing = FakeExistingTable(["__row_index", "id"])
    catalog = FakeCatalog(existing)
    created = _patch_create(monkeypatch, catalog)

    table, offset = writer.open_or_create_native_table(
        catalog, "datasets", "d-1", FakeArrowSchema(["__row_index", "id"]), "replace"
    )

    assert catalog.dropped == ["datasets.ds_d1"]
    assert table is created
    assert offset == 0


def test_replace_creates_the_table_when_it_does_not_exist(monkeypatch):
    monkeypatch.setenv(writer.REPLACE_PRESERVES_HISTORY_ENV, "1")
    catalog = FakeCatalog(None)
    created = _patch_create(monkeypatch, catalog)

    table, offset = writer.open_or_create_native_table(
        catalog, "datasets", "d-1", FakeArrowSchema(["__row_index", "id"]), "replace"
    )

    assert table is created
    assert offset == 0
    assert catalog.dropped == []
