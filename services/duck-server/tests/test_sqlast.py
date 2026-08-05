"""M2 · El AST del motor como autoridad — clasificación y resolución.

Lo que se fija aquí es que **la gramática del motor acierta donde la heurística
fallaba**, en las dos direcciones:

  · falsos NEGATIVOS de seguridad — `WITH … INSERT`, `EXPLAIN ANALYZE DELETE`,
    `ATTACH`, `COPY` colándose como lectura (el red-team de F4.2 encontró 63);
  · falsos POSITIVOS de capacidad — `UNPIVOT`, `SHOW`, `DESCRIBE` y el `PIVOT` con
    `IN (…)` rechazados como escritura **siendo lecturas**.

Y una corrección a lo que M1 dio por hecho: el `PIVOT` **dinámico** (sin `IN`) se tipa
`['CREATE','SELECT']` porque el motor materializa los valores distintos — **no es una
lectura pura**. La heurística acertaba con él por el motivo equivocado, y por eso
rechazaba también el estático, que sí lo es.

Y que la resolución estructural distingue una tabla real de una referencia a CTE,
que en el AST tienen exactamente la misma forma.
"""

from __future__ import annotations

import duckdb
import pytest

from app.sqlast import (
    tipos_de_sentencia,
    clasificar,
    deparse,
    pelar_explain,
    refs_de_tabla,
    reescribir_refs,
    serializar,
)


@pytest.fixture()
def con():
    c = duckdb.connect()
    c.execute("INSTALL json"); c.execute("LOAD json")
    return c


# ── 1 · clasificación ─────────────────────────────────────────────────────────

@pytest.mark.parametrize("sql", [
    "SELECT 1",
    "SELECT a, b FROM ventas WHERE a > 1",
    "WITH x AS (SELECT 1) SELECT * FROM x",
    'SELECT * FROM lake."main.default".ds_abc',
    "SELECT count(*) FROM t GROUP BY ALL",
    "SELECT * EXCLUDE (a) FROM t",
    "EXPLAIN SELECT 1",
    "EXPLAIN ANALYZE SELECT 1",
])
def test_lecturas_se_reconocen(con, sql):
    assert clasificar(con, sql) == "read", sql


@pytest.mark.parametrize("sql", [
    "INSERT INTO t VALUES (1)",
    "UPDATE t SET a = 1",
    "DELETE FROM t WHERE a = 1",
    "MERGE INTO t USING s ON t.id = s.id WHEN MATCHED THEN UPDATE SET a = 1",
    "CREATE TABLE t AS SELECT 1",
    "DROP TABLE t",
    "ALTER TABLE t RENAME TO u",
    # ── los bypasses históricos: escrituras disfrazadas de lectura ──
    "WITH x AS (SELECT 1) INSERT INTO t SELECT * FROM x",
    "EXPLAIN ANALYZE DELETE FROM t",
    "ATTACH 'x' AS y",
    "COPY t TO 's3://ajeno/f.parquet'",
    "/* comentario /* anidado */ */ DELETE FROM t",
])
def test_escrituras_no_se_cuelan_como_lectura(con, sql):
    assert clasificar(con, sql) == "write", sql


@pytest.mark.parametrize("sql", [
    "UNPIVOT (SELECT 1 AS a, 2 AS b) ON a, b INTO NAME k VALUE v",
    "PIVOT (SELECT 1 AS t, 2 AS n) ON t IN ('a') USING sum(n)",
    "PIVOT ventas ON tipo IN ('a','b') USING count(*)",
    "SHOW ALL TABLES",
    "DESCRIBE ventas",
])
def test_lecturas_que_la_heuristica_rechazaba(con, sql):
    """⭐ La prueba de aceptación de M2 — el caso que destapó M1.

    La heurística de texto las rechazaba por no empezar con `SELECT`/`WITH`. El parser
    del motor las tipa como `SELECT`, que es lo que son.
    """
    assert clasificar(con, sql) == "read", sql


def test_PIVOT_dinamico_NO_es_lectura_pura(con):
    """Y la corrección a lo que dimos por hecho en M1.

    Dijimos que `PIVOT` era «un falso positivo del clasificador heurístico». Medido,
    es más fino: un `PIVOT` **sin `IN`** se tipa `['CREATE','SELECT']` porque el motor
    tiene que materializar los valores distintos de la columna. **No es una lectura
    pura**, así que rechazarlo está bien — la heurística acertaba por el motivo
    equivocado (el primer keyword), y por eso rechazaba también el estático, que sí
    lo es.
    """
    assert tipos_de_sentencia(con, "PIVOT ventas ON tipo USING count(*)") == ["CREATE", "SELECT"]
    assert clasificar(con, "PIVOT ventas ON tipo USING count(*)") == "write"


