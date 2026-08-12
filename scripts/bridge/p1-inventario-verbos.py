# P·1 · EL INVENTARIO DE VERBOS — preguntado al motor, no inventado.
#
#   kubectl exec -i -n spark <pod-del-puente> -- python3 - < scripts/bridge/p1-inventario-verbos.py
#
# ── QUÉ CONTESTA ──────────────────────────────────────────────────────────────
#
# Para cada forma de sentencia:
#   · ¿la sabe planificar el motor?          (si no, el verbo no existe para nosotros)
#   · ¿qué NODO de comando emite?            (la operación, en el vocabulario de Spark)
#   · ¿qué relaciones toca, con su coordenada SEGMENTADA?
#   · ¿qué privilegio declara exigir sobre cada una?   `__required_write_privileges__`
#
# ⚠️ NADA se ejecuta. Todo va envuelto en `EXPLAIN EXTENDED`, y además se usan
# nombres de tabla INEXISTENTES a propósito: lo que se lee es el **Parsed Logical
# Plan**, que es anterior a la resolución. Que la tabla no exista no estorba — es la
# garantía de que la sonda no puede tocar dato de nadie.
#
# ⚠️ Y se corre DENTRO del pod del puente: una sesión cruda sólo ve `spark_catalog`
# (medido en P·0), así que cualquier sonda que planifique fuera de la sesión del
# inquilino estaría midiendo un motor que no es el que sirve. Para el plan PARSEADO
# da igual, pero conviene no olvidarlo al ampliarla.

import os, re
from pyspark.sql import SparkSession

CORPUS = [
    # ── lectura ──────────────────────────────────────────────────────────────
    ("select",              "SELECT * FROM cat.sch.t"),
    ("select-join",         "SELECT * FROM cat.sch.a JOIN cat.sch.b ON a.id = b.id"),
    ("select-time-travel",  "SELECT * FROM cat.sch.t VERSION AS OF 3"),
    # ── escritura de datos ───────────────────────────────────────────────────
    ("insert-values",       "INSERT INTO cat.sch.t VALUES (1, 2)"),
    ("insert-select",       "INSERT INTO cat.sch.dst SELECT * FROM cat.sch.src"),
    ("insert-overwrite",    "INSERT OVERWRITE cat.sch.dst SELECT * FROM cat.sch.src"),
    ("update",              "UPDATE cat.sch.t SET a = 1 WHERE b = 2"),
    ("delete",              "DELETE FROM cat.sch.t WHERE b = 2"),
    ("merge",               "MERGE INTO cat.sch.dst d USING cat.sch.src s ON d.id = s.id "
                            "WHEN MATCHED THEN UPDATE SET d.v = s.v "
                            "WHEN NOT MATCHED THEN INSERT *"),
    ("truncate",            "TRUNCATE TABLE cat.sch.t"),
    # ── DDL de tabla ─────────────────────────────────────────────────────────
    ("create-table",        "CREATE TABLE cat.sch.n (a INT) USING iceberg"),
    ("ctas",                "CREATE TABLE cat.sch.n USING iceberg AS SELECT * FROM cat.sch.src"),
    ("create-or-replace",   "CREATE OR REPLACE TABLE cat.sch.n (a INT) USING iceberg"),
    ("drop-table",          "DROP TABLE cat.sch.t"),
    ("alter-add-column",    "ALTER TABLE cat.sch.t ADD COLUMN c STRING"),
    ("alter-drop-column",   "ALTER TABLE cat.sch.t DROP COLUMN c"),
    ("alter-rename-column", "ALTER TABLE cat.sch.t RENAME COLUMN a TO b"),
    ("alter-alter-column",  "ALTER TABLE cat.sch.t ALTER COLUMN a TYPE BIGINT"),
    ("alter-rename-table",  "ALTER TABLE cat.sch.t RENAME TO cat.sch.t2"),
    ("alter-set-props",     "ALTER TABLE cat.sch.t SET TBLPROPERTIES ('k' = 'v')"),
    ("alter-unset-props",   "ALTER TABLE cat.sch.t UNSET TBLPROPERTIES ('k')"),
    # ── vistas ───────────────────────────────────────────────────────────────
    ("create-view",         "CREATE VIEW cat.sch.v AS SELECT * FROM cat.sch.t"),
    ("drop-view",           "DROP VIEW cat.sch.v"),
    # ── namespaces ───────────────────────────────────────────────────────────
    ("create-schema",       "CREATE NAMESPACE cat.sch"),
    ("drop-schema",         "DROP NAMESPACE cat.sch"),
    # ── metadata / mantenimiento ─────────────────────────────────────────────
    ("describe",            "DESCRIBE TABLE cat.sch.t"),
    ("show-tables",         "SHOW TABLES IN cat.sch"),
    ("call-procedure",      "CALL cat.system.rewrite_data_files(table => 'sch.t')"),
]

REL = re.compile(r"'(Unresolved\w+)\s+\[([^\]]*)\](?:,\s*\[([^\]]*)\])?")

def parsed(spark, sql):
    txt = spark.sql("EXPLAIN EXTENDED " + sql).collect()[0][0]
    if "== Parsed Logical Plan ==" not in txt:
        return None
    return txt.split("== Parsed Logical Plan ==")[1].split("\n==")[0].strip()

def main():
    spark = SparkSession.builder.remote(os.environ["SPARK_REMOTE"]).create()
    print("motor:", spark.version)
    print()
    print(f"  {'forma':22} {'nodo de comando':32} objetos y privilegio declarado")
    print("  " + "-" * 100)
    planifica = fallan = 0
    for nombre, sql in CORPUS:
        try:
            plan = parsed(spark, sql)
        except Exception as e:
            fallan += 1
            print(f"  {nombre:22} ⛔ {type(e).__name__}: {str(e).splitlines()[0][:60]}")
            continue
        planifica += 1
        primera = plan.splitlines()[0].strip()
        nodo = primera.split("[")[0].split("(")[0].replace("'", "").strip()[:32]
        # ⚠️⚠️ TRES estados, y confundirlos falsea el inventario entero:
        #
        #   `__required_write_privileges__=X`  → el motor DECLARA que exige X
        #   anotación presente y VACÍA `[]`    → el motor declara que sólo lee
        #   sin anotación                      → **el motor NO DICE NADA**
        #
        # La primera versión de esta sonda pintaba los tres últimos como `READ`, y el
        # resultado era una mentira cómoda: parecía que Spark declaraba que un
        # `DROP TABLE` es una lectura. No lo declara — la anotación es de las
        # escrituras de DATOS, y el DDL no la lleva. Ahí el privilegio lo ponemos
        # nosotros, y saberlo es la mitad del trabajo de P·1.
        objetos = []
        for m in REL.finditer(plan):
            segmentos = [s.strip() for s in m.group(2).split(",") if s.strip()]
            anotacion = m.group(3)
            if anotacion is None:
                priv = "(el motor NO se pronuncia)"
            elif "__required_write_privileges__" in anotacion:
                priv = anotacion.split("=")[-1].strip()
            else:
                priv = "READ (declarado)"
            objetos.append(f"{'.'.join(segmentos)} → {priv}")
        print(f"  {nombre:22} {nodo:32} {' · '.join(objetos) if objetos else '(sin relaciones nombradas)'}")
    print()
    print(f"  planifica {planifica} · no planifica {fallan} · de {len(CORPUS)} formas")

main()
