"""P1 · El pool de cursores (2026-08-05).

Lo que se fija aquí es el techo que de verdad tenía duck-server, y que no era «un
solo nodo»: **una query concurrente para todos los workspaces**. Había un lock sobre
una conexión, y el segundo que pulsaba Ejecutar se iba con 503 tras esperar 20 s.
DuckDB soporta lectores concurrentes; lo serializábamos nosotros.

Cinco invariantes, y el orden importa porque cada uno depende del anterior:
  1. dos queries corren DE VERDAD a la vez (si esto falla, el resto es decorado);
  2. el cursor prestado ve el catálogo y el contrato de dialecto del padre;
  3. un cursor atascado cuesta UN slot — el servicio sigue sirviendo;
  4. si ese cursor termina tarde, el slot se RECUPERA;
  5. el techo se respeta: la query nº N+1 falla rápido, no se encola.
"""

from __future__ import annotations

import threading
import time

import duckdb
import pytest

from app.duck import DuckEngine, EngineBusy, QueryTimeout, apply_dialect_contract

# Trabajo real DENTRO del motor: interrumpible, y lo bastante largo para solaparse.
LENTA = "SELECT count(*) FROM range(600000000) t(i) WHERE i % 7 = 0"


def _motor(**kw) -> DuckEngine:
    con = duckdb.connect()
    con.execute("SET GLOBAL threads=2")   # que una lenta no acapare la máquina del CI
    kw.setdefault("query_timeout_s", 30.0)
    kw.setdefault("lock_timeout_s", 0.4)
    kw.setdefault("interrupt_grace_s", 0.4)
    kw.setdefault("max_concurrency", 4)
    return DuckEngine(con, "lake", **kw)


# ── 1 · el punto entero de P1 ─────────────────────────────────────────────────

def test_dos_queries_corren_A_LA_VEZ():
    """Antes de P1 esto era imposible por construcción: la segunda esperaba a la
    primera y, pasado `lock_timeout_s`, se iba con EngineBusy."""
    eng = _motor()
    arrancó = threading.Event()
    fin = {}

    def ocupar():
        arrancó.set()
        try:
            eng.query_typed(LENTA, 10)
        except Exception as err:  # noqa: BLE001
            fin["err"] = err

    hilo = threading.Thread(target=ocupar, daemon=True)
    hilo.start()
    arrancó.wait(timeout=5)
    time.sleep(0.6)   # deja que la lenta esté DE VERDAD dentro del motor
    assert hilo.is_alive(), "la 'lenta' terminó antes de tiempo — el test mide en falso"

    t0 = time.monotonic()
    _, rows, _, _ = eng.query_typed("SELECT 1 AS n", 10)
    tardó = time.monotonic() - t0

    assert rows == [{"n": 1}]
    # El umbral es holgado a propósito: lo que se descarta es la SERIALIZACIÓN (que
    # habría hecho esperar los ~10 s de la lenta o fallado con EngineBusy a los 0,4).
    assert tardó < 1.5, f"tardó {tardó:.2f}s — parece que sigue serializado"


# ── 2 · lo que hace que prestar un cursor sea gratis ──────────────────────────

def test_el_cursor_prestado_ve_el_catalogo_del_padre():
    """Un `.cursor()` es otra sesión sobre la MISMA instancia: hereda el ATTACH.

    Si no fuera así, cada query tendría que re-atar el catálogo (intercambio OAuth2 +
    GET /v1/config contra Lakekeeper) y el pool costaría más de lo que ahorra."""
    con = duckdb.connect()
    con.execute("ATTACH ':memory:' AS lake")
    con.execute("CREATE TABLE lake.t AS SELECT 7 AS x")
    eng = DuckEngine(con, "lake", max_concurrency=2)
    _, rows, _, _ = eng.query_typed("SELECT x FROM lake.t", 10)
    assert rows == [{"x": 7}]


def test_el_contrato_de_dialecto_LO_VE_el_cursor_no_solo_el_padre():
    """⚠️ El hallazgo que casi se cuela: `SET x=…` en el padre **no lo heredan los
    cursores** (medido en 1.5.4), y `duckdb_settings()` declara estos ajustes como
    scope GLOBAL — que es exactamente lo que hacía creer que `SET` bastaba.

    Como el SQL de usuario pasó a correr en cursores, un contrato que sólo viera la
    conexión padre sería un contrato publicado y no aplicado."""
    con = duckdb.connect()
    apply_dialect_contract(con)          # lanza solo si un cursor NO lo hereda
    cur = con.cursor()
    for ajuste in ("errors_as_json", "scalar_subquery_error_on_multiple_rows"):
        (valor,) = cur.execute(f"SELECT current_setting('{ajuste}')").fetchone()
        assert valor is True, f"{ajuste} no llegó al cursor"


class _ConQueIgnoraLosSet:
    """Conexión que se TRAGA los SET sin aplicarlos — simula el día en que DuckDB
    deje de heredar el ajuste en los cursores (que es exactamente lo que hacía el
    `SET` normal, y por eso este verificador existe)."""

    def __init__(self, real):
        self._real = real

    def execute(self, sql, *a, **kw):
        if sql.upper().lstrip().startswith(("SET ", "SET\t")):
            return self._real.execute("SELECT 1")
        return self._real.execute(sql, *a, **kw)

    def cursor(self):
        return self._real.cursor()


def test_apply_dialect_contract_FALLA_si_el_cursor_no_lo_hereda():
    """El control del control: verificar el instrumento con un caso cuyo resultado se
    conoce. Si el contrato no llega al cursor, el arranque tiene que CAERSE — servir
    con otra estrictez que la publicada es peor que no arrancar."""
    con = duckdb.connect()          # limpio: errors_as_json viene a false
    with pytest.raises(RuntimeError, match="contrato_de_dialecto_no_heredado"):
        apply_dialect_contract(_ConQueIgnoraLosSet(con))