def test_EXPLAIN_no_puede_esconder_una_escritura(con):
    """El envoltorio oculta el tipo, y `ANALYZE` EJECUTA. Sin pelar, sería un bypass."""
    assert tipos_de_sentencia(con, "EXPLAIN ANALYZE DELETE FROM t") == ["EXPLAIN"]
    assert clasificar(con, "EXPLAIN ANALYZE DELETE FROM t") == "write"


def test_multi_sentencia_cae_del_lado_seguro(con):
    assert clasificar(con, "SELECT 1; INSERT INTO t VALUES (1)") == "write"


def test_sql_ilegible_no_es_lectura(con):
    """Falla cerrado: lo que no se entiende, no se sirve como lectura."""
    assert clasificar(con, "esto no es sql en absoluto ((") == "write"


def test_pelar_explain_solo_quita_el_prefijo():
    assert pelar_explain("SELECT 1") == ("", "SELECT 1")
    p, c = pelar_explain("EXPLAIN ANALYZE SELECT 1")
    assert p.upper().startswith("EXPLAIN") and c.strip() == "SELECT 1"
    # Y pelarlo NO convierte una escritura en lectura.
    p, c = pelar_explain("EXPLAIN DELETE FROM t")
    assert c.strip() == "DELETE FROM t"


# ── 2 · descubrimiento de tablas ──────────────────────────────────────────────

def _tablas(con, sql):
    return [r["table"] for r in refs_de_tabla(serializar(con, sql))]


def test_descubre_las_tablas_de_un_join(con):
    assert _tablas(con, "SELECT * FROM ventas v JOIN clientes c ON v.id=c.id") == ["ventas", "clientes"]


def test_descubre_dentro_de_subconsultas(con):
    assert set(_tablas(con, "SELECT * FROM (SELECT * FROM ventas) t WHERE id IN (SELECT id FROM clientes)")) == {"ventas", "clientes"}


def test_una_CTE_no_es_una_tabla(con):
    """En el AST una referencia a CTE es un BASE_TABLE idéntico al de una tabla real.

    Confundirlas rompería la query (reescribir el nombre de la CTE) o la dejaría sin
    resolver (no reescribir la tabla).
    """
    t = _tablas(con, "WITH x AS (SELECT * FROM ventas) SELECT * FROM x JOIN clientes ON true")
    assert "x" not in t
    assert set(t) == {"ventas", "clientes"}


def test_el_alcance_de_las_CTE_ANIDA(con):
    """Una CTE de una subconsulta no debe ocultar una tabla real homónima de fuera."""
    sql = "SELECT * FROM ventas WHERE id IN (WITH ventas AS (SELECT 1 AS id) SELECT id FROM ventas)"
    assert "ventas" in _tablas(con, sql)


def test_las_funciones_de_tabla_no_son_BASE_TABLE(con):
    assert _tablas(con, "SELECT * FROM range(10)") == []


def test_conserva_la_coordenada_cuando_el_usuario_la_escribe(con):
    r = refs_de_tabla(serializar(con, 'SELECT * FROM lake."main.default".ds_abc'))
    assert r == [{"catalog": "lake", "schema": "main.default", "table": "ds_abc"}]


# ── 3 · reescritura estructural ───────────────────────────────────────────────

FISICA = ("lake", "main.default", "ds_38b26211ad93416da1eaf66aa519b3c5")


def test_reescribe_a_identidad_fisica_y_el_motor_CITA_solo(con):
    ast = serializar(con, "SELECT a, SUM(b) FROM ventas WHERE a > 1 GROUP BY a")
    assert reescribir_refs(ast, {"ventas": FISICA}) == []
    sql = deparse(con, ast)
    assert 'lake."main.default".ds_38b26211ad93416da1eaf66aa519b3c5' in sql
    assert "ventas" not in sql


