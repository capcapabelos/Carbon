"""M2 · El AST del PROPIO motor como única autoridad sintáctica.

La tesis, en una línea: **la única fuente sintáctica que no puede divergir del
ejecutor es el ejecutor**. Hoy hay dos clasificadores heurísticos —uno en Node y otro
aquí, en Python— que deben coincidir sobre la decisión más peligrosa del sistema (si
algo lee o escribe, y qué tabla toca). Dos parsers que deben coincidir son un bug con
fecha: el red-team de F4.2 encontró 63 bypasses write-as-read antes de taparlos uno a
uno, y la primera medición de conformidad (M1) encontró el fallo contrario — `PIVOT` y
`UNPIVOT` rechazados como escritura **siendo lecturas**.

`json_serialize_sql` sólo acepta SELECT. Eso, que parece una limitación, es
exactamente el oráculo que hace falta:

    serializa  ⇒ ES una lectura   (lo dice la gramática del motor que va a ejecutarla)
    no serializa ⇒ NO es una lectura

`WITH … INSERT`, `EXPLAIN ANALYZE DELETE`, `ATTACH` y `COPY` caen del lado correcto
sin una sola expresión regular, y `PIVOT` del suyo.

Este módulo es PURO respecto al catálogo: parsea, clasifica, descubre tablas y
reescribe. No decide política — eso es de la puerta.
"""

from __future__ import annotations

import json
import logging
import re

logger = logging.getLogger(__name__)

# El ÚNICO reconocimiento por texto que sobrevive, y a propósito: `json_serialize_sql`
# rechaza `EXPLAIN` (medido), así que hay que separarlo del cuerpo antes de preguntar.
# Es un caso CERRADO —un prefijo, sin anidamiento— y falla del lado seguro: si no
# consigue pelarlo, la sentencia se clasifica como escritura.
_EXPLAIN_RE = re.compile(
    r"^\s*EXPLAIN\b(?:\s+ANALYZE\b)?(?:\s+VERBOSE\b)?\s*(?:\([^)]*\))?\s*", re.IGNORECASE
)


def pelar_explain(sql: str) -> "tuple[str, str]":
    """`(prefijo, cuerpo)`. Prefijo vacío si no es un EXPLAIN."""
    m = _EXPLAIN_RE.match(sql)
    if not m or not m.group(0).strip():
        return "", sql
    return m.group(0).strip(), sql[m.end():]


def serializar(con, sql: str) -> "dict | None":
    """AST de la sentencia, o `None` si el motor no la reconoce como lectura."""
    try:
        (js,) = con.execute("SELECT json_serialize_sql(?)", [sql]).fetchone()
    except Exception:  # noqa: BLE001 — un SQL ilegible tampoco es una lectura
        return None
    try:
        d = json.loads(js)
    except (ValueError, TypeError):
        return None
    # El serializador reporta su propio fallo DENTRO del JSON, sin lanzar.
    if d.get("error"):
        return None
    return d


def deparse(con, ast: dict) -> str:
    """AST → SQL. El motor lo re-imprime y **cita él mismo** los identificadores."""
    (sql,) = con.execute("SELECT json_deserialize_sql(?::JSON)", [json.dumps(ast)]).fetchone()
    return sql


# ── El oráculo de lectura/escritura ────────────────────────────────────────────
#
# `extract_statements` devuelve el TIPO que le asigna el parser del motor a cada
# sentencia. Esto es mejor que preguntar si serializa: cubre TODOS los tipos, no sólo
# SELECT, y la política queda declarada sobre un **enum cerrado que da el motor** en
# vez de sobre el texto.
#
# `SELECT` es el único tipo que no muta nada. Todo lo demás —incluido lo que "parece"
# lectura— cae del lado seguro.
TIPOS_DE_LECTURA = frozenset({"SELECT"})


