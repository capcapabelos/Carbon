"""F4.1 · Primitivas de escritura gobernada de duck-server.

Unit puro contra un DuckDB LOCAL en memoria (sin catálogo Iceberg): valida la
extracción de rows_affected, la detección/retry de conflictos OCC, y el
CREATE SCHEMA parent-first. La verificación E2E contra Lakekeeper+R2 la da
scripts/duckdb/f4-write-harness.ts (tras redeploy de duck-server).
"""
import duckdb
import pytest

from app.duck import DuckEngine, _extract_affected, _is_conflict


def engine() -> DuckEngine:
    return DuckEngine(duckdb.connect(), "lake")


# ── rows_affected en DML real (DuckDB local) ─────────────────────────────────

def test_insert_update_delete_affected():
    e = engine()
    e._con.execute("CREATE TABLE t (id INT, val VARCHAR)")
    assert e.execute_write("INSERT INTO t VALUES (1,'a'),(2,'b'),(3,'c')")["rows_affected"] == 3
    assert e.execute_write("UPDATE t SET val='x' WHERE id IN (1,2)")["rows_affected"] == 2
    assert e.execute_write("DELETE FROM t WHERE id=3")["rows_affected"] == 1


def test_ctas_reports_rows_created():
    e = engine()
    r = e.execute_write("CREATE TABLE t2 AS SELECT * FROM (VALUES (1),(2)) v(x)")
    assert r["rows_affected"] == 2


def test_ddl_without_count_is_none():
    e = engine()
    e._con.execute("CREATE TABLE t3 (id INT)")
    # DROP no reporta un count → None (no un 0 espurio).
    assert e.execute_write("DROP TABLE t3")["rows_affected"] is None


# ── _extract_affected: forma exacta ──────────────────────────────────────────

def test_extract_affected_shapes():
    con = duckdb.connect()
    con.execute("CREATE TABLE t (id INT)")
    assert _extract_affected(con.execute("INSERT INTO t VALUES (1),(2)")) == 2
    # SELECT multi-fila NO es un affected-count.
    assert _extract_affected(con.execute("SELECT * FROM (VALUES (1),(2)) v(x)")) is None
    # bool no se confunde con un count.
    assert _extract_affected(con.execute("SELECT true")) is None


# ── detección de conflicto OCC ───────────────────────────────────────────────

@pytest.mark.parametrize("msg", [
    "Iceberg commit conflict: table was updated",
    "CommitFailedException: concurrent update",
    "HTTP 409 Conflict",
    "the branch has already been updated",
])
def test_is_conflict_positive(msg):
    assert _is_conflict(Exception(msg))


@pytest.mark.parametrize("msg", [
    "Binder Error: column x does not exist",
    "IO Error: could not read parquet",
    "syntax error at or near SELECT",
])
def test_is_conflict_negative(msg):
    assert not _is_conflict(Exception(msg))


# ── retry OCC: reintenta SOLO conflictos, hasta max_retries ──────────────────

class _StubCursor:
    def fetchall(self):
        return [(1,)]


class _FlakyCon:
    """Lanza un conflicto las primeras `fails` veces, luego succeeds."""
    def __init__(self, fails, exc):
        self.calls = 0
        self.fails = fails
        self.exc = exc

    def execute(self, sql):
        self.calls += 1
        if self.calls <= self.fails:
            raise self.exc
        return _StubCursor()

    # P1 · el motor ya no ejecuta en la conexión: pide un cursor. El doble se presta a
    # sí mismo para que lo que se cuenta siga siendo lo que se quería contar (los
    # intentos de `execute`), en vez de convertir el test en uno del pool.
    def cursor(self):
        return self

    def close(self):
        pass


def _engine_with(con):
    # Por el CONSTRUCTOR real, no por __new__ + atributos a mano: montarlo a mano
    # lo dejaba desincronizado en cuanto el motor ganaba un campo (pasó con los
    # relojes de ejecución). Timeouts holgados — aquí se prueba el retry OCC, no
    # el reloj (eso vive en test_timeout.py).
    return DuckEngine(con, "lake", query_timeout_s=30.0, lock_timeout_s=5.0)


def test_retry_on_conflict_then_succeeds():
    con = _FlakyCon(fails=2, exc=Exception("commit conflict: concurrent update"))
    e = _engine_with(con)
    r = e.execute_write("DELETE FROM t WHERE id=1", max_retries=3, retry_base_ms=1)
    assert r["rows_affected"] == 1
    assert con.calls == 3  # 2 conflictos + 1 éxito


def test_conflict_exhausts_retries_and_raises():
    con = _FlakyCon(fails=5, exc=Exception("409 conflict"))
    e = _engine_with(con)
    with pytest.raises(Exception, match="conflict"):
        e.execute_write("DELETE FROM t", max_retries=2, retry_base_ms=1)
    assert con.calls == 3  # intento inicial + 2 retries


def test_non_conflict_error_not_retried():
    con = _FlakyCon(fails=5, exc=Exception("Binder Error: no such column"))
    e = _engine_with(con)
    with pytest.raises(Exception, match="Binder"):
        e.execute_write("UPDATE t SET x=1", max_retries=5, retry_base_ms=1)
    assert con.calls == 1  # NO se reintenta un error que no es conflicto


def test_default_no_retry():
    con = _FlakyCon(fails=1, exc=Exception("conflict"))
    e = _engine_with(con)
    with pytest.raises(Exception):
        e.execute_write("DELETE FROM t")  # max_retries=0 por defecto → inerte
    assert con.calls == 1


# ── ensure_namespace parent-first (local: crea schemas) ──────────────────────

def test_ensure_namespace_parent_first_idempotent():
    con = duckdb.connect()
    con.execute("ATTACH ':memory:' AS lake")  # simula el catálogo adjunto 'lake'
    e = DuckEngine(con, "lake")
    # CREATE SCHEMA IF NOT EXISTS ejercita el parent-first + la idempotencia (cada
    # prefijo del namespace multi-nivel citado como un identificador con punto).
    e.ensure_namespace("nsA.nsB")
    e.ensure_namespace("nsA.nsB")  # idempotente, no lanza
    schemas = {r[0] for r in con.execute(
        "SELECT schema_name FROM information_schema.schemata WHERE catalog_name='lake'"
    ).fetchall()}
    assert "nsA" in schemas and "nsA.nsB" in schemas
