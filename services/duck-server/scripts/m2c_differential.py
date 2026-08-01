"""M2c · Diferencial de RESOLUCIÓN en frío — ¿el AST reproduce lo que hace el texto?

La pregunta del flip a `enforce` se contesta con **cobertura de formas**, no con días
de tráfico. Esperar a que usuarios reales tropiecen con las formas raras fue el error
de encuadre que ya cometimos con el canary del clasificador; aquí no se repite.

Compara, sobre el MISMO SQL lógico y la MISMA rebanada:

    resolución POR TEXTO (Node · buildDuckReadPlan)   ←→   resolución POR AST (aquí)

Ambas se pasan por la impresora del motor antes de comparar, así que las diferencias
de formato —`count(*)`/`count_star()`, comillas— desaparecen por construcción en vez
de perseguirse a mano.

Entrada:  C:/tmp/m2c-node.json  (lo emite scripts/duckdb/.m2c-emit.ts)
Correr:   python scripts/m2c_differential.py
"""

from __future__ import annotations

import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import duckdb  # noqa: E402

from app.sqlast import (  # noqa: E402
    _split3,
    deparse,
    pelar_explain,
    reescribir_refs,
    serializar,
)

ENTRADA = pathlib.Path("C:/tmp/m2c-node.json")


def reimprimir(con, sql: str) -> "str | None":
    """El SQL pasado por la impresora del motor, sin tocar nada."""
    prefijo, cuerpo = pelar_explain(sql)
    ast = serializar(con, cuerpo)
    if ast is None:
        return None
    fuera = deparse(con, ast)
    return f"{prefijo} {fuera}" if prefijo else fuera


def resolver(con, sql: str, mapa) -> "tuple[str | None, list[str]]":
    prefijo, cuerpo = pelar_explain(sql)
    ast = serializar(con, cuerpo)
    if ast is None:
        return None, []
    sin = reescribir_refs(ast, mapa)
    fuera = deparse(con, ast)
    return (f"{prefijo} {fuera}" if prefijo else fuera), sin


def main() -> int:
    if not ENTRADA.exists():
        print(f"falta {ENTRADA} — corre antes scripts/duckdb/.m2c-emit.ts")
        return 2
    datos = json.loads(ENTRADA.read_text(encoding="utf-8"))
    mapa = {k.lower(): _split3(v) for k, v in datos["slice"].items()}
    casos = datos["casos"]

    con = duckdb.connect()
    con.execute("INSTALL json"); con.execute("LOAD json")

    iguales = difieren = sin_ast = con_sin_resolver = 0
    problemas: list[dict] = []

    for c in casos:
        if not c.get("node"):
            continue
        ast_sql, sin = resolver(con, c["logico"], mapa)
        if ast_sql is None:
            sin_ast += 1
            problemas.append({**c, "clase": "sin_ast"})
            continue
        if sin:
            con_sin_resolver += 1
            problemas.append({**c, "clase": "sin_resolver", "tablas": sin})
            continue
        patron = reimprimir(con, c["node"])
        if patron is not None and " ".join(ast_sql.split()).lower() == " ".join(patron.split()).lower():
            iguales += 1
        else:
            difieren += 1
            problemas.append({**c, "clase": "difieren", "ast": ast_sql, "patron": patron})

    total = iguales + difieren + sin_ast + con_sin_resolver
    print(f"corpus: {total} formas con plan de Node\n")
    print(f"{'idénticas':<16} {iguales:>4}")
    print(f"{'difieren':<16} {difieren:>4}")
    print(f"{'sin_resolver':<16} {con_sin_resolver:>4}   (en enforce serían 403)")
    print(f"{'sin_ast':<16} {sin_ast:>4}   (límite de cobertura del flip)")

    for p in problemas[:12]:
        print(f"\n[{p['clase']}] {p['etiqueta']}")
        print(f"   lógico: {p['logico'][:120]}")
        if p["clase"] == "sin_resolver":
            print(f"   tablas: {p['tablas']}")
        elif p["clase"] == "difieren":
            print(f"   node  : {(p.get('patron') or '')[:130]}")
            print(f"   ast   : {(p.get('ast') or '')[:130]}")

    print("\n" + "═" * 60)
    # `sin_resolver` y `sin_ast` son bloqueos INEQUÍVOCOS: el primero sería un 403 en
    # `enforce`; el segundo dejaría queries por el camino viejo, o sea `sql-parse.ts`
    # sobreviviendo como fallback — justo lo que el plan prohíbe arrastrar.
    if con_sin_resolver or sin_ast:
        print("❌ Bloqueo inequívoco — NO flipear.")
        return 1

    # `difieren` NO se auto-juzga. Una diferencia significa una de dos cosas OPUESTAS:
    #   · se equivoca el AST    → bloquea el flip
    #   · se equivoca el TEXTO  → es una razón PARA flipar
    # La primera medición encontró la segunda: `SELECT 'animal_events' AS s FROM
    # animal_events` — la sustitución por texto reescribe DENTRO del literal y devuelve
    # la FQN física en vez de la cadena. Verificado en vivo: bug de datos en producción.
    if difieren:
        print(f"⚠️  {difieren} diferencia(s) — REVISAR UNA A UNA (arriba).")
        print("   Una diferencia no es un veredicto: puede ser el AST equivocándose")
        print("   (bloquea) o el TEXTO equivocándose (es una razón para flipar).")
        return 0
    print("✅ El AST reproduce la resolución por texto en TODAS las formas.")
    print("   Gate de M2c verde: se puede flipar a `enforce` y borrar sql-parse.ts.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
