"""P1 · La sonda que decidió el diseño del pool de cursores (2026-08-05).

Corre EN FRÍO, sin producción y sin catálogo: `python scripts/probe_cursor_pool.py`.

Se escribió antes que el código porque el pool descansa en cuatro propiedades de
DuckDB que la documentación no afirma —sólo enseña el patrón `.cursor()` por hilo—
y suponerlas habría sido construir sobre una creencia. Lo que se mide:

  1. ¿el cursor ve el ATTACH y los SECRET del padre?  → si no, prestarlo cuesta un
     intercambio OAuth2 + GET /v1/config por query, y el pool no compensa
  2. ¿corren de VERDAD en paralelo?                   → es el objetivo entero
  3. ¿`interrupt()` es por-cursor o global?           → decide si un atasco es local
  4. ¿se hereda el contrato de dialecto?              → decide `SET` vs `SET GLOBAL`

⚠️ Dos resultados salieron al revés de lo esperado, y los dos están en el código:

  · `SET x=…` en el padre **NO** se hereda en los cursores; `SET GLOBAL x=…` sí.
    Y `duckdb_settings()` no sirve para averiguarlo: su columna `scope` dice de
    dónde viene el valor EN VIGOR, no qué puede hacer el ajuste — en conexión
    limpia sale `GLOBAL` (que es lo que hace creer que `SET` basta) y tras un `SET`
    normal pasa a `LOCAL`. La salida de abajo enseña las dos, en ese orden.
    Se arregla con `SET GLOBAL` — y se VERIFICA en el arranque
    (`apply_dialect_contract`), porque un contrato que el ejecutor real no ve es un
    contrato falso.

  · `memory_limit` sí es de la instancia: un `SET` desde CUALQUIER cursor cambia el
    de todos (medido: 25 GiB → 190 MiB). O sea que el pool **no** arregla el radio
    de explosión — la única defensa sigue siendo el guard que saca `PRAGMA`/`SET`
    del read-path. Este número es la razón por la que ese guard no se relaja.

Y una lección de método: la primera versión de esta sonda medía en falso. Su query
«lenta» era `SELECT count(*) FROM range(N) WHERE i % 7 = 0`, pero `range(N)` expone
la columna como `range`, no como `i`: moría al instante con un error de binder, así
que las pruebas 2 y 3 comparaban contra una conexión ociosa y salían verdes sin
probar nada. Por eso abajo hay un `assert hilo.is_alive()` antes de cada medición:
un instrumento se verifica con un caso cuyo resultado se conoce.
"""

from __future__ import annotations

import threading
import time

import duckdb

LENTA = "SELECT count(*) FROM range(600000000) t(i) WHERE i % 7 = 0"


def q(con, sql):
    try:
        return con.execute(sql).fetchall()
    except Exception as e:  # noqa: BLE001
        return f"ERROR: {type(e).__name__}: {str(e)[:110]}"


def main() -> None:
    print(f"duckdb {duckdb.__version__}\n")
    con = duckdb.connect()
    con.execute("SET GLOBAL threads=2")

    # ── 1 · lo que el cursor hereda ────────────────────────────────────────────
    con.execute("CREATE OR REPLACE SECRET sonda (TYPE S3, KEY_ID 'k', SECRET 's', SCOPE 's3://sonda')")
    con.execute("ATTACH ':memory:' AS otro")
    con.execute("CREATE TABLE otro.t AS SELECT 42 AS x")
    cur = con.cursor()
    print("1 · HERENCIA del cursor")
    print("   bases de datos :", q(cur, "SELECT database_name FROM duckdb_databases() ORDER BY 1"))
    print("   lee otro.t     :", q(cur, "SELECT x FROM otro.t"))
    print("   ve los SECRET  :", q(cur, "SELECT name FROM duckdb_secrets()"))

    # ── 4 · SET vs SET GLOBAL (el hallazgo) ───────────────────────────────────
    print("\n4 · CONTRATO DE DIALECTO: ¿SET o SET GLOBAL?")
    con.execute("SET errors_as_json=true")
    print("   tras SET        -> padre:", q(con, "SELECT current_setting('errors_as_json')"),
          " cursor NUEVO:", q(con.cursor(), "SELECT current_setting('errors_as_json')"))
    con.execute("SET GLOBAL errors_as_json=true")
    print("   tras SET GLOBAL -> padre:", q(con, "SELECT current_setting('errors_as_json')"),
          " cursor NUEVO:", q(con.cursor(), "SELECT current_setting('errors_as_json')"))
    print("   scope que DECLARA el motor:",
          q(con, "SELECT name, scope FROM duckdb_settings() WHERE name='errors_as_json'"))

    print("\n4b · RADIO DE EXPLOSIÓN: memory_limit desde un cursor cualquiera")
    sql_mem = "SELECT current_setting('memory_limit')"
    antes = q(con, sql_mem)
    con.cursor().execute("SET memory_limit='200MB'")
    print("   antes:", antes, " despues, en el PADRE:", q(con, sql_mem))
    print("   cursor NUEVO:", q(con.cursor(), sql_mem))
    con.execute("SET GLOBAL memory_limit='25GB'")

    # ── 2 · paralelismo real ──────────────────────────────────────────────────
    print("\n2 · ¿CORREN EN PARALELO?")
    estado: dict = {}

    def lento(destino: dict, cursor):
        t0 = time.perf_counter()
        destino["r"] = q(cursor, LENTA)
        destino["t"] = time.perf_counter() - t0

    c_lento = con.cursor()
    hilo = threading.Thread(target=lento, args=(estado, c_lento), daemon=True)
    hilo.start()
    time.sleep(1.5)
    assert hilo.is_alive(), "la 'lenta' ya terminó — la sonda mediría en falso"
    t0 = time.perf_counter()
    r = q(con.cursor(), "SELECT 1")
    dt = (time.perf_counter() - t0) * 1000
    print(f"   con una query de fondo VIVA: {r} en {dt:.1f} ms "
          f"⇒ {'PARALELO' if dt < 500 else 'SERIALIZADO'}")

    # ── 3 · interrupt por cursor ──────────────────────────────────────────────
    print("\n3 · interrupt(): ¿local o global?")
    victima = con.cursor()
    v: dict = {}
    h2 = threading.Thread(target=lento, args=(v, victima), daemon=True)
    h2.start()
    time.sleep(1.5)
    assert h2.is_alive(), "la víctima ya terminó — sonda inválida"
    victima.interrupt()
    h2.join(15)
    print(f"   víctima ({v.get('t', -1):.1f}s):", str(v.get("r"))[:60])
    print("   otro cursor:", q(con.cursor(), "SELECT 'vivo'"))
    print("   el padre   :", q(con, "SELECT 'vivo'"))
    print("   ¿la víctima se REUTILIZA?:", q(victima, "SELECT 'reutilizable'"))

    hilo.join(120)
    print(f"\n   (la query de fondo acabó en {estado.get('t', -1):.1f}s)")


if __name__ == "__main__":
    main()