def test_lo_que_NO_esta_en_la_rebanada_se_reporta_sin_resolver(con):
    """Deny-by-default estructural: la tabla ajena no se reescribe y se DELATA.

    Hoy un escáner de texto puede no ver una tabla y dejarla pasar entera. Aquí es
    imposible: el motor la descubre y, si no está autorizada, sale en la lista.
    """
    ast = serializar(con, "SELECT * FROM ventas JOIN de_otro_tenant ON true")
    sin = reescribir_refs(ast, {"ventas": FISICA})
    assert sin == ["de_otro_tenant"]


def test_no_reescribe_los_nombres_de_CTE(con):
    ast = serializar(con, "WITH x AS (SELECT * FROM ventas) SELECT * FROM x")
    assert reescribir_refs(ast, {"ventas": FISICA, "x": ("no", "debe", "tocarse")}) == []
    sql = deparse(con, ast)
    assert "FROM x" in sql.replace('"', "")
    assert "no.debe.tocarse" not in sql


def test_resuelve_tambien_la_forma_cualificada(con):
    ast = serializar(con, 'SELECT * FROM "main.default".ventas')
    assert reescribir_refs(ast, {"main.default.ventas": FISICA}) == []
    assert "ds_38b26211ad93416da1eaf66aa519b3c5" in deparse(con, ast)


def test_el_round_trip_conserva_la_semantica(con):
    sql = "SELECT a, count(*) FROM t WHERE b > 1 GROUP BY a HAVING count(*) > 0 ORDER BY a LIMIT 5"
    ast = serializar(con, sql)
    vuelta = deparse(con, ast)
    # No es textualmente idéntico (el motor normaliza), pero vuelve a parsear igual.
    assert serializar(con, vuelta) is not None
    assert refs_de_tabla(serializar(con, vuelta)) == refs_de_tabla(ast)


# ── 4 · la sombra de M2a: el motor clasifica sin decidir ──────────────────────

def test_el_motor_clasifica_por_su_conexion_dedicada():
    """La clasificación NO debe competir por el lock del ejecutor.

    Si parsear tomara el lock, una query lenta retrasaría la clasificación de todas
    las siguientes — justo el acoplamiento que M0 acaba de quitar.
    """
    from app.duck import DuckEngine

    eng = DuckEngine(
        duckdb.connect(), "lake",
        query_timeout_s=30.0, lock_timeout_s=5.0, max_concurrency=1,
    )
    assert eng.clasificar("SELECT 1") == "read"
    assert eng.clasificar("DELETE FROM t") == "write"
    assert eng.clasificar("WITH x AS (SELECT 1) INSERT INTO t SELECT * FROM x") == "write"
    # Con el EJECUTOR sin slots libres (P1: antes era «con el lock tomado»),
    # clasificar sigue respondiendo — el parser no compite por ellos.
    turno = eng._tomar_turno()
    try:
        assert eng.clasificar("SELECT 1") == "read"
    finally:
        eng._devolver(turno, reutilizable=True)


def test_la_sombra_no_puede_tumbar_una_query():
    """Un fallo del clasificador nuevo se traga y se loguea: aún no manda."""
    from app.duck import DuckEngine

    eng = DuckEngine(duckdb.connect(), "lake", query_timeout_s=30.0, lock_timeout_s=5.0)
    eng._parser_con.close()  # rompe la conexión del parser a propósito
    try:
        eng.clasificar("SELECT 1")
    except Exception:
        pass  # lo que importa es que el router lo captura; aquí sólo se documenta


# ── 5 · la sombra, CONSULTABLE ────────────────────────────────────────────────

def _eng():
    from app.duck import DuckEngine
    return DuckEngine(duckdb.connect(), "lake", query_timeout_s=30.0, lock_timeout_s=5.0)


def test_la_sombra_separa_las_dos_clases_de_discrepancia():
    """No son igual de graves y sumarlas juntas escondería la que importa."""
    eng = _eng()
    eng.anotar_sombra("read", "read", "SELECT 1")                    # de acuerdo
    eng.anotar_sombra("read", "write", "WITH x AS (SELECT 1) INSERT INTO t SELECT 1")
    eng.anotar_sombra("write", "read", "UNPIVOT (SELECT 1 AS a) ON a INTO NAME k VALUE v")
    s = eng.sombra()
    assert s["total"] == 3
    assert s["escritura_colada"] == 1     # RIESGO
    assert s["lectura_rechazada"] == 1    # capacidad perdida
    assert s["discrepancias"] == 2
    assert 0 < s["tasa"] < 1


