"""R·3 · la política de retención de snapshots.

Conservar el linaje tiene una factura MEDIDA: +2 snapshots por operación. Esto es
lo que le pone techo. La política se DECLARA en las propiedades estándar de la
tabla (`history.expire.*`) y la ejecuta `expire_native_snapshots` — pyiceberg
define esas propiedades pero no las aplica, así que la tabla declara y el job
aplica.

Lo que estos tests fijan, y que es donde están los errores caros:
  · el mínimo de snapshots gana a la edad (si no, un sync frecuente vacía la
    ventana de recuperación entera);
  · lo fijado por un tag NO se expira nunca — es la promesa literal de
    `compensate`;
  · sin nada que expirar no se commitea (un commit vacío es ruido en la historia
    de una tabla cuya historia es justamente lo que estamos protegiendo).
"""

from __future__ import annotations

import types

from app.lakehouse import writer

DIA_MS = 24 * 60 * 60 * 1000
AHORA_MS = 1_800_000_000_000


class FakeSnapshot:
    def __init__(self, snapshot_id: int, edad_dias: float):
        self.snapshot_id = snapshot_id
        self.sequence_number = snapshot_id
        self.timestamp_ms = AHORA_MS - int(edad_dias * DIA_MS)


class FakeRef:
    def __init__(self, snapshot_id: int):
        self.snapshot_id = snapshot_id


class FakeExpire:
    def __init__(self, table: "FakeTable"):
        self._table = table

    def by_ids(self, snapshot_ids):  # noqa: ANN001
        self._table.expired = list(snapshot_ids)
        return self

    def commit(self):
        self._table.commits += 1
        vivos = [s for s in self._table.metadata.snapshots if s.snapshot_id not in self._table.expired]
        self._table.metadata = types.SimpleNamespace(
            snapshots=vivos, refs=self._table.metadata.refs
        )


class FakeMaintenance:
    def __init__(self, table: "FakeTable"):
        self._table = table

    def expire_snapshots(self):
        return FakeExpire(self._table)


class FakeTable:
    def __init__(self, snapshots, refs=None, properties=None):
        self.metadata = types.SimpleNamespace(snapshots=list(snapshots), refs=dict(refs or {}))
        self.properties = dict(properties or {})
        self.expired: list = []
        self.commits = 0

    @property
    def maintenance(self):
        return FakeMaintenance(self)


def _tabla(snapshots, refs=None, properties=None) -> FakeTable:
    return FakeTable(snapshots, refs, properties)


# ── La política ───────────────────────────────────────────────────────


def test_expira_lo_viejo_y_conserva_lo_reciente(monkeypatch):
    monkeypatch.setattr(writer, "SNAPSHOT_MAX_AGE_MS", 7 * DIA_MS)
    monkeypatch.setattr(writer, "SNAPSHOT_MIN_TO_KEEP", 2)

    snaps = [
        FakeSnapshot(1, edad_dias=30),
        FakeSnapshot(2, edad_dias=20),
        FakeSnapshot(3, edad_dias=10),
        FakeSnapshot(4, edad_dias=1),   # dentro de la ventana de edad
        FakeSnapshot(5, edad_dias=0),   # cabeza
    ]
    table = _tabla(snaps, refs={"main": FakeRef(5)})

    rep = writer.expire_native_snapshots(table, "ns.t", AHORA_MS)

    # 1,2,3 son viejos y no están entre los 2 más recientes → caen.
    assert rep["expired"] == [1, 2, 3]
    assert rep["snapshots_before"] == 5
    assert rep["snapshots_after"] == 2
    assert table.commits == 1


def test_el_minimo_gana_a_la_edad(monkeypatch):
    """El caso que motiva el mínimo: con un full sync frecuente TODO es viejo
    enseguida, y solo por edad se vaciaría la ventana de recuperación entera."""
    monkeypatch.setattr(writer, "SNAPSHOT_MAX_AGE_MS", 1 * DIA_MS)
    monkeypatch.setattr(writer, "SNAPSHOT_MIN_TO_KEEP", 3)

    snaps = [FakeSnapshot(i, edad_dias=60) for i in range(1, 6)]  # TODOS viejísimos
    table = _tabla(snaps, refs={"main": FakeRef(5)})

    rep = writer.expire_native_snapshots(table, "ns.t", AHORA_MS)

    assert rep["expired"] == [1, 2]        # solo 2: los otros 3 son el mínimo
    assert rep["kept_recent"] == 3
    assert rep["snapshots_after"] == 3


