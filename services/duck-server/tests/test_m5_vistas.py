"""M5 · N4 · UNA VISTA SE PUEDE LEER — la regresión que faltaba.

Lo encontró el gate de N4 al pedirle al motor la FORMA de la única vista del sistema:

    SELECT * FROM gold_order_risk_episodes
      →  403 tabla_no_autorizada   (en producción, con `enforce`)

El motivo: en `enforce` se resolvía `logical_sql` —el SQL que tecleó el usuario— y ahí
la vista aparece por su NOMBRE, que nunca está en la rebanada porque la rebanada son
sus tablas BASE. Y de haber estado, se habría ejecutado el lógico resuelto: sin la
expansión, o sea contra una tabla que no existe.

Estos tests fijan la forma exacta que produce el plan al expandir una vista:

    WITH "v" AS ( <cuerpo, con SUS propias CTEs y las tablas base> )
    SELECT * FROM "v"

y el invariante de gobernanza que el defecto rompía: **las tablas de dentro del cuerpo
de la vista SÍ se comprueban contra la rebanada**.
"""

from __future__ import annotations

import duckdb
import pytest

from app import sqlast
from app.duck import DuckEngine


@pytest.fixture()
def motor() -> DuckEngine:
    return DuckEngine(duckdb.connect(), "lake")


REBANADA = {
    "ventas": 'lake."main.test"."ds_aaa"',
    "clientes": 'lake."main.test"."ds_bbb"',
}


def test_una_vista_expandida_resuelve_entera(motor: DuckEngine) -> None:
    """La forma que produce `buildDuckReadPlan`: la vista es una CTE."""
    sql = 'WITH "v" AS (SELECT * FROM ventas) SELECT count(*) FROM "v"'
    resuelto, sin_resolver, _ = motor.resolver(sql, REBANADA)
    assert sin_resolver == [], "la tabla base de la vista está autorizada"
    assert resuelto is not None
    assert "ds_aaa" in resuelto, "la base se reescribió a su identidad física"
    # El motor reimprime el identificador sin comillas cuando no las necesita: lo que
    # se fija es que el NOMBRE de la CTE sobreviva, no cómo lo cite la impresora.
    assert " v " in f" {resuelto} " or "v AS" in resuelto, "el nombre de la CTE NO se reescribe"


def test_una_vista_con_CTEs_PROPIAS_dentro(motor: DuckEngine) -> None:
    """El caso real: el cuerpo de la vista trae su propio `WITH` anidado."""
    sql = (
        'WITH "v" AS ('
        "  with oi as (select order_id, count(*) n from ventas group by order_id),"
        "       cli as (select * from clientes)"
        "  select oi.order_id, cli.* from oi join cli on true"
        ') SELECT * FROM "v"'
    )
    resuelto, sin_resolver, _ = motor.resolver(sql, REBANADA)
    assert sin_resolver == []
    assert resuelto is not None
    assert "ds_aaa" in resuelto and "ds_bbb" in resuelto


def test_LA_GOBERNANZA_ve_dentro_del_cuerpo_de_la_vista(motor: DuckEngine) -> None:
    """⭐ El invariante que el defecto rompía.

    Si se resolviera el SQL LÓGICO (`SELECT * FROM v`), una tabla no autorizada
    escondida DENTRO del cuerpo de la vista no la miraría nadie. Resolviendo el SQL
    que se va a ejecutar, se delata.
    """
    sql = 'WITH "v" AS (SELECT * FROM ventas JOIN ajena ON true) SELECT * FROM "v"'
    _, sin_resolver, _ = motor.resolver(sql, REBANADA)
    assert sin_resolver == ["ajena"], "la tabla de dentro del cuerpo se delata"


def test_el_nombre_de_la_vista_NO_necesita_estar_en_la_rebanada(motor: DuckEngine) -> None:
    """Una vista no tiene identidad física: meterla en la rebanada sería inventarle
    una. Lo que se autoriza son sus tablas base."""
    sql = 'WITH "gold_algo" AS (SELECT * FROM ventas) SELECT * FROM "gold_algo"'
    _, sin_resolver, _ = motor.resolver(sql, REBANADA)
    assert "gold_algo" not in sin_resolver


def test_el_ambito_de_una_CTE_no_se_escapa(motor: DuckEngine) -> None:
    """Una CTE llamada como una tabla real NO la sustituye fuera de su ámbito."""
    ast = sqlast.serializar(duckdb.connect(), "WITH ventas AS (SELECT 1 AS x) SELECT * FROM ventas")
    refs = sqlast.refs_de_tabla(ast)
    assert refs == [], "dentro de su ámbito, `ventas` es la CTE y no la tabla"