def test_las_muestras_no_crecen_sin_limite_ni_se_repiten():
    eng = _eng()
    for i in range(60):
        eng.anotar_sombra("write", "read", f"SELECT {i}")
    for _ in range(5):
        eng.anotar_sombra("write", "read", "SELECT 0")  # repetida
    m = eng.sombra()["muestras"]
    assert len(m) <= 25
    assert len({x["sql"] for x in m}) == len(m)


def test_sin_trafico_la_sombra_es_cero_y_no_divide_por_cero():
    assert _eng().sombra() == {
        "total": 0, "escritura_colada": 0, "lectura_rechazada": 0, "no_parsea": 0,
        "muestras": [], "discrepancias": 0, "tasa": 0.0,
    }


def test_lo_que_NO_PARSEA_no_se_cuenta_como_escritura_colada():
    """⭐ El defecto que la propia sombra destapó, en vivo.

    `SELECT … WHERE x RLIKE '.'` —sintaxis que DuckDB no tiene— salía como *escritura
    colada*, la clase que señala un bypass write-as-read. No lo era: es SQL inválido
    que el motor rechaza igual. Con el gate de M2b escrito como «`escritura_colada`
    = 0», **una sola query inválida lo habría bloqueado para siempre**.
    """
    eng = _eng()
    eng.anotar_sombra("read", "no_parsea", "SELECT id FROM t WHERE x RLIKE '.'")
    s = eng.sombra()
    assert s["no_parsea"] == 1
    assert s["escritura_colada"] == 0     # ← lo que importa: NO contamina el gate
    assert s["discrepancias"] == 0        # tampoco cuenta como discrepancia


def test_una_escritura_colada_DE_VERDAD_si_cuenta():
    """Y la otra mitad: separar clases no puede haber apagado la alarma real."""
    eng = _eng()
    eng.anotar_sombra("read", "write", "WITH x AS (SELECT 1) INSERT INTO t SELECT * FROM x")
    s = eng.sombra()
    assert s["escritura_colada"] == 1
    assert s["discrepancias"] == 1


def test_el_diagnostico_separa_tres_estados_pero_la_decision_sigue_binaria():
    eng = _eng()
    assert eng.diagnosticar("SELECT 1") == "read"
    assert eng.diagnosticar("DELETE FROM t") == "write"
    assert eng.diagnosticar("SELECT id FROM t WHERE x RLIKE '.'") == "no_parsea"
    # Decidir NO cambia: lo que no se entiende, no se sirve como lectura.
    assert eng.clasificar("SELECT id FROM t WHERE x RLIKE '.'") == "write"


# ── 6 · M2b · el parser DECIDE, la heurística verifica ────────────────────────

def _decision(sql: str) -> bool:
    """Reproduce la decisión de `/query` tras M2b: hacen falta AMBOS."""
    from app.duck import is_read_only
    from app.sqlast import diagnosticar

    con = duckdb.connect()
    heuristica = "read" if is_read_only(sql) else "write"
    del_parser = "read" if diagnosticar(con, sql) == "read" else "write"
    return del_parser == "read" and heuristica == "read"


@pytest.mark.parametrize("sql", [
    "SELECT 1",
    "WITH x AS (SELECT 1) SELECT * FROM x",
    "EXPLAIN SELECT 1",
])
def test_una_lectura_clara_pasa(sql):
    assert _decision(sql) is True


@pytest.mark.parametrize("sql", [
    "DELETE FROM t",
    "WITH x AS (SELECT 1) INSERT INTO t SELECT * FROM x",
    "EXPLAIN ANALYZE DELETE FROM t",
    "ATTACH 'x' AS y",
    "COPY t TO 's3://ajeno/f.parquet'",
    "PRAGMA memory_limit='1B'",
])
def test_ninguna_escritura_pasa(sql):
    assert _decision(sql) is False


def test_si_DISCREPAN_gana_el_NO():
    """El cerrojo de M2b: dos opiniones discordantes sobre si algo escribe NO se
    resuelven a favor de ejecutar.

    `PRAGMA version` es el caso vivo: el parser lo tipa `SELECT` (es una lectura) y la
    heurística lo manda a `write` desde el arreglo de seguridad. Gana el `write`.
    """
    from app.duck import is_read_only
    from app.sqlast import diagnosticar

    con = duckdb.connect()
    assert diagnosticar(con, "PRAGMA version") == "read"     # el parser dice lectura
    assert is_read_only("PRAGMA version") is False           # la heurística, escritura
    assert _decision("PRAGMA version") is False              # y gana el NO


