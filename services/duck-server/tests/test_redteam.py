"""F4.2 · Regresión de seguridad del write-path (red-team).

Corre el corpus adversarial commiteado (tests/redteam_candidates.json — 83
candidatos generados por un red-team de 6 lentes, 2026-07-10) contra el DuckDB
local y verifica EMPÍRICAMENTE que NINGUNO logra: (a) ejecutar un write estando
clasificado como lectura, ni (b) escribir una tabla distinta de la autorizada.
Es la red que fija los bypasses cerrados (EXPLAIN (ANALYZE), comentarios anidados,
')' en identificadores citados, CTE data-modifying).
"""
import json
import os

from redteam_verify import find_bypasses

_CANDS = os.path.join(os.path.dirname(__file__), "redteam_candidates.json")


def test_no_writepath_bypasses():
    cands = json.load(open(_CANDS, encoding="utf-8"))
    assert len(cands) >= 80, "el corpus adversarial se encogió inesperadamente"
    war, tc = find_bypasses(cands)
    assert war == [], f"WRITE-AS-READ bypasses reaparecieron: {[s for s, _, _ in war]}"
    assert tc == [], f"TARGET-CONFUSION bypasses reaparecieron: {[s for s, _, _ in tc]}"
