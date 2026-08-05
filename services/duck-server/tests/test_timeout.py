"""Los relojes de ejecución del motor (2026-07-31).

Lo que se fija aquí es el fallo REAL que costó una tarde: una query atascada
esperando a la red del storage retenía el único lock de la conexión para siempre,
todos los requests siguientes se encolaban detrás sin límite, y `/health` seguía
devolviendo 200 porque era el único endpoint que no tocaba la conexión.

Tres invariantes:
  1. una query que se pasa de tiempo se INTERRUMPE (no cuelga al proceso);
  2. quien no consigue turno falla RÁPIDO (EngineBusy) en vez de encolarse;
  3. si la query ignora el interrupt, el motor se declara `wedged` — y a partir
     de ahí lo dice, en vez de aparentar salud.
"""

from __future__ import annotations

import threading
import time

import duckdb
import pytest

from app.duck import DuckEngine, EngineBusy, QueryTimeout


def _engine(**kw) -> DuckEngine:
    con = duckdb.connect()
    kw.setdefault("query_timeout_s", 0.5)
    kw.setdefault("lock_timeout_s", 0.3)
    kw.setdefault("interrupt_grace_s", 2.0)
    # P1 · Los relojes se prueban con UN solo cursor a propósito: lo que se fija aquí
    # es el comportamiento del reloj, no el del pool (eso vive en test_pool.py). Con
    # el default de 8 slots, «ocupar el motor» exigiría lanzar ocho queries lentas y
    # el test mediría otra cosa sin decirlo.
    kw.setdefault("max_concurrency", 1)
    return DuckEngine(con, "lake", **kw)


# ── 1 · la query se acota ─────────────────────────────────────────────────────

def test_query_rapida_pasa_sin_tocar_nada():
    eng = _engine()
    cols, rows, total, truncated = eng.query_typed("SELECT 1 AS n", 10)
    assert rows == [{"n": 1}]
    assert total == 1 and not truncated
    assert not eng.wedged


def test_query_lenta_se_interrumpe_y_da_timeout():
    eng = _engine(query_timeout_s=0.4)
    # range(...) grande = trabajo real DENTRO del motor → interrumpible.
    with pytest.raises(QueryTimeout) as exc:
        eng.query_typed("SELECT count(*) FROM range(100000000000)", 10)
    assert "query_timeout" in str(exc.value)


def test_tras_interrumpir_el_motor_SIGUE_sirviendo():
    """El punto entero del interrupt: la conexión se recupera. Si tras un timeout
    el motor quedara inservible, no habríamos arreglado nada."""
    eng = _engine(query_timeout_s=0.4)
    with pytest.raises(QueryTimeout):
        eng.query_typed("SELECT count(*) FROM range(100000000000)", 10)
    assert not eng.wedged, "una query interrumpible NO debe marcar la conexión atascada"
    _, rows, _, _ = eng.query_typed("SELECT 42 AS n", 10)
    assert rows == [{"n": 42}]


# ── 2 · el turno se acota ─────────────────────────────────────────────────────

def test_sin_turno_falla_rapido_en_vez_de_encolarse():
    eng = _engine(query_timeout_s=30.0, lock_timeout_s=0.3)
    arrancó = threading.Event()

    def ocupar():
        arrancó.set()
        try:
            eng.query_typed("SELECT count(*) FROM range(100000000000)", 10)
        except Exception:  # noqa: BLE001 — sólo mantiene la conexión ocupada
            pass

    hilo = threading.Thread(target=ocupar, daemon=True)
    hilo.start()
    arrancó.wait(timeout=5)
    time.sleep(0.2)  # deja que tome el lock

    t0 = time.monotonic()
    with pytest.raises(EngineBusy):
        eng.query_typed("SELECT 1", 10)
    esperó = time.monotonic() - t0
    # Lo que se fija NO es que falle: es que falle PRONTO.
    assert esperó < 3.0, f"esperó {esperó:.1f}s — debería rendirse en ~0.3s"


# ── 3 · el atasco se declara ──────────────────────────────────────────────────

def test_query_que_ignora_el_interrupt_marca_wedged_y_cierra_la_puerta():
    """Simula lo que pasó de verdad: trabajo que NO está dentro del motor (una
    espera de red), así que el interrupt de DuckDB no lo alcanza.

    Con UN solo cursor, perderlo es perderlo todo — y eso se sigue diciendo. Con
    varios ya no (test_pool.py), que es justo lo que P1 vino a cambiar."""
    eng = _engine(query_timeout_s=0.3, interrupt_grace_s=0.3, max_concurrency=1)

    with pytest.raises(QueryTimeout) as exc:
        eng._run_leased(lambda cur: time.sleep(30))
    assert exc.value.wedged is True
    assert eng.wedged is True

    # Y a partir de aquí no se acepta trabajo nuevo: se dice que está atascado.
    with pytest.raises(EngineBusy, match="engine_wedged"):
        eng.query_typed("SELECT 1", 10)


_ENV_MINIMO = {
    "LAKEHOUSE_REST_URI": "http://localhost:8181/catalog",
    "LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI": "http://localhost:8080/token",
    "LAKEHOUSE_CATALOG_CREDENTIAL": "id:secret",
    "LAKEHOUSE_S3_ENDPOINT": "http://localhost:9000",
    "LAKEHOUSE_S3_ACCESS_KEY_ID": "k",
    "LAKEHOUSE_S3_SECRET_ACCESS_KEY": "s",
}


def test_health_reporta_degradado_cuando_esta_wedged(monkeypatch):
    """El fallo de observabilidad: el proceso vivo NO es el motor sano."""
    from fastapi.testclient import TestClient

    import app.main as main_mod
    from app.config import get_settings

    for k, v in _ENV_MINIMO.items():
        monkeypatch.setenv(k, v)
    get_settings.cache_clear()

    eng = _engine()
    # El arranque real ATTACHea contra la red; aquí sólo interesa el reporte.
    monkeypatch.setattr(main_mod, "build_engine", lambda settings: eng)

    try:
        with TestClient(main_mod.app) as client:
            assert client.get("/health").status_code == 200
            # P1 · `wedged` ya no es una bandera: es «se han perdido TODOS los slots».
            eng._perdidos = eng._max_concurrency
            r = client.get("/health")
            assert r.status_code == 503
            assert r.json()["engine"] == "wedged"
    finally:
        get_settings.cache_clear()