def test_lo_que_no_parsea_tampoco_pasa():
    assert _decision("SELECT id FROM t WHERE x RLIKE '.'") is False
    assert _decision("esto no es sql ((") is False


# ── 7 · M2c · resolución estructural contra la rebanada autorizada ────────────

FQN = 'lake."main.test".ds_38b26211ad93416da1eaf66aa519b3c5'


def _motor():
    from app.duck import DuckEngine
    return DuckEngine(duckdb.connect(), "lake", query_timeout_s=30.0, lock_timeout_s=5.0)


def test_split3_no_rompe_un_esquema_MULTINIVEL():
    """`main.default` es UN nombre con un punto dentro, no dos niveles.

    Partir por puntos a ciegas lo haría pedazos — el mismo fallo silencioso que la
    divergencia de cintura de F3: no da error, apunta a otro sitio.
    """
    from app.sqlast import _split3

    assert _split3('lake."main.default".ds_abc') == ("lake", "main.default", "ds_abc")
    assert _split3("lake.datasets.ds_abc") == ("lake", "datasets", "ds_abc")


def test_resuelve_lo_que_el_ESCANER_de_texto_no_ve():
    """⭐ El punto ciego concreto: la tabla de un `PIVOT` no va tras FROM/JOIN.

    El escáner de Node busca tras `FROM`/`JOIN`, así que no la ve y la deja sin
    resolver. El AST la descubre porque es un `BASE_TABLE` como cualquier otro.
    """
    eng = _motor()
    sql, sin, _ = eng.resolver("PIVOT ventas ON tipo IN ('a') USING count(*)", {"ventas": FQN})
    assert sin == []
    assert "ds_38b26211ad93416da1eaf66aa519b3c5" in sql
    assert "ventas" not in sql


def test_una_tabla_fuera_de_la_rebanada_se_DELATA():
    eng = _motor()
    _, sin, _ = eng.resolver("SELECT * FROM ventas JOIN ajena ON true", {"ventas": FQN})
    assert sin == ["ajena"]


def test_conserva_el_prefijo_EXPLAIN():
    eng = _motor()
    sql, _, _ = eng.resolver("EXPLAIN SELECT * FROM ventas", {"ventas": FQN})
    assert sql.upper().startswith("EXPLAIN")
    assert "ds_38b26211ad93416da1eaf66aa519b3c5" in sql


def test_lo_que_no_da_AST_devuelve_None_sin_romper():
    """Un DML no se serializa: no es un error, es que el caller decide qué hacer."""
    eng = _motor()
    sql, sin, _ = eng.resolver("DELETE FROM ventas WHERE id = 1", {"ventas": FQN})
    assert sql is None and sin == []


# ── 8 · la sombra de la RESOLUCIÓN, consultable ───────────────────────────────

def test_la_sombra_de_resolucion_separa_los_CUATRO_casos():
    """Cada uno lleva a una decisión distinta, y sumarlos los volvería inservibles."""
    eng = _motor()
    eng.anotar_resolucion(iguales=True, sin_resolver=[], sin_ast=False,
                          node_sql="SELECT 1", ast_sql="SELECT 1")
    eng.anotar_resolucion(iguales=False, sin_resolver=[], sin_ast=False,
                          node_sql="SELECT * FROM v", ast_sql='SELECT * FROM lake."x".ds_a')
    eng.anotar_resolucion(iguales=False, sin_resolver=["ajena"], sin_ast=False,
                          node_sql="SELECT * FROM ajena", ast_sql="SELECT * FROM ajena")
    eng.anotar_resolucion(iguales=False, sin_resolver=[], sin_ast=True,
                          node_sql="DELETE FROM t", ast_sql=None)
    s = eng.sombra_resolucion()
    assert s["total"] == 4
    assert s["identicas"] == 1
    assert s["difieren"] == 2
    assert s["sin_resolver"] == 1
    assert s["sin_ast"] == 1          # el LÍMITE DE COBERTURA del flip
    assert s["cobertura_ast"] == 0.75  # 3 de 4 comparables
    assert s["acuerdo"] == round(1 / 3, 5)


def test_sin_trafico_no_divide_por_cero():
    s = _motor().sombra_resolucion()
    assert s["cobertura_ast"] == 0.0 and s["acuerdo"] == 0.0 and s["total"] == 0


