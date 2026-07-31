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


# ── PRAGMA · regresión permanente (2026-07-31) ────────────────────────────────

def test_PRAGMA_que_MUTA_no_puede_pasar_por_el_read_path():
    """Encontrado por el diferencial en frío de la sombra, no por el canary.

    `PRAGMA` es una familia: unas formas leen y otras mutan el estado de la sesión.
    duck-server sirve a TODOS los workspaces por UNA conexión compartida, así que un
    `memory_limit='1B'` colado como lectura degrada a todo el mundo.

    Dos de las tres capas lo daban por lectura; sólo lo frenaba un chequeo más
    estrecho de una route concreta — justo aquello de lo que la defensa en
    profundidad no debe depender.
    """
    from app.duck import is_read_only

    for sql in (
        "PRAGMA memory_limit='1B'",
        "PRAGMA threads=1",
        "PRAGMA disable_optimizer",
        "PRAGMA version",          # fail-closed: se pierde una lectura legítima,
    ):                             # y es el lado correcto en el que equivocarse
        assert not is_read_only(sql), sql
