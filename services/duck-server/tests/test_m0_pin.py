"""M0 · El motor tiene que ser EL QUE CREEMOS (2026-07-31).

Tres invariantes, y las tres nacen de fallos reales de esta sesión:

  1. **El pin de extensiones.** `duckdb==1.5.4` está pineado, pero las extensiones NO
     van dentro del paquete: se resuelven aparte. Medido: `LOAD iceberg` arrastra
     `avro` de forma transitiva, y el Dockerfile sólo hacía `INSTALL` de otras tres —
     así que `avro` se descargaba en cada arranque en frío. Una versión que puede
     moverse sin que nadie toque el repo invalida la tesis «un solo parser».

  2. **La estrictez se DECLARA.** Coincida o no con el default. `SUPPORT_NESTED_NAMESPACES`
     nos enseñó lo que cuesta que un default ajeno gobierne nuestro comportamiento.

  3. **Los errores vienen estructurados**, no se adivinan con una regex.
"""

from __future__ import annotations

import json

import duckdb
import pytest

from app.config import Settings
from app.duck import (
    apply_dialect_contract,
    loaded_extensions,
    parse_duck_error,
    verify_extension_pin,
)


def _settings(**kw) -> Settings:
    base = dict(
        lakehouse_rest_uri="http://x/catalog",
        lakehouse_catalog_oauth2_server_uri="http://x/token",
        lakehouse_catalog_credential="id:secret",
        lakehouse_s3_endpoint="http://x",
        lakehouse_s3_access_key_id="k",
        lakehouse_s3_secret_access_key="s",
    )
    base.update(kw)
    return Settings(**base)


# ── 1 · el pin ────────────────────────────────────────────────────────────────

def test_sin_manifiesto_avisa_pero_no_tumba(caplog):
    """Dev local y tests: el pin es propiedad de la IMAGEN, no del código."""
    con = duckdb.connect()
    verify_extension_pin(con, _settings(duckdb_extension_dir=None))  # no lanza


def test_manifiesto_que_CASA_pasa(tmp_path):
    con = duckdb.connect()
    con.execute("INSTALL icu"); con.execute("LOAD icu")
    real = loaded_extensions(con)
    (tmp_path / "manifest.json").write_text(json.dumps(real), encoding="utf-8")
    verify_extension_pin(con, _settings(duckdb_extension_dir=str(tmp_path)))  # no lanza


def test_version_DISTINTA_a_la_imagen_falla_ruidosamente(tmp_path):
    """El caso que importa: algo se bajó en runtime ⇒ el motor no es el que creemos."""
    con = duckdb.connect()
    con.execute("INSTALL icu"); con.execute("LOAD icu")
    real = loaded_extensions(con)
    assert real, "el test necesita al menos una extensión de repositorio"
    falseado = {n: "version-de-otro-build" for n in real}
    (tmp_path / "manifest.json").write_text(json.dumps(falseado), encoding="utf-8")
    with pytest.raises(RuntimeError, match="extension_pin_violado"):
        verify_extension_pin(con, _settings(duckdb_extension_dir=str(tmp_path)))


def test_extension_AUSENTE_del_manifiesto_falla(tmp_path):
    """Una extensión que aparece en runtime y no estaba en el build = descarga."""
    con = duckdb.connect()
    con.execute("INSTALL icu"); con.execute("LOAD icu")
    (tmp_path / "manifest.json").write_text("{}", encoding="utf-8")
    with pytest.raises(RuntimeError, match="ausente"):
        verify_extension_pin(con, _settings(duckdb_extension_dir=str(tmp_path)))


# ── 2 · la estrictez declarada ────────────────────────────────────────────────

def test_el_contrato_deja_los_ajustes_donde_dice_la_spec():
    con = duckdb.connect()
    apply_dialect_contract(con)
    lee = lambda n: con.execute(f"SELECT current_setting('{n}')").fetchone()[0]
    assert lee("old_implicit_casting") is False
    assert lee("ieee_floating_point_ops") is True
    assert lee("scalar_subquery_error_on_multiple_rows") is True
    assert lee("errors_as_json") is True


