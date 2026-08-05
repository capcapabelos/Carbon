"""P2 · El warehouse del inquilino viaja en la peticion — y no se ignora.

La mitad de P2 que no puede esperar a F-B (un adjunto por warehouse) es esta: que
duck-server **sepa** que le estan pidiendo otro warehouse.

Sin el campo, Pydantic descarta lo que no conoce. O sea que el dia que Node
empiece a resolver el inquilino, duck-server ignoraria el dato en silencio y
seguiria sirviendo el compartido: Node creeria estar aislando, la respuesta
llegaria con datos de otro espacio, y no habria ni una linea de log. Un 409 es
ruidoso y reparable; una sustitucion silenciosa solo se descubre auditando.
"""

from __future__ import annotations

import duckdb
import pytest
from fastapi.testclient import TestClient

import app.main as main_mod
from app.config import get_settings
from app.duck import DuckEngine

_ENV = {
    "LAKEHOUSE_REST_URI": "http://localhost:8181/catalog",
    "LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI": "http://localhost:8080/token",
    "LAKEHOUSE_CATALOG_CREDENTIAL": "id:secret",
    "LAKEHOUSE_S3_ENDPOINT": "http://localhost:9000",
    "LAKEHOUSE_S3_ACCESS_KEY_ID": "k",
    "LAKEHOUSE_S3_SECRET_ACCESS_KEY": "s",
}
SERVIDO = "lakehouse"
AJENO = "carbon-prod-w-cbe70f742cc04373a32297ee5dfc237b"


@pytest.fixture
def cliente(monkeypatch):
    for k, v in _ENV.items():
        monkeypatch.setenv(k, v)
    get_settings.cache_clear()
    con = duckdb.connect()
    con.execute("ATTACH ':memory:' AS lake")
    con.execute("CREATE TABLE lake.t AS SELECT 1 AS x")
    eng = DuckEngine(con, "lake", max_concurrency=2, warehouse=SERVIDO)
    monkeypatch.setattr(main_mod, "build_engine", lambda settings: eng)
    try:
        with TestClient(main_mod.app) as c:
            yield c
    finally:
        get_settings.cache_clear()


def test_sin_warehouse_todo_sigue_igual(cliente):
    """El caso de hoy: nadie manda el campo y no cambia nada. Es lo que permite
    que P2 entre sin tocar a nadie."""
    r = cliente.post("/query", json={"sql": "SELECT x FROM lake.t", "format": "json"})
    assert r.status_code == 200
    assert r.json()["rows"] == [{"x": 1}]


def test_el_warehouse_SERVIDO_se_acepta(cliente):
    """Mandar el que ya se sirve es un no-op explicito, no un error: es lo que
    hara Node en cuanto se encienda el enrutado, para los inquilinos que aun no
    tengan espacio propio."""
    r = cliente.post("/query", json={"sql": "SELECT x FROM lake.t", "warehouse": SERVIDO})
    assert r.status_code == 200


def test_UN_WAREHOUSE_AJENO_se_RECHAZA_no_se_sustituye(cliente):
    """⭐ El invariante. Lo que NO puede pasar es un 200 con datos del compartido."""
    r = cliente.post("/query", json={"sql": "SELECT x FROM lake.t", "warehouse": AJENO})
    assert r.status_code == 409, "un warehouse que no se sirve NO puede devolver datos"
    d = r.json()["detail"]
    assert d["error_type"] == "warehouse_no_servido"
    assert d["warehouse_servido"] == SERVIDO
    assert d["warehouse_pedido"] == AJENO


def test_el_rechazo_ocurre_ANTES_de_ejecutar_nada(cliente):
    """Con SQL invalido y warehouse ajeno tiene que ganar el 409, no el 400 de
    parseo: si el orden fuera el contrario, habria rutas de salida que tocan el
    warehouse equivocado antes de comprobar de quien es la peticion."""
    r = cliente.post("/query", json={"sql": "SELEC 1", "warehouse": AJENO})
    assert r.status_code == 409


def test_una_ESCRITURA_a_un_warehouse_ajeno_tambien_se_rechaza(cliente):
    r = cliente.post("/query", json={
        "sql": "CREATE TABLE lake.nueva (i INT)",
        "warehouse": AJENO, "allow_writes": True, "write_target": "lake.nueva",
    })
    assert r.status_code == 409


def test_health_PUBLICA_que_warehouse_sirve(cliente):
    """Sin esto el contrato del 409 no es verificable desde fuera: no habria forma
    de saber contra que se esta comparando."""
    assert cliente.get("/health").json()["warehouse"] == SERVIDO