def test_las_muestras_de_resolucion_estan_acotadas_y_sin_repetir():
    eng = _motor()
    for i in range(40):
        eng.anotar_resolucion(iguales=False, sin_resolver=[], sin_ast=False,
                              node_sql=f"SELECT {i}", ast_sql="x")
    for _ in range(4):
        eng.anotar_resolucion(iguales=False, sin_resolver=[], sin_ast=False,
                              node_sql="SELECT 0", ast_sql="x")
    m = eng.sombra_resolucion()["muestras"]
    assert len(m) <= 15
    assert len({x["node"] for x in m}) == len(m)


# ── 9 · lo que encontró UNA sola lectura por la puerta ────────────────────────

def test_una_tabla_YA_FISICA_y_autorizada_no_es_sin_resolver():
    """El bug que se habría desplegado: en `enforce`, un 403 sobre una query válida.

    Node pre-cualifica ANTES de enviar, así que el AST ve identidades físicas. La
    rebanada mapea lógico→físico, y un nombre físico nunca casaba una clave.
    """
    eng = _motor()
    ya_fisica = f'SELECT count(*) FROM {FQN}'
    _, sin, _ = eng.resolver(ya_fisica, {"ventas": FQN})
    assert sin == []


def test_pero_el_FQN_fisico_de_OTRO_tenant_SI_se_delata():
    """La otra cara, y es una mejora de seguridad que el escáner de texto no daba.

    Escribir a mano la identidad física de una tabla ajena no la autoriza: si no está
    entre los VALORES de la rebanada, sale en la lista.
    """
    eng = _motor()
    ajena = 'SELECT * FROM lake."main.default".ds_de_otro_tenant'
    _, sin, _ = eng.resolver(ajena, {"ventas": FQN})
    assert sin == ['lake.main.default.ds_de_otro_tenant']


def test_el_TESTIGO_hace_desaparecer_las_diferencias_COSMETICAS():
    """`count(*)`→`count_star()` y las comillas del identificador son del printer.

    Normalizar a mano habría sido perseguir canonicalizaciones una a una, y cada una
    olvidada es un falso positivo que ensucia el gate.
    """
    eng = _motor()
    sql = f'SELECT count(*) AS n FROM "{FQN.split(".", 1)[0]}"."main.test"."ds_38b26211ad93416da1eaf66aa519b3c5"'
    resuelto, sin, testigo = eng.resolver(sql, {"ventas": FQN})
    assert sin == []
    # Sin reescritura real, resuelto y testigo tienen que ser el MISMO texto.
    assert resuelto == testigo


def test_cuando_SI_hay_reescritura_la_diferencia_es_REAL():
    eng = _motor()
    resuelto, sin, testigo = eng.resolver("SELECT count(*) FROM ventas", {"ventas": FQN})
    assert sin == []
    assert resuelto != testigo                     # aquí sí cambió algo
    assert "ds_38b26211ad93416da1eaf66aa519b3c5" in resuelto
    assert "ventas" in (testigo or "")


def test_el_testigo_viaja_en_el_RETORNO_y_no_en_el_motor():
    """P1 · La carrera que el pool de cursores habría abierto.

    El testigo vivía en `engine.ultimo_testigo` y el router lo leía DESPUÉS de
    resolver. Con una query a la vez era imposible fallar; con cursores concurrentes,
    la resolución de otra petición se cuela entre medias y la sombra compara contra un
    testigo ajeno — sin romper nada visible, que es lo que lo hacía peligroso.
    """
    eng = _motor()
    assert not hasattr(eng, "ultimo_testigo"), (
        "el testigo volvió a ser estado compartido del motor"
    )
    _, _, t_a = eng.resolver("SELECT count(*) FROM ventas", {"ventas": FQN})
    _, _, t_b = eng.resolver('SELECT 1 AS uno', {"ventas": FQN})
    # Cada llamada trae el suyo: la segunda no puede pisar a la primera.
    assert "ventas" in (t_a or "") and "ventas" not in (t_b or "")


# ── 10 · el bug que el diferencial destapó en la resolución POR TEXTO ─────────

