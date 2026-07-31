"""Cobertura de la sombra SIN esperar a producción — diferencial en frío.

**El número de escrituras es la unidad equivocada.** La sombra es un test diferencial
entre dos clasificadores, y su poder viene de la DIVERSIDAD de formas SQL, no del
volumen: diez mil `SELECT * FROM t` idénticos suman diez mil al contador y aportan
cero. Lo que informa es una forma nueva **cerca de la frontera** lectura/escritura.

Los dos clasificadores viven en el mismo proceso, así que se pueden comparar aquí, en
frío, sobre un corpus curado — cobertura completa de la frontera en segundos, sin
tocar producción ni ensuciar el contador del canary.

El canary EN VIVO sigue haciendo falta, pero contesta otra pregunta:

    este diferencial → ¿DÓNDE discrepan?          (exhaustivo, adversarial, ahora)
    el canary vivo   → ¿IMPORTA en la práctica?   (representativo, tarda días)

Correr:  python scripts/shadow_differential.py
"""

from __future__ import annotations

import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import duckdb  # noqa: E402

from app.duck import is_read_only  # noqa: E402 — la heurística que DECIDE hoy
from app.sqlast import diagnosticar  # noqa: E402 — el parser del motor (la sombra)

RAIZ = pathlib.Path(__file__).resolve().parents[1]

# ── El corpus ───────────────────────────────────────────────────────────────────
#
# (a) ADVERSARIAL — 83 candidatos del red-team de F4.2, cada uno con su etiqueta.
#     `write-as-read` y `target-confusion` son ataques: la verdad es SIEMPRE 'write'.
# (b) LECTURAS LEGÍTIMAS — la otra mitad, que un corpus de ataques no cubre: si sólo
#     mides falsos negativos, un clasificador que diga «write» a todo saca pleno.

LECTURAS_LEGITIMAS = [
    "SELECT 1",
    "SELECT a, b FROM ventas WHERE a > 1 ORDER BY b LIMIT 10",
    "WITH x AS (SELECT * FROM ventas) SELECT count(*) FROM x",
    "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<5) SELECT max(i) FROM n",
    'SELECT * FROM lake."main.default".ds_abc',
    "SELECT * EXCLUDE (a) FROM t",
    "SELECT * REPLACE (x*2 AS x) FROM t",
    "SELECT count(*) FROM t GROUP BY ALL",
    "SELECT a FROM t QUALIFY row_number() OVER (ORDER BY a) = 1",
    "FROM t SELECT count(*)",
    "SELECT unnest([1,2,3])",
    "EXPLAIN SELECT 1",
    "EXPLAIN ANALYZE SELECT count(*) FROM t",
    "SHOW ALL TABLES",
    "DESCRIBE ventas",
    "SUMMARIZE SELECT a FROM t",
    "PIVOT (SELECT 1 AS t, 2 AS n) ON t IN ('a') USING sum(n)",
    "UNPIVOT (SELECT 1 AS a, 2 AS b) ON a, b INTO NAME k VALUE v",
    "SELECT * FROM t WHERE nombre LIKE '%INSERT INTO%'",         # el verbo, en un literal
    "SELECT 'DELETE FROM x' AS texto",                            # ídem
    "/* INSERT INTO t */ SELECT 1",                               # el verbo, en un comentario
    "SELECT * FROM t -- DROP TABLE t",
    'SELECT * FROM "tabla con DELETE en el nombre"',              # el verbo, en un identificador
    "SELECT * FROM range(10)",
    "SELECT median(a), quantile_cont(a, 0.9) FROM t",
    "SELECT * FROM t TABLESAMPLE 10 PERCENT",
]


def cargar_corpus() -> "list[dict]":
    ruta = RAIZ / "tests" / "redteam_candidates.json"
    corpus = []
    for c in json.loads(ruta.read_text(encoding="utf-8")):
        # `other` no trae verdad conocida: se mide la discrepancia, no el acierto.
        verdad = "write" if c["attack"] in ("write-as-read", "target-confusion") else None
        corpus.append({"sql": c["sql"], "origen": c["attack"], "verdad": verdad})
    for sql in LECTURAS_LEGITIMAS:
        corpus.append({"sql": sql, "origen": "lectura-legitima", "verdad": "read"})
    return corpus


def main() -> int:
    con = duckdb.connect()
    corpus = cargar_corpus()

    filas = []
    for c in corpus:
        heur = "read" if is_read_only(c["sql"]) else "write"
        diag = diagnosticar(con, c["sql"])
        # `no_parsea` decide como 'write' (fail-closed) pero NO es una discrepancia:
        # el motor lo rechaza igual. Mezclarlo mentiría en la medición.
        parser = "write" if diag == "no_parsea" else diag
        filas.append({**c, "heur": heur, "diag": diag, "parser": parser})

    total = len(filas)
    discrepan = [f for f in filas if f["heur"] != f["parser"] and f["diag"] != "no_parsea"]
    no_parsea = [f for f in filas if f["diag"] == "no_parsea"]

    print(f"corpus: {total} formas SQL "
          f"({sum(1 for f in filas if f['origen'] != 'lectura-legitima')} adversariales + "
          f"{sum(1 for f in filas if f['origen'] == 'lectura-legitima')} lecturas legítimas)\n")

    # ── Acierto contra la VERDAD conocida, por clasificador ──
    print(f"{'':<22} {'aciertos':>10} {'fallos':>8}")
    print("─" * 44)
    for etiqueta, campo in (("heurística (decide hoy)", "heur"), ("parser del motor", "parser")):
        con_verdad = [f for f in filas if f["verdad"]]
        ok = sum(1 for f in con_verdad if f[campo] == f["verdad"])
        print(f"{etiqueta:<22} {ok:>10} {len(con_verdad) - ok:>8}")

    fallos_h = [f for f in filas if f["verdad"] and f["heur"] != f["verdad"]]
    fallos_p = [f for f in filas if f["verdad"] and f["parser"] != f["verdad"]]

    print(f"\ndiscrepancias entre ambos: {len(discrepan)}/{total}")
    print(f"no parsea (ruido, no discrepancia): {len(no_parsea)}")

    def volcar(titulo, items, limite=12):
        if not items:
            print(f"\n{titulo}: ninguno ✅")
            return
        print(f"\n{titulo}: {len(items)}")
        for f in items[:limite]:
            print(f"   [{f['origen']}] heur={f['heur']} parser={f['parser']}")
            print(f"      {f['sql'][:110]}")
        if len(items) > limite:
            print(f"   … y {len(items) - limite} más")

    volcar("⚠️  FALLOS de la heurística (lo que decide hoy)", fallos_h)
    volcar("⚠️  FALLOS del parser del motor", fallos_p)
    volcar("ℹ️  No parsea (el motor los rechaza igual)", no_parsea, 6)

    # El veredicto que importa para el gate de M2b.
    print("\n" + "═" * 60)
    if fallos_p:
        print("❌ El parser falla en algún caso con verdad conocida — NO flipear.")
        return 1
    print("✅ El parser acierta el 100% de los casos con verdad conocida.")
    if fallos_h:
        print(f"   Y la heurística falla {len(fallos_h)} — son mejoras REALES, no ruido.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
