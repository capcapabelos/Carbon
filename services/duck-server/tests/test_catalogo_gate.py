"""M3 · F1 — el gate HTTP: el catálogo del motor no contesta preguntas (H·B).

Los unitarios de `test_sqlast.py` fijan QUIÉN se delata. Esto fija que la puerta
RESPONDE 403, que es donde se midió el agujero: el 2026-08-01, con `resolve_mode=
enforce` ya puesto y una rebanada de UNA tabla, esta petición devolvía 200 y las 144
tablas del lago, de todos los workspaces.

`enforce` rechaza · `shadow` deja pasar y anota — igual que el resto de M2c: una
comprobación nueva no cambia de comportamiento a quien aún no ha flipeado.
"""

from __future__ import annotations

import duckdb
import pytest

_ENV_MINIMO = {
    "LAKEHOUSE_REST_URI": "http://localhost:8181/catalog",
    "LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI": "http://localhost:8080/token",
    "LAKEHOUSE_CATALOG_CREDENTIAL": "id:secret",
    "LAKEHOUSE_S3_ENDPOINT": "http://localhost:9000",
    "LAKEHOUSE_S3_ACCESS_KEY_ID": "k",
    "LAKEHOUSE_S3_SECRET_ACCESS_KEY": "s",
}

FQN = 'lake."main.test".ds_38b26211ad93416da1eaf66aa519b3c5'
#: El caso EXACTO que se midió: una tabla autorizada + una pregunta al catálogo.
SQL_MEDIDO = "SELECT (SELECT count(*) FROM (SHOW ALL TABLES)) AS x, count(*) AS n FROM ventas"


@pytest.fixture()
def cliente(monkeypatch):
    from fastapi.testclient import TestClient

    import app.main as main_mod
    from app.config import get_settings
    from app.duck import DuckEngine

    for k, v in _ENV_MINIMO.items():
        monkeypatch.setenv(k, v)
    get_settings.cache_clear()

    eng = DuckEngine(duckdb.connect(), "lake", query_timeout_s=10.0, lock_timeout_s=5.0)
    monkeypatch.setattr(main_mod, "build_engine", lambda settings: eng)
    try:
        with TestClient(main_mod.app) as c:
            yield c
    finally:
        get_settings.cache_clear()


def _pedir(cliente, sql, modo="enforce"):
    return cliente.post("/query", json={
        "sql": sql,
        "logical_sql": sql,
        "catalog_slice": {"ventas": FQN},
        "resolve_mode": modo,
        "max_rows": 5,
    })


def test_enforce_RECHAZA_la_pregunta_al_catalogo_del_motor(cliente):
    r = _pedir(cliente, SQL_MEDIDO)
    assert r.status_code == 403
    d = r.json()["detail"]
    assert d["error_type"] == "catalogo_no_autorizado"
    assert any("SHOW" in c for c in d["constructos"])


def test_enforce_RECHAZA_las_funciones_de_tabla_no_permitidas(cliente):
    r = _pedir(cliente, "SELECT * FROM read_parquet('s3://ajeno/x.parquet')")
    assert r.status_code == 403
    assert r.json()["detail"]["error_type"] == "catalogo_no_autorizado"


def test_en_shadow_NO_cambia_el_comportamiento(cliente):
    """Una comprobación nueva no puede romperle la query a quien aún no ha flipeado."""
    r = _pedir(cliente, SQL_MEDIDO, modo="shadow")
    assert r.status_code != 403


def test_una_lectura_normal_no_se_ve_afectada(cliente):
    """Y el control que impide que el gate se convierta en «rechaza todo»."""
    r = _pedir(cliente, "SELECT 1 AS n")
    assert r.status_code == 200