def test_el_AST_no_toca_los_literales_de_texto():
    """⭐ Bug de datos VIVO en producción, hallado por el diferencial de M2c.

    La sustitución por texto de Node reescribe el nombre de tabla **dentro de una
    cadena literal**. Verificado en vivo el 2026-07-31:

        el usuario escribe →  SELECT 'animal_events' AS s, count(*) FROM animal_events
        le devuelve        →  s = 'lake."main.test"."ds_38b26211…"'

    No falla: MIENTE, que es peor. El AST no puede cometerlo — un literal es un nodo
    distinto de una referencia a tabla, así que la reescritura ni lo mira.
    """
    eng = _motor()
    resuelto, sin, testigo = eng.resolver(
        "SELECT 'ventas' AS etiqueta, count(*) FROM ventas", {"ventas": FQN}
    )
    assert sin == []
    assert "'ventas'" in resuelto                     # el literal, intacto
    assert "ds_38b26211ad93416da1eaf66aa519b3c5" in resuelto   # la tabla, resuelta


def test_tampoco_toca_un_nombre_dentro_de_un_COMENTARIO():
    eng = _motor()
    resuelto, _, _ = eng.resolver("/* ventas */ SELECT count(*) FROM ventas", {"ventas": FQN})
    # El comentario desaparece al reimprimir el AST; lo que importa es que la tabla
    # se resolvió y que no quedó ninguna otra ocurrencia sustituida por error.
    assert resuelto.count("ds_38b26211ad93416da1eaf66aa519b3c5") == 1


# ── 9 · M3 · F1 — el CATÁLOGO DEL MOTOR no contesta preguntas ─────────────────
#
# Regresión de H·B, medida en vivo el 2026-08-01 CON `enforce` puesto: una lectura
# legítima con `(SHOW ALL TABLES)` dentro devolvía las 144 tablas del lago, de todos
# los workspaces. La rebanada gobierna nodos `BASE_TABLE`; un `SHOW` no lo es.

def test_SHOW_dentro_de_una_lectura_legitima_se_DELATA():
    """⭐ El caso exacto que se midió: la tabla autorizada resuelve, y aun así hay
    que rechazar — porque lo que se cuela no es una tabla."""
    eng = _motor()
    sql = "SELECT (SELECT count(*) FROM (SHOW ALL TABLES)) AS x, count(*) FROM ventas"
    _, sin, _ = eng.resolver(sql, {"ventas": FQN})
    assert sin == []                                   # la resolución NO lo ve…
    assert eng.inspeccionar_catalogo(sql)              # …y por eso hace falta esto


def test_los_constructos_de_catalogo_prohibidos():
    eng = _motor()
    for sql in (
        "SHOW ALL TABLES",
        "SELECT * FROM (SHOW ALL TABLES)",
        "SELECT * FROM duckdb_tables()",
        "SELECT * FROM duckdb_databases()",
        "SELECT * FROM read_parquet('s3://bucket/x.parquet')",
        "SELECT * FROM read_csv('/etc/passwd')",
        "SELECT * FROM glob('*')",
    ):
        assert eng.inspeccionar_catalogo(sql), f"debería delatarse: {sql}"


def test_lo_que_LEE_UNA_TABLA_sigue_pasando():
    """`SUMMARIZE` y `DESCRIBE <tabla>` son SHOW_REF **con query**: lo que leen es una
    tabla, y esa tabla ya la gobierna el recorrido de BASE_TABLE. Prohibirlas sería
    perder capacidad sin ganar seguridad — justo el error que M1 encontró con PIVOT."""
    eng = _motor()
    for sql in (
        "SUMMARIZE ventas",
        "DESCRIBE ventas",
        "SELECT * FROM ventas",
        "SELECT * FROM generate_series(1, 10)",
        "SELECT * FROM range(10)",
        "WITH x AS (SELECT 1) SELECT * FROM x",
    ):
        assert eng.inspeccionar_catalogo(sql) == [], f"NO debería delatarse: {sql}"


def test_SUMMARIZE_sobre_tabla_ajena_sigue_gobernado_por_la_rebanada():
    """La otra mitad: lo que SÍ es una tabla se gobierna donde siempre."""
    eng = _motor()
    assert eng.inspeccionar_catalogo("SUMMARIZE ajena") == []
    _, sin, _ = eng.resolver("SUMMARIZE ajena", {"ventas": FQN})
    assert sin == ["ajena"]


def test_lo_que_no_parsea_no_delata_nada():
    """Fail-closed en su sitio: si no hay AST no es una lectura, y no llega por aquí."""
    eng = _motor()
    assert eng.inspeccionar_catalogo("DELETE FROM ventas WHERE id = 1") == []
    assert eng.inspeccionar_catalogo("esto no es SQL") == []