@pytest.mark.parametrize("sql", [
    "SELECT 2147483647::INTEGER + 1",   # desbordamiento
    "SELECT 'abc'::INTEGER",            # cast inválido
    "SELECT 300::TINYINT",              # cast estrechante
    "SELECT '2026-02-30'::DATE",        # fecha imposible
])
def test_ANSI_donde_Spark4_rompio_compatibilidad(sql):
    """Estos cuatro LANZAN — es el contrato, y hay que notarlo si algún día cambia."""
    con = duckdb.connect()
    apply_dialect_contract(con)
    with pytest.raises(Exception):
        con.execute(sql).fetchone()


def test_la_divergencia_PUBLICADA_sigue_siendo_la_que_documentamos():
    """División por cero NO lanza, y no hay palanca. Está publicado en la spec.

    Este test existe para que, si un día DuckDB lo cambia, nos enteremos por un fallo
    y actualicemos el documento — en vez de que la documentación se vuelva mentira.
    """
    con = duckdb.connect()
    apply_dialect_contract(con)
    assert con.execute("SELECT 1 / 0").fetchone()[0] == float("inf")
    assert con.execute("SELECT 1 % 0").fetchone()[0] is None


# ── 3 · errores estructurados ─────────────────────────────────────────────────

def test_el_error_trae_tipo_subtipo_y_posicion_del_MOTOR():
    con = duckdb.connect()
    apply_dialect_contract(con)
    try:
        con.execute("SELECT * FROM tabla_que_no_existe")
        pytest.fail("debería haber lanzado")
    except Exception as err:
        d = parse_duck_error(err)
    assert d["error_type"] == "Catalog", d          # del motor, no de la clase Python
    assert d.get("error_subtype") == "MISSING_ENTRY"
    assert isinstance(d.get("position"), int)
    assert "tabla_que_no_existe" in d["message"]


def test_error_de_sintaxis_se_clasifica_como_Parser():
    con = duckdb.connect()
    apply_dialect_contract(con)
    try:
        con.execute("SELECT 1 +")
        pytest.fail("debería haber lanzado")
    except Exception as err:
        d = parse_duck_error(err)
    assert d["error_type"] == "Parser"
    assert d.get("error_subtype") == "SYNTAX_ERROR"


def test_sin_errors_as_json_sigue_funcionando(caplog):
    """No se rompe el camino viejo: dev local puede no tener el ajuste puesto."""
    con = duckdb.connect()  # sin apply_dialect_contract
    try:
        con.execute("SELECT * FROM tampoco_existe")
        pytest.fail("debería haber lanzado")
    except Exception as err:
        d = parse_duck_error(err)
    assert d["message"], d
    assert "detail" in d


# ── 4 · no-finitos: JSON no los tiene, y parecía éxito ────────────────────────

def test_infinity_y_nan_salen_como_STRING_y_el_JSON_es_parseable():
    """El fallo medido en prod: `SELECT 1/0` daba HTTP 200 con cuerpo imparseable.

    `json.dumps` de Python emite `Infinity`/`NaN` crudos y `JSON.parse` los rechaza —
    éxito aparente, dato inalcanzable. Es el peor tipo de fallo.
    """
    from app.duck import DuckEngine

    con = duckdb.connect()
    apply_dialect_contract(con)
    eng = DuckEngine(con, "lake", query_timeout_s=30.0, lock_timeout_s=5.0)
    # `normal` es DOUBLE explícito: un `1.5` pelado es DECIMAL, y los decimales ya se
    # serializan como string por PRECISIÓN (comportamiento previo, correcto). Aquí se
    # prueba el flotante, no aquello.
    _, rows, _, _ = eng.query_typed(
        "SELECT 1/0 AS pos, -1/0 AS neg, 0.0/0.0 AS nan, 1.5::DOUBLE AS normal", 10
    )
    assert rows[0] == {"pos": "Infinity", "neg": "-Infinity", "nan": "NaN", "normal": 1.5}
    # Lo que de verdad se fija: que el sobre viaje.
    assert json.loads(json.dumps(rows, default=str)) == rows


def test_no_se_confunde_un_infinito_con_un_NULL():
    """`null` habría borrado la evidencia de la única divergencia ANSI publicada."""
    from app.duck import DuckEngine

    con = duckdb.connect()
    apply_dialect_contract(con)
    eng = DuckEngine(con, "lake", query_timeout_s=30.0, lock_timeout_s=5.0)
    _, rows, _, _ = eng.query_typed("SELECT 1/0 AS inf, NULL::DOUBLE AS nulo", 10)
    assert rows[0]["inf"] == "Infinity"
    assert rows[0]["nulo"] is None
