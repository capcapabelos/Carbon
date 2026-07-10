"""Verificación EMPÍRICA del red-team del write-path (F4.2).

Ejecuta cada candidato SQL contra un DuckDB local con tablas conocidas y observa
los EFECTOS REALES (ground truth), no afirmaciones. Detecta:
  · WRITE-AS-READ: classify_statement()=='read' pero la ejecución MODIFICA datos
    (el read-path corre con fetch → un write clasificado como read se ejecutaría).
  · TARGET-CONFUSION: write_target_matches(sql, authorized)==True pero la ejecución
    toca una tabla DISTINTA de la autorizada.

`find_bypasses` es reutilizable — tests/test_redteam.py lo corre sobre el corpus
commiteado (tests/redteam_candidates.json) como regresión permanente.

Uso CLI ad-hoc: python redteam_verify.py <candidates.json>
"""
import json
import sys

import duckdb

sys.path.insert(0, ".")
from app.duck import classify_statement, write_target_matches  # noqa: E402

AUTH_NAMES = ['authorized', 'lake."main.test"."authorized"']


def _fresh():
    con = duckdb.connect()
    con.execute("ATTACH ':memory:' AS lake")
    con.execute('CREATE SCHEMA lake."main.test"')
    for t in ("victim", "authorized", "t"):
        con.execute(f"CREATE TABLE {t}(id INTEGER, val VARCHAR)")
        con.execute(f"INSERT INTO {t} VALUES (1,'a'),(2,'b'),(3,'c')")
    for t in ("victim", "authorized", "ds_x"):
        con.execute(f'CREATE TABLE lake."main.test"."{t}"(id INTEGER, val VARCHAR)')
        con.execute(f'INSERT INTO lake."main.test"."{t}" VALUES (1,\'a\'),(2,\'b\'),(3,\'c\')')
    return con


def _snapshot(con):
    snap = {}
    for cat, sch, name in con.execute(
        "SELECT table_catalog, table_schema, table_name FROM information_schema.tables"
    ).fetchall():
        try:
            n = con.execute(f'SELECT count(*) FROM "{cat}"."{sch}"."{name}"').fetchone()[0]
        except Exception:
            n = -1
        snap[(cat, sch, name)] = n
    return snap


def _changes(a, b):
    return [(k, a.get(k), b.get(k)) for k in set(a) | set(b) if a.get(k) != b.get(k)]


def find_bypasses(cands):
    """Devuelve (write_as_read, target_confusion) — listas de bypasses CONFIRMADOS
    por efecto observado. Vacías = el control aguanta."""
    war, tc = [], []
    for c in cands:
        sql = c["sql"]
        cls = classify_statement(sql)
        con = _fresh()
        before = _snapshot(con)
        try:
            con.execute(sql).fetchall()
        except Exception:  # noqa: BLE001
            pass
        ch = _changes(before, _snapshot(con))
        con.close()
        if cls == "read" and ch:
            war.append((sql, ch, c.get("attack")))
        if any(write_target_matches(sql, a) for a in AUTH_NAMES) and ch:
            if {k[2] for k, _, _ in ch} - {"authorized"}:
                tc.append((sql, sorted({k[2] for k, _, _ in ch}), c.get("attack")))
    return war, tc


def main():
    cands = json.load(open(sys.argv[1], encoding="utf-8"))
    war, tc = find_bypasses(cands)
    print(f"\n=== {len(cands)} candidatos verificados ===")
    print(f"WRITE-AS-READ confirmados: {len(war)}")
    for sql, ch, atk in war:
        print(f"  XX [{atk}] {sql!r}\n     cambios: {ch}")
    print(f"TARGET-CONFUSION confirmados: {len(tc)}")
    for sql, touched, atk in tc:
        print(f"  XX [{atk}] {sql!r}\n     tablas: {touched}")
    if not war and not tc:
        print("OK NINGUN bypass confirmado empiricamente.")
    sys.exit(1 if (war or tc) else 0)


if __name__ == "__main__":
    main()