def tipos_de_sentencia(con, sql: str) -> "list[str] | None":
    """Los tipos que el parser del motor asigna, o `None` si no parsea."""
    try:
        return [str(s.type).rsplit(".", 1)[-1] for s in con.extract_statements(sql)]
    except Exception:  # noqa: BLE001 — lo que no parsea no se clasifica como lectura
        return None


def diagnosticar(con, sql: str) -> str:
    """`'read'` | `'write'` | `'no_parsea'` — el veredicto CON su matiz.

    Existe porque colapsar «no parsea» dentro de «es una escritura» miente en la
    medición, aunque para DECIDIR ambas lleven al mismo sitio. Lo vimos en vivo: la
    sonda de `RLIKE` —sintaxis que DuckDB no tiene— aparecía como *escritura colada*,
    la clase que señala un bypass write-as-read. No lo era: era SQL inválido, que el
    motor iba a rechazar de todos modos. Con el gate de M2b escrito como
    «`escritura_colada` = 0», una sola query inválida lo habría bloqueado para siempre.
    """
    _, cuerpo = pelar_explain(sql)
    tipos = tipos_de_sentencia(con, cuerpo)
    if tipos is None:
        return "no_parsea"
    if not tipos:
        return "write"
    return "read" if all(t in TIPOS_DE_LECTURA for t in tipos) else "write"


def clasificar(con, sql: str) -> str:
    """`'read'` | `'write'`, según el parser del motor. Falla cerrado.

    ⚠️ **`EXPLAIN` se pela ANTES, y no es cosmético.** El parser tipa
    `EXPLAIN ANALYZE DELETE FROM t` como `EXPLAIN` —el envoltorio oculta el
    contenido—, y `ANALYZE` **ejecuta de verdad**. Sin pelar, ése sería el bypass que
    el red-team de F4.2 ya encontró una vez.

    Medido sobre 1.5.4, casos que la heurística de texto fallaba:
      · `WITH … INSERT`            → `INSERT`  (no se cuela como lectura)
      · `SHOW ALL TABLES`/`DESCRIBE` → `SELECT`  (son lecturas, y lo son de verdad)
      · `PIVOT … IN (…)`           → `SELECT`  (lectura: los valores son literales)
      · `PIVOT` sin `IN`           → `CREATE`+`SELECT` — **no es lectura pura**: el
        motor materializa los valores distintos. La heurística lo rechazaba por el
        primer keyword, es decir, acertaba por el motivo equivocado.
    """
    return "read" if diagnosticar(con, sql) == "read" else "write"


# ── Descubrimiento de tablas ────────────────────────────────────────────────────
#
# Una referencia a CTE aparece en el AST como `BASE_TABLE`, igual que una tabla real
# (verificado). Distinguirlas NO es cosmético: reescribir el nombre de una CTE a una
# identidad física rompería la query, y no reescribir una tabla real la dejaría sin
# resolver. Los nombres de CTE viven en `cte_map` y su alcance ANIDA, así que se
# recorre con una pila de ámbitos en vez de recolectarlos todos en un saco.


def _claves_cte(nodo: dict) -> "set[str]":
    mapa = (nodo.get("cte_map") or {}).get("map") or []
    return {e.get("key", "").lower() for e in mapa if isinstance(e, dict) and e.get("key")}


def _recorrer(nodo, ambitos: "list[set[str]]", visita) -> None:
    if isinstance(nodo, dict):
        propias = _claves_cte(nodo) if "cte_map" in nodo else set()
        if propias:
            ambitos = ambitos + [propias]
        if nodo.get("type") == "BASE_TABLE":
            visita(nodo, ambitos)
        for v in nodo.values():
            _recorrer(v, ambitos, visita)
    elif isinstance(nodo, list):
        for v in nodo:
            _recorrer(v, ambitos, visita)