# ── 3 · el atasco deja de ser una sentencia de muerte ─────────────────────────

def test_un_cursor_ATASCADO_cuesta_un_slot_y_el_motor_SIGUE_sirviendo():
    """El cambio de naturaleza del fallo.

    Antes: una query que ignoraba el interrupt dejaba el servicio entero inservible
    (`wedged`) hasta reiniciar. Ahora cuesta 1 de N."""
    eng = _motor(query_timeout_s=0.3, interrupt_grace_s=0.3, max_concurrency=3)

    with pytest.raises(QueryTimeout) as exc:
        eng._run_leased(lambda cur: time.sleep(20))   # sleep: el interrupt no lo alcanza
    assert exc.value.wedged is True

    assert eng.wedged is False, "perder 1 de 3 slots NO es un motor muerto"
    assert eng.concurrencia()["slots_perdidos"] == 1
    _, rows, _, _ = eng.query_typed("SELECT 42 AS n", 10)
    assert rows == [{"n": 42}]


def test_el_slot_perdido_se_RECUPERA_si_la_query_termina_tarde():
    """Un atasco temporal no debe volverse permanente: cuando el hilo por fin sale,
    su slot vuelve al pool y el contador de perdidos baja."""
    eng = _motor(query_timeout_s=0.3, interrupt_grace_s=0.3, max_concurrency=2)

    with pytest.raises(QueryTimeout):
        eng._run_leased(lambda cur: time.sleep(1.2))
    assert eng.concurrencia()["slots_perdidos"] == 1

    plazo = time.monotonic() + 5
    while time.monotonic() < plazo and eng.concurrencia()["slots_perdidos"] != 0:
        time.sleep(0.05)
    c = eng.concurrencia()
    assert c["slots_perdidos"] == 0, "el slot no volvió al pool"
    assert c["en_vuelo"] == 0


# ── 4 · el techo existe y se respeta ──────────────────────────────────────────

def test_pasado_el_techo_se_falla_RAPIDO_en_vez_de_encolarse():
    """El fail-fast no desaparece con el pool: se mueve al techo. Lo que se fija es
    que el request nº N+1 se rinda en ~lock_timeout_s, no que espere sin límite."""
    eng = _motor(max_concurrency=1, lock_timeout_s=0.3, query_timeout_s=30.0)
    arrancó = threading.Event()

    def ocupar():
        arrancó.set()
        try:
            eng.query_typed(LENTA, 10)
        except Exception:  # noqa: BLE001 — sólo mantiene el slot tomado
            pass

    hilo = threading.Thread(target=ocupar, daemon=True)
    hilo.start()
    arrancó.wait(timeout=5)
    time.sleep(0.5)

    t0 = time.monotonic()
    with pytest.raises(EngineBusy, match="engine_busy"):
        eng.query_typed("SELECT 1", 10)
    esperó = time.monotonic() - t0
    assert esperó < 3.0, f"esperó {esperó:.1f}s — debería rendirse en ~0.3s"


def test_health_PUBLICA_la_concurrencia_y_la_llave_de_storage(monkeypatch):
    """Las dos cifras que hay que poder mirar sin entrar al contenedor.

    `slots_perdidos` es el estado intermedio que antes no existía (o sano, o muerto), y
    `storage_credential` es el hecho que en producción nadie podía comprobar: la
    variable RO estaba puesta y su valor era el de la RW."""
    from fastapi.testclient import TestClient

    import app.main as main_mod
    from app.config import get_settings

    for k, v in {
        "LAKEHOUSE_REST_URI": "http://localhost:8181/catalog",
        "LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI": "http://localhost:8080/token",
        "LAKEHOUSE_CATALOG_CREDENTIAL": "id:secret",
        "LAKEHOUSE_S3_ENDPOINT": "http://localhost:9000",
        "LAKEHOUSE_S3_ACCESS_KEY_ID": "k",
        "LAKEHOUSE_S3_SECRET_ACCESS_KEY": "s",
    }.items():
        monkeypatch.setenv(k, v)
    get_settings.cache_clear()

    eng = DuckEngine(duckdb.connect(), "lake", max_concurrency=3,
                     storage_credential="shared_read_write")
    monkeypatch.setattr(main_mod, "build_engine", lambda settings: eng)
    try:
        with TestClient(main_mod.app) as client:
            cuerpo = client.get("/health").json()
        assert cuerpo["concurrencia"] == {
            "max": 3, "en_vuelo": 0, "slots_perdidos": 0, "cursores_libres": 0,
        }
        assert cuerpo["storage_credential"] == "shared_read_write"
    finally:
        get_settings.cache_clear()


def test_la_contabilidad_del_pool_vuelve_a_CERO():
    """Un contador de concurrencia que se descuadra falla en silencio y creciendo:
    el servicio se va estrangulando sin que nada lo diga. Se comprueba que tras una
    tanda —éxitos y errores mezclados— el pool queda como estaba."""
    eng = _motor(max_concurrency=4)
    for i in range(6):
        eng.query_typed(f"SELECT {i} AS n", 10)
        with pytest.raises(Exception):
            eng.query_typed("SELECT * FROM no_existe_de_verdad", 10)

    c = eng.concurrencia()
    assert c["en_vuelo"] == 0
    assert c["slots_perdidos"] == 0
    # Los cursores se REUTILIZAN: 6+6 queries no crean 12 sesiones.
    assert 0 < c["cursores_libres"] <= 4
