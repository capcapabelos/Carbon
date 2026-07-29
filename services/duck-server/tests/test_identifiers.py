"""H4 · La segunda puerta sin guardia — `/columns` y `ensure_namespace`.

`columns_for` interpolaba el FQN CRUDO del body en un f-string ejecutable, sobre la
MISMA conexión que tiene adjunto Lakekeeper y las credenciales R2. El guard de `;`
vive sólo en `/query`, que este camino no atraviesa: era un segundo ejecutor sin
guardia, sin fila de ledger ni de sync_log. `ensure_namespace` tenía el mismo
agujero contra `CREATE SCHEMA`.

Este fichero prueba las DOS mitades, y la primera importa tanto como la segunda:
  1. que el vector ERA real — se ejecuta la interpolación antigua contra un DuckDB
     de verdad y se comprueba que la tabla queda borrada;
  2. que el validador lo rechaza, y que lo legítimo sigue pasando.

Unit puro contra DuckDB local en memoria (sin catálogo Iceberg).
"""
import duckdb
import pytest

from app.duck import (
    DuckEngine,
    IdentifierError,
    _split_qualified_name,
    safe_namespace,
    safe_table_fqn,
)


def engine() -> DuckEngine:
    return DuckEngine(duckdb.connect(), "lake")


# ── 1 · El vector ERA real (se reproduce, no se supone) ──────────────────────

def test_la_interpolacion_antigua_es_explotable():
    """Sin validación, un FQN con `;` borra una tabla. Es el f-string que había."""
    con = duckdb.connect()
    con.execute("CREATE TABLE victima (id INT)")
    assert con.execute("SELECT count(*) FROM duckdb_tables() WHERE table_name='victima'").fetchone()[0] == 1

    # El f-string EXACTO que había en columns_for, con un FQN hostil del body.
    fqn_hostil = "victima LIMIT 0; DROP TABLE victima; SELECT 1"
    con.execute(f"SELECT * FROM {fqn_hostil} LIMIT 0")

    # La tabla ya no está: el multi-statement se aceptó.
    assert con.execute("SELECT count(*) FROM duckdb_tables() WHERE table_name='victima'").fetchone()[0] == 0


# ── 2 · El validador lo cierra ───────────────────────────────────────────────

HOSTILES = [
    'lake."main"."ds_1" LIMIT 0; DROP TABLE victima; --',
    'lake."main"."ds_1"; DROP TABLE victima',
    'lake."main"."ds_1--"',
    'lake."main"."ds_1" UNION ALL SELECT * FROM otra',
    "lake.\"main\".\"ds_1\"\nDROP TABLE x",
    'lake."main"."ds_1', 'comilla sin cerrar',
    'read_parquet(\'s3://ajeno/x.parquet\')',
    'lake."main"',                      # dos partes
    'lake."main"."a"."b"',              # cuatro partes
    'otro_catalogo."main"."ds_1"',      # catálogo NO adjunto
]


@pytest.mark.parametrize("fqn", HOSTILES)
def test_fqn_hostil_rechazado(fqn):
    with pytest.raises(IdentifierError):
        safe_table_fqn("lake", fqn)


def test_columns_for_rechaza_sin_ejecutar_nada():
    """El rechazo ocurre ANTES de tocar la conexión: la tabla sigue en pie."""
    e = engine()
    e._con.execute("CREATE TABLE victima (id INT)")
    with pytest.raises(IdentifierError):
        e.columns_for(['lake."main"."ds_1" LIMIT 0; DROP TABLE victima; --'])
    assert e._con.execute(
        "SELECT count(*) FROM duckdb_tables() WHERE table_name='victima'"
    ).fetchone()[0] == 1


def test_un_fqn_malo_no_deja_medio_lote_cargado():
    """Se valida TODO el lote antes de ejecutar el primero."""
    e = engine()
    e._con.execute("CREATE TABLE victima (id INT)")
    with pytest.raises(IdentifierError):
        e.columns_for(['lake."main"."ds_ok"', 'lake."main"."ds_x"; DROP TABLE victima'])
    assert e._con.execute(
        "SELECT count(*) FROM duckdb_tables() WHERE table_name='victima'"
    ).fetchone()[0] == 1


# ── 3 · Lo legítimo sigue pasando (la forma que produce Node) ────────────────

@pytest.mark.parametrize(
    "fqn,namespace,table",
    [
        ('lake."datasets"."ds_abc123"', "datasets", "ds_abc123"),
        ('lake."main.default"."ds_abc123"', "main.default", "ds_abc123"),  # multi-nivel
        ('lake."main.test"."ds_abc123"', "main.test", "ds_abc123"),
        ("lake.bench.ds_abc123", "bench", "ds_abc123"),                     # sin citar
    ],
)
def test_fqn_legitimo_pasa_y_se_recita(fqn, namespace, table):
    safe, name = safe_table_fqn("lake", fqn)
    assert safe == f'lake."{namespace}"."{table}"'
    assert name == table


def test_columns_for_devuelve_metadata_real():
    e = engine()
    e._con.execute("CREATE SCHEMA IF NOT EXISTS ns")
    e._con.execute("CREATE TABLE ns.ds_real (id INT, nombre VARCHAR(30))")
    # DuckEngine ancla el catálogo al alias; en local el catálogo es 'memory'.
    e._alias = "memory"
    cols = e.columns_for(['memory."ns"."ds_real"'])
    assert {c["column_name"] for c in cols} == {"id", "nombre"}
    assert next(c for c in cols if c["column_name"] == "id")["data_type"] == "INTEGER"


# ── 4 · `ensure_namespace` — el mismo agujero, la misma primitiva ────────────

def test_namespace_hostil_rechazado():
    for malo in ['x"; DROP TABLE victima; --', "a; DROP TABLE t", 'a"b', "", "   ", "1;2"]:
        with pytest.raises(IdentifierError):
            safe_namespace(malo)


def test_ensure_namespace_no_ejecuta_lo_hostil():
    e = engine()
    e._con.execute("CREATE TABLE victima (id INT)")
    with pytest.raises(IdentifierError):
        e.ensure_namespace('x"; DROP TABLE victima; --')
    assert e._con.execute(
        "SELECT count(*) FROM duckdb_tables() WHERE table_name='victima'"
    ).fetchone()[0] == 1


def test_ensure_namespace_legitimo_sigue_siendo_parent_first():
    e = engine()
    e._alias = "memory"
    e.ensure_namespace("main.test")
    schemas = {r[0] for r in e._con.execute(
        "SELECT schema_name FROM duckdb_schemas() WHERE database_name='memory'"
    ).fetchall()}
    assert "main" in schemas and "main.test" in schemas


# ── 5 · El separador, que es donde vive la sutileza ──────────────────────────

def test_split_respeta_comillas_y_escapes():
    assert _split_qualified_name('a."b.c".d') == ["a", "b.c", "d"]
    assert _split_qualified_name('a."b""c".d') == ["a", 'b"c', "d"]
    assert _split_qualified_name("a.b.c") == ["a", "b", "c"]


def test_split_lanza_con_comilla_sin_cerrar():
    with pytest.raises(IdentifierError):
        _split_qualified_name('a."b')