def refs_de_tabla(ast: dict) -> "list[dict]":
    """Las tablas REALES referenciadas, en orden de aparición y sin duplicar.

    Excluye las referencias a CTE. Devuelve `{catalog, schema, table}` — `catalog` y
    `schema` vacíos cuando el usuario escribió el nombre a secas.
    """
    fuera: list[dict] = []
    vistas: set[tuple] = set()

    def visita(nodo: dict, ambitos: "list[set[str]]") -> None:
        cat = nodo.get("catalog_name") or ""
        esq = nodo.get("schema_name") or ""
        tab = nodo.get("table_name") or ""
        if not tab:
            return
        # Un nombre a secas ligado por un `WITH` de un ámbito activo es una CTE.
        if not cat and not esq and any(tab.lower() in a for a in ambitos):
            return
        clave = (cat.lower(), esq.lower(), tab.lower())
        if clave in vistas:
            return
        vistas.add(clave)
        fuera.append({"catalog": cat, "schema": esq, "table": tab})

    _recorrer(ast, [], visita)
    return fuera


# ── M3 · F1 · Los constructos de CATÁLOGO del motor ─────────────────────────────
#
# El agujero que cierra esto (H·B), medido en vivo el 2026-08-01 con `enforce` puesto:
#
#     SELECT (SELECT count(*) FROM (SHOW ALL TABLES)) AS x, count(*) FROM animal_events
#     rebanada = {animal_events: …}   →   200 · **144 tablas del lago**
#
# `reescribir_refs` recorre nodos `BASE_TABLE`. Un `SHOW` **no es un `BASE_TABLE`**, así
# que atravesaba la resolución sin que nadie lo mirara — y el motor no sabe filtrar por
# tenencia: ve identidades físicas de TODOS los workspaces (§1-bis del plan). El dato
# ajeno seguía protegido por la rebanada; la metadata, no.
#
# La regla NO enumera palabras: sale de la forma que el propio motor da al AST (medido).
#
#     SHOW ALL TABLES   → SHOW_REF · show_type=SHOW_UNQUALIFIED · query=None
#     SUMMARIZE ventas  → SHOW_REF · show_type=SUMMARY  · query={… from_table: BASE_TABLE}
#     DESCRIBE ventas   → SHOW_REF · show_type=DESCRIBE · query={… from_table: BASE_TABLE}
#
# Luego: **un `SHOW_REF` sin `query` le pregunta al catálogo del motor** y se prohíbe;
# con `query`, lo que lee es una tabla, y esa tabla ya la gobierna el recorrido de
# `BASE_TABLE`. `SUMMARIZE` y `DESCRIBE <tabla autorizada>` siguen funcionando.

#: Espeja `ALLOWED_TABLE_FUNCTIONS` de Node (`lib/warehouse/query/sql-parse.ts`).
#: Generadores puros: sin sistema de ficheros, sin catálogo. Defensa en profundidad —
#: Node ya las rechaza, pero este servicio es alcanzable directamente.
FUNCIONES_DE_TABLA_PERMITIDAS = frozenset({"generate_series", "range", "unnest", "repeat"})


def _recorrer_todo(nodo, visita) -> None:
    if isinstance(nodo, dict):
        visita(nodo)
        for v in nodo.values():
            _recorrer_todo(v, visita)
    elif isinstance(nodo, list):
        for v in nodo:
            _recorrer_todo(v, visita)


def refs_de_catalogo(ast: dict) -> "list[str]":
    """Constructos que le preguntan al CATÁLOGO DEL MOTOR (o al sistema de ficheros).

    Devuelve etiquetas legibles, vacío si no hay ninguno. No decide: la puerta decide.
    """
    fuera: list[str] = []

    def visita(nodo: dict) -> None:
        tipo = nodo.get("type")
        if tipo == "SHOW_REF" and nodo.get("query") is None:
            etiqueta = nodo.get("table_name") or nodo.get("show_type") or "SHOW"
            fuera.append(f"SHOW:{etiqueta}")
        elif tipo == "TABLE_FUNCTION":
            fn = nodo.get("function") or {}
            nombre = fn.get("function_name") or ""
            if nombre and nombre.lower() not in FUNCIONES_DE_TABLA_PERMITIDAS:
                fuera.append(f"{nombre}()")

    _recorrer_todo(ast, visita)
    # Sin duplicar, conservando el orden de aparición.
    vistas: set[str] = set()
    return [x for x in fuera if not (x in vistas or vistas.add(x))]