def test_un_snapshot_fijado_por_tag_no_se_expira_jamas(monkeypatch):
    """La promesa de `compensate`: el estado anterior queda fijado con un tag para
    que SOBREVIVA a la expiración. Si el job lo barriera, la promesa sería falsa."""
    monkeypatch.setattr(writer, "SNAPSHOT_MAX_AGE_MS", 1 * DIA_MS)
    monkeypatch.setattr(writer, "SNAPSHOT_MIN_TO_KEEP", 1)

    snaps = [FakeSnapshot(i, edad_dias=90) for i in range(1, 5)]
    table = _tabla(
        snaps,
        refs={"main": FakeRef(4), "carbon-precomp-abc": FakeRef(2)},
    )

    rep = writer.expire_native_snapshots(table, "ns.t", AHORA_MS)

    assert 2 not in rep["expired"], "el snapshot compensado debe sobrevivir"
    assert 4 not in rep["expired"], "la cabeza de main tampoco se toca"
    assert rep["expired"] == [1, 3]
    assert rep["kept_pinned_by_ref"] == 2


def test_sin_nada_que_expirar_no_se_commitea(monkeypatch):
    monkeypatch.setattr(writer, "SNAPSHOT_MAX_AGE_MS", 30 * DIA_MS)
    monkeypatch.setattr(writer, "SNAPSHOT_MIN_TO_KEEP", 5)

    table = _tabla([FakeSnapshot(1, edad_dias=0)], refs={"main": FakeRef(1)})
    rep = writer.expire_native_snapshots(table, "ns.t", AHORA_MS)

    assert rep["expired"] == []
    assert table.commits == 0, "un commit vacío es ruido en la historia que protegemos"


def test_dry_run_no_toca_nada(monkeypatch):
    monkeypatch.setattr(writer, "SNAPSHOT_MAX_AGE_MS", 1 * DIA_MS)
    monkeypatch.setattr(writer, "SNAPSHOT_MIN_TO_KEEP", 1)

    snaps = [FakeSnapshot(i, edad_dias=90) for i in range(1, 4)]
    table = _tabla(snaps, refs={"main": FakeRef(3)})

    rep = writer.expire_native_snapshots(table, "ns.t", AHORA_MS, dry_run=True)

    assert rep["expired"] == [1, 2]        # dice lo que HARÍA...
    assert table.commits == 0              # ...sin hacerlo
    assert rep["snapshots_after"] == 3


# ── De dónde sale la política ─────────────────────────────────────────


def test_la_tabla_manda_sobre_el_default_de_entorno(monkeypatch):
    monkeypatch.setattr(writer, "SNAPSHOT_MAX_AGE_MS", 7 * DIA_MS)
    monkeypatch.setattr(writer, "SNAPSHOT_MIN_TO_KEEP", 5)

    snaps = [FakeSnapshot(i, edad_dias=3) for i in range(1, 5)]
    table = _tabla(
        snaps,
        refs={"main": FakeRef(4)},
        properties={
            writer.MAX_SNAPSHOT_AGE_MS_PROP: str(1 * DIA_MS),   # más agresiva
            writer.MIN_SNAPSHOTS_TO_KEEP_PROP: "2",
        },
    )

    rep = writer.expire_native_snapshots(table, "ns.t", AHORA_MS, dry_run=True)

    assert rep["policy"] == {
        "max_snapshot_age_ms": 1 * DIA_MS,
        "min_snapshots_to_keep": 2,
        "source": "table",
    }
    assert rep["expired"] == [1, 2]


def test_una_tabla_sin_declarar_cae_al_default_y_lo_DICE(monkeypatch):
    """Las tablas nacidas antes de la política no la llevan. El reporte debe decir
    de dónde salió el número, no dejarlo a la fe."""
    monkeypatch.setattr(writer, "SNAPSHOT_MAX_AGE_MS", 7 * DIA_MS)
    monkeypatch.setattr(writer, "SNAPSHOT_MIN_TO_KEEP", 5)

    table = _tabla([FakeSnapshot(1, edad_dias=0)], refs={"main": FakeRef(1)})
    rep = writer.expire_native_snapshots(table, "ns.t", AHORA_MS, dry_run=True)

    assert rep["policy"]["source"] == "default"
    assert rep["policy"]["max_snapshot_age_ms"] == 7 * DIA_MS


def test_una_propiedad_corrupta_no_rompe_el_barrido(monkeypatch):
    monkeypatch.setattr(writer, "SNAPSHOT_MAX_AGE_MS", 7 * DIA_MS)
    monkeypatch.setattr(writer, "SNAPSHOT_MIN_TO_KEEP", 5)

    table = _tabla(
        [FakeSnapshot(1, edad_dias=0)],
        refs={"main": FakeRef(1)},
        properties={writer.MAX_SNAPSHOT_AGE_MS_PROP: "no-es-un-numero"},
    )
    rep = writer.expire_native_snapshots(table, "ns.t", AHORA_MS, dry_run=True)

    assert rep["policy"]["max_snapshot_age_ms"] == 7 * DIA_MS
    assert rep["policy"]["source"] == "default"


def test_el_override_del_operador_gana_y_se_DECLARA_como_tal(monkeypatch):
    """Un barrido puntual ("retira todo lo anterior a X en esta tabla") gana a lo
    que declara la tabla — pero el reporte lo marca `override`, para que nadie lo
    confunda con la política vigente."""
    monkeypatch.setattr(writer, "SNAPSHOT_MAX_AGE_MS", 7 * DIA_MS)
    monkeypatch.setattr(writer, "SNAPSHOT_MIN_TO_KEEP", 5)

    snaps = [FakeSnapshot(i, edad_dias=2) for i in range(1, 6)]
    table = _tabla(
        snaps,
        refs={"main": FakeRef(5)},
        properties={
            writer.MAX_SNAPSHOT_AGE_MS_PROP: str(30 * DIA_MS),
            writer.MIN_SNAPSHOTS_TO_KEEP_PROP: "10",
        },
    )

    # Sin override, la tabla lo conserva todo.
    base = writer.expire_native_snapshots(table, "ns.t", AHORA_MS, dry_run=True)
    assert base["expired"] == [] and base["policy"]["source"] == "table"

    rep = writer.expire_native_snapshots(
        table, "ns.t", AHORA_MS, dry_run=True, max_age_override=DIA_MS, min_keep_override=1
    )
    assert rep["policy"]["source"] == "override"
    assert rep["expired"] == [1, 2, 3, 4]     # todos menos la cabeza, que está protegida


def test_un_override_parcial_completa_con_la_tabla(monkeypatch):
    monkeypatch.setattr(writer, "SNAPSHOT_MAX_AGE_MS", 7 * DIA_MS)
    monkeypatch.setattr(writer, "SNAPSHOT_MIN_TO_KEEP", 5)

    snaps = [FakeSnapshot(i, edad_dias=2) for i in range(1, 6)]
    table = _tabla(
        snaps,
        refs={"main": FakeRef(5)},
        properties={
            writer.MAX_SNAPSHOT_AGE_MS_PROP: str(30 * DIA_MS),
            writer.MIN_SNAPSHOTS_TO_KEEP_PROP: "2",
        },
    )

    # Solo se fuerza la edad; el mínimo lo sigue poniendo la tabla (2).
    rep = writer.expire_native_snapshots(
        table, "ns.t", AHORA_MS, dry_run=True, max_age_override=DIA_MS
    )
    assert rep["policy"] == {
        "max_snapshot_age_ms": DIA_MS,
        "min_snapshots_to_keep": 2,
        "source": "override",
    }
    assert rep["expired"] == [1, 2, 3]


def test_las_tablas_nuevas_nacen_declarando_la_politica():
    props = writer.TABLE_WRITE_PROPERTIES
    assert props[writer.MAX_SNAPSHOT_AGE_MS_PROP] == str(writer.SNAPSHOT_MAX_AGE_MS)
    assert props[writer.MIN_SNAPSHOTS_TO_KEEP_PROP] == str(writer.SNAPSHOT_MIN_TO_KEEP)
    # Declarar en la TABLA (y no en un config nuestro) es lo que hace que otro
    # motor que recolecte honre la misma regla sin que nadie se la cuente.
    assert int(props[writer.MIN_SNAPSHOTS_TO_KEEP_PROP]) > 0
    assert int(props[writer.MAX_SNAPSHOT_AGE_MS_PROP]) > 0