def _split3(fqn: str) -> "tuple[str, str, str]":
    """`catalogo."esquema.con.puntos".tabla` → las tres partes, sin comillas.

    El esquema Iceberg es MULTI-NIVEL (`main.default`) y viaja citado, así que partir
    por puntos a ciegas lo rompería en pedazos — el mismo fallo silencioso que la
    divergencia de cintura de F3: no da error, apunta a otro sitio.
    """
    partes: list[str] = []
    buf: list[str] = []
    entre_comillas = False
    i = 0
    while i < len(fqn):
        c = fqn[i]
        if entre_comillas:
            if c == '"':
                if fqn[i + 1:i + 2] == '"':
                    buf.append('"'); i += 2; continue
                entre_comillas = False; i += 1; continue
            buf.append(c); i += 1; continue
        if c == '"':
            entre_comillas = True; i += 1; continue
        if c == ".":
            partes.append("".join(buf)); buf = []; i += 1; continue
        buf.append(c); i += 1
    partes.append("".join(buf))
    if len(partes) != 3:
        raise ValueError(f"se esperaban 3 partes en el FQN, llegaron {len(partes)}: {fqn!r}")
    return partes[0], partes[1], partes[2]


def reescribir_refs(ast: dict, mapa: "dict[str, tuple[str, str, str]]") -> "list[str]":
    """Reescribe cada tabla a su identidad FÍSICA, in-place.

    `mapa`: nombre lógico en minúsculas → `(catalog, schema, table)` físicos. Es la
    **rebanada autorizada** que manda la puerta: lo que no está en ella no se
    reescribe y se devuelve como no resuelto. Deny-by-default estructural — hoy un
    escáner de texto puede no ver una tabla y dejarla pasar; aquí es imposible.
    """
    sin_resolver: list[str] = []

    def visita(nodo: dict, ambitos: "list[set[str]]") -> None:
        cat = nodo.get("catalog_name") or ""
        esq = nodo.get("schema_name") or ""
        tab = nodo.get("table_name") or ""
        if not tab:
            return
        if not cat and not esq and any(tab.lower() in a for a in ambitos):
            return  # CTE
        # La clave admite el nombre a secas y la coordenada cualificada, que es como
        # el usuario puede haberla escrito (`ventas` o `main.default.ventas`).
        # ⭐ Una tabla que YA viene en forma física es legítima **si y sólo si** su
        #   identidad está entre las AUTORIZADAS. Dos motivos, y el segundo importa
        #   más que el primero:
        #
        #   1. Node pre-cualifica antes de enviar, así que en la fase de sombra el AST
        #      ve identidades físicas. Sin esta comprobación toda query saldría como
        #      «sin resolver» — un 403 sobre lecturas válidas el día del `enforce`.
        #   2. Y al revés: si alguien escribe a mano el FQN físico de OTRO tenant, no
        #      está en los valores de la rebanada y **se delata**. El escáner de texto
        #      no distinguía eso; aquí sale gratis.
        if cat and esq:
            fisica = (cat, esq, tab)
            if any(v == fisica for v in mapa.values()):
                return

        candidatas = [tab.lower()]
        if esq:
            candidatas.insert(0, f"{esq}.{tab}".lower())
        if cat and esq:
            candidatas.insert(0, f"{cat}.{esq}.{tab}".lower())
        for c in candidatas:
            destino = mapa.get(c)
            if destino:
                nodo["catalog_name"], nodo["schema_name"], nodo["table_name"] = destino
                return
        sin_resolver.append(".".join(p for p in (cat, esq, tab) if p))

    _recorrer(ast, [], visita)
    return sin_resolver
