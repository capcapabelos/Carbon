"""El motor: una conexión DuckDB con el catálogo Lakekeeper adjunto.

Reutiliza el setup validado en F0 (scripts/duckdb/f0-smoke.sql):
INSTALL/LOAD iceberg+httpfs+icu · SECRET OAuth2 (keycloak) · SECRET s3 (R2
estáticas) · ATTACH con ACCESS_DELEGATION_MODE 'none' (vending roto, §7.2).

Concurrencia (P1, 2026-08-05): un POOL DE CURSORES sobre una sola instancia. La
conexión padre es la dueña del ATTACH, de los SECRET y del contrato de dialecto;
el SQL de usuario NUNCA corre en ella — corre en cursores prestados, acotados por
un semáforo. Hasta P1 había un único lock, o sea **una query concurrente para
todos los workspaces**: el segundo que pulsaba Ejecutar se iba con 503.

Las cuatro propiedades en las que descansa el pool están MEDIDAS sobre 1.5.4, no
supuestas — ver `scripts/duckdb/probe-cursor-pool.py`.
"""

from __future__ import annotations

import json
import logging
import os
import queue
import random
import re
import threading
import time

import duckdb
import pyarrow as pa

from .config import Settings

logger = logging.getLogger(__name__)

_EXTENSIONS = ("iceberg", "httpfs", "icu")
_IDENT_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")

# ── H4 · Identificadores: PARTIR y RE-CITAR, nunca interpolar ─────────────────
#
# `/columns` interpolaba el FQN CRUDO del body en un f-string ejecutable, sobre la
# MISMA conexión que tiene adjunto Lakekeeper y las credenciales R2 — y el guard de
# `;` vive sólo en `/query`, que este endpoint no atraviesa. Verificado contra
# DuckDB 1.5.4: `… LIMIT 0; DROP TABLE t; --` se acepta como multi-statement y la
# tabla queda borrada, sin fila de ledger ni de sync_log. `ensure_namespace` tenía
# el mismo agujero contra `CREATE SCHEMA`.
#
# El arreglo NO es una lista negra de caracteres peligrosos —esas se escapan solas—:
# el identificador se VALIDA contra una lista blanca y se RE-CITA server-side, así
# que lo que llega deja de ser SQL y pasa a ser un nombre. Deny-by-default.

# Un namespace Iceberg es MULTI-NIVEL (`main.default`) y DuckDB lo expone como un
# schema cuyo nombre lleva el punto. Los cinco vivos hoy: datasets, bench, main,
# main.test, main.default.
_NAMESPACE_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_.\-]*$")
_MAX_IDENT_LEN = 256


class IdentifierError(ValueError):
    """Un identificador que no se puede probar seguro. Nunca se interpola."""


def _split_qualified_name(name: str) -> "list[str]":
    """Parte `a."b.c".d` en ['a', 'b.c', 'd'] respetando las comillas dobles y el
    escape SQL `""`. No valida: sólo separa."""
    parts: list[str] = []
    buf: list[str] = []
    in_quotes = False
    i, n = 0, len(name)
    while i < n:
        ch = name[i]
        if in_quotes:
            if ch == '"':
                if i + 1 < n and name[i + 1] == '"':  # "" = una comilla literal
                    buf.append('"')
                    i += 2
                    continue
                in_quotes = False
                i += 1
                continue
            buf.append(ch)
            i += 1
            continue
        if ch == '"':
            in_quotes = True
            i += 1
            continue
        if ch == ".":
            parts.append("".join(buf))
            buf = []
            i += 1
            continue
        buf.append(ch)
        i += 1
    if in_quotes:
        raise IdentifierError("comilla sin cerrar")
    parts.append("".join(buf))
    return parts


def safe_namespace(namespace: str) -> str:
    """Namespace validado y CITADO, listo para interpolar. Lanza si no encaja.

    ⚠️ NO se parte por puntos: un namespace Iceberg multi-nivel (`main.test`) es UN
    identificador que CONTIENE puntos, y DuckDB lo expone como un schema cuyo nombre
    los lleva. Partirlo y re-unirlo perdía los puntos (`main.test` → `maintest`), que
    es la misma forma de fallo que la divergencia de cintura de F3: no da error,
    apunta en silencio a otro sitio."""
    raw = namespace.strip()
    if len(raw) >= 2 and raw.startswith('"') and raw.endswith('"'):
        raw = raw[1:-1].replace('""', '"')
    if not raw or len(raw) > _MAX_IDENT_LEN or not _NAMESPACE_RE.match(raw):
        raise IdentifierError(f"namespace inválido: {namespace!r}")
    return f'"{raw}"'


def safe_table_fqn(alias: str, fqn: str) -> "tuple[str, str]":
    """Valida un FQN de tres partes del catálogo ADJUNTO y devuelve
    `(fqn re-citado, nombre físico de la tabla)`.

    Ancla el catálogo al adjunto a propósito: `/columns` no tiene por qué poder
    alcanzar ningún otro, y eso convierte un endpoint de metadata en una superficie
    acotada en vez de un ejecutor de propósito general."""
    parts = _split_qualified_name(fqn.strip())
    if len(parts) != 3:
        raise IdentifierError(
            f"se esperaban 3 partes (catálogo.namespace.tabla), llegaron {len(parts)}"
        )
    catalog, namespace, table = parts
    if catalog != alias:
        raise IdentifierError(f"catálogo no adjunto: {catalog!r}")
    if not namespace or len(namespace) > _MAX_IDENT_LEN or not _NAMESPACE_RE.match(namespace):
        raise IdentifierError(f"namespace inválido: {namespace!r}")
    if not table or len(table) > _MAX_IDENT_LEN or not _IDENT_RE.match(table):
        raise IdentifierError(f"nombre de tabla inválido: {table!r}")
    return f'{alias}."{namespace}"."{table}"', table

# Errores de conflicto de concurrencia OPTIMISTA de Iceberg (el 2º commit sobre
# la misma tabla). El retry gobernado (F4.1) solo reintenta ESTOS.
_CONFLICT_RE = re.compile(
    r"conflict|concurrent|commitfailed|already been updated|was updated|stale|\b409\b",
    re.I,
)


def _is_conflict(exc: Exception) -> bool:
    return bool(_CONFLICT_RE.search(str(exc)))


# ── Clasificación read/write ROBUSTA (F4.2 · seguridad) ─────────────────────
# El guard NO puede mirar solo el primer keyword: `WITH cte AS (...) INSERT INTO
# t …` empieza por WITH pero ES un write, y `EXPLAIN ANALYZE INSERT …` EJECUTA el
# INSERT. Un clasificador ingenuo dejaría escribir por el read-path, saltándose
# allow_writes y el write-target. Aquí pelamos EXPLAIN/ANALYZE + la lista de CTEs
# y clasificamos por el VERBO EFECTIVO del statement.

# Verbos cuyo statement es LECTURA PURA (no muta ni exfiltra). Todo lo demás
# (INSERT/UPDATE/DELETE/MERGE/CREATE/DROP/ALTER/TRUNCATE/COPY/ATTACH/…) = WRITE.
#
# ⚠️ `PRAGMA` SALIÓ de esta lista (2026-07-31). Encontrado por el diferencial en frío
# de la sombra (`scripts/shadow_differential.py`), no por el canary: es una FAMILIA
# donde unas formas leen y otras MUTAN el estado de la sesión, y el primer keyword no
# las distingue. Medido con el parser del motor:
#
#     PRAGMA version              → SELECT   (lectura)
#     PRAGMA memory_limit='1B'    → SET      (¡muta!)
#     PRAGMA threads=1            → SET      (¡muta!)
#     PRAGMA disable_optimizer    → PRAGMA   (¡muta!)
#
# duck-server sirve a TODOS los workspaces por UNA conexión compartida, así que un
# `memory_limit='1B'` colado por el read-path degrada a todo el mundo. Fuera de la
# lista se cae del lado seguro; quien necesite la versión tiene `SELECT version()`.
_PURE_READ_VERBS = {
    "SELECT", "VALUES", "FROM", "TABLE", "SHOW", "DESCRIBE", "DESC",
    "SUMMARIZE",
}


def _clean_sql(sql: str) -> str:
    """Un solo paso CONSCIENTE DE ESTADO que quita comentarios (bloque `/* */`
    ANIDADOS + línea `--`) y colapsa literales de texto ('...') a '', PRESERVANDO
    identificadores citados ("...") verbatim. Necesario porque DuckDB soporta
    comentarios anidados (un regex non-greedy deja SQL colgando y oculta el verbo
    real → bypass del clasificador y del extractor de target)."""
    out: list[str] = []
    i, n = 0, len(sql)
    while i < n:
        two = sql[i:i + 2]
        if two == "--":                       # comentario de línea
            j = sql.find("\n", i)
            i = n if j < 0 else j
            out.append(" ")
            continue
        if two == "/*":                        # comentario de bloque (anidado)
            depth, i = 1, i + 2
            while i < n and depth > 0:
                t = sql[i:i + 2]
                if t == "/*":
                    depth += 1; i += 2
                elif t == "*/":
                    depth -= 1; i += 2
                else:
                    i += 1
            out.append(" ")
            continue
        c = sql[i]
        if c == "'":                           # literal de texto → ''
            i += 1
            while i < n:
                if sql[i] == "'":
                    if sql[i + 1:i + 2] == "'":
                        i += 2; continue
                    i += 1; break
                i += 1
            out.append("''")
            continue
        if c == '"':                           # identificador citado → verbatim
            out.append('"'); i += 1
            while i < n:
                if sql[i] == '"':
                    if sql[i + 1:i + 2] == '"':
                        out.append('""'); i += 2; continue
                    out.append('"'); i += 1; break
                out.append(sql[i]); i += 1
            continue
        out.append(c); i += 1
    return "".join(out)


def _skip_parens(s: str, i: int) -> int:
    """`s[i]` == '(' → índice justo tras el ')' que balancea. CONSCIENTE de
    identificadores citados ("...") — un `)` dentro de `"a)b"` NO cierra."""
    depth = 0
    n = len(s)
    while i < n:
        c = s[i]
        if c == '"':                           # saltar el identificador entero
            i += 1
            while i < n:
                if s[i] == '"':
                    if s[i + 1:i + 2] == '"':
                        i += 2; continue
                    i += 1; break
                i += 1
            continue
        if c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
            if depth == 0:
                return i + 1
        i += 1
    return i


# Verbos que, al inicio del CUERPO de un CTE, lo hacen data-modifying (Postgres
# `WITH d AS (DELETE …) SELECT …`). DuckDB 1.5.4 los RECHAZA hoy, pero si alguna
# vez soporta DML-en-CTE, el statement (top=SELECT) sería write disfrazado de read.
_CTE_WRITE_VERBS = {"INSERT", "UPDATE", "DELETE", "MERGE"}


def _peek_body_verb(s: str, open_idx: int) -> str:
    """Primer keyword dentro de `(` en `open_idx`, saltando espacios y `(` anidados."""
    j, n = open_idx + 1, len(s)
    while j < n and (s[j].isspace() or s[j] == "("):
        j += 1
    vm = re.match(r"[A-Za-z_]+", s[j:])
    return vm.group(0).upper() if vm else ""


def _skip_with_ctes(s: str) -> "tuple[str, bool]":
    """`s` empieza por WITH (ya stripped) → (resto TRAS la lista de CTEs posicionado
    en el verbo real del statement, has_write_cte). `has_write_cte`=True si algún
    cuerpo de CTE empieza por un verbo data-modifying → el caller clasifica write."""
    m = re.match(r"\s*WITH\b\s*(?:RECURSIVE\b\s*)?", s, re.I)
    if not m:
        return s, False
    i, n = m.end(), len(s)
    has_write = False
    while i < n:
        nm = re.match(r'\s*(?:"[^"]*"|[A-Za-z_]\w*)\s*', s[i:])   # nombre de la CTE
        if not nm:
            break
        i += nm.end()
        if i < n and s[i] == "(":                                 # lista de columnas opcional
            i = _skip_parens(s, i)
        am = re.match(r"\s*AS\s+", s[i:], re.I)
        if not am:
            break
        i += am.end()
        mm = re.match(r"\s*(?:NOT\s+)?MATERIALIZED\s+", s[i:], re.I)  # [NOT] MATERIALIZED opcional
        if mm:
            i += mm.end()
        pm = re.match(r"\s*\(", s[i:])                            # cuerpo de la CTE
        if not pm:
            break
        i += pm.end() - 1
        if _peek_body_verb(s, i) in _CTE_WRITE_VERBS:            # data-modifying CTE
            has_write = True
        i = _skip_parens(s, i)
        cm = re.match(r"\s*,", s[i:])                             # ¿otra CTE?
        if cm:
            i += cm.end()
            continue
        break
    return s[i:].lstrip(), has_write


def classify_statement(sql: str) -> str:
    """'read' | 'write'. Deny-by-default: verbo desconocido → 'write'.

    Pela en BUCLE los envoltorios que NO cambian la naturaleza del statement
    interno y clasifica por el VERBO EFECTIVO:
      · EXPLAIN [ (opciones) | ANALYZE | VERBOSE ]  — CUALQUIER `EXPLAIN <write>` se
        trata como write (conservador): `EXPLAIN (ANALYZE) DELETE` EJECUTA, y las
        opciones parentizadas hacen inviable distinguir con seguridad si ejecuta →
        no lo intentamos, clasificamos el interno.
      · WITH <ctes> — un `WITH … INSERT` es write.
    """
    s = _clean_sql(sql).lstrip()
    for _ in range(12):                        # cota anti-bucle
        em = re.match(r"EXPLAIN\b", s, re.I)
        if em:
            s = s[em.end():].lstrip()
            if s.startswith("("):              # EXPLAIN (opciones…) — saltar la lista
                s = s[_skip_parens(s, 0):].lstrip()
            else:                              # EXPLAIN ANALYZE/VERBOSE (palabras sueltas)
                while True:
                    wm = re.match(r"(?:ANALYZE|VERBOSE)\b\s*", s, re.I)
                    if not wm:
                        break
                    s = s[wm.end():]
            continue
        if re.match(r"WITH\b", s, re.I):
            nxt, has_write_cte = _skip_with_ctes(s)
            if has_write_cte:
                return "write"                 # CTE data-modifying (defensa a futuro)
            if nxt != s:
                s = nxt.lstrip()
                continue
        break
    vm = re.match(r"[A-Za-z_]+", s)
    verb = vm.group(0).upper() if vm else ""
    return "read" if verb in _PURE_READ_VERBS else "write"


def is_read_only(sql: str) -> bool:
    return classify_statement(sql) == "read"


# ── Enforcement del DESTINO de escritura (F4.2 · deny-by-default de tenencia) ─
# Un statement DML escribe EXACTAMENTE una tabla (la que sigue al verbo); los
# CTE/subqueries son solo lecturas. Acotar ese target cierra la escalada de
# tenencia: Node autoriza el destino FUERA DE BANDA y aquí verificamos que el DML
# no escriba otra tabla. NO sustituye la autorización de Node (workspace
# ownership); es defensa-en-profundidad server-side (con la god-key R2 compartida
# el object store no aísla tenants — la barrera es esta + la autorización aguas
# arriba).

_IDENT = r'(?:"[^"]*"|[A-Za-z_][A-Za-z0-9_$]*)'
_FQN = rf"{_IDENT}(?:\.{_IDENT})*"
_WRITE_TARGET_RE = re.compile(
    rf"^\s*(?:"
    rf"INSERT\s+(?:OR\s+\w+\s+)?INTO"
    rf"|UPDATE"
    rf"|DELETE\s+FROM"
    rf"|MERGE\s+INTO"
    rf"|CREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMP(?:ORARY)?\s+)?TABLE(?:\s+IF\s+NOT\s+EXISTS)?"
    rf"|DROP\s+TABLE(?:\s+IF\s+EXISTS)?"
    rf"|ALTER\s+TABLE"
    rf"|TRUNCATE(?:\s+TABLE)?"
    rf")\s+(?P<target>" + _FQN + r")",
    re.I,
)


def extract_write_target(sql: str) -> "str | None":
    """FQN de la tabla que ESCRIBE el DML (la que sigue al verbo). None si el verbo
    no es un DML-con-target reconocido (COPY/ATTACH/…, o un write con prefijo
    EXPLAIN/WITH) → el caller lo rechaza si exige target. Usa `_clean_sql` para que
    un comentario anidado entre el verbo y el target no falsee el destino."""
    m = _WRITE_TARGET_RE.match(_clean_sql(sql).lstrip())
    return m.group("target").strip() if m else None


def _split_fqn(fqn: str) -> "list[str]":
    parts, cur, in_q = [], "", False
    for ch in fqn:
        if ch == '"':
            in_q = not in_q
            cur += ch
        elif ch == "." and not in_q:
            parts.append(cur)
            cur = ""
        else:
            cur += ch
    parts.append(cur)
    return parts


def normalize_fqn(fqn: str) -> "tuple[str, ...]":
    """Canonicaliza un FQN a tupla de partes (sin comillas, lower, sin espacios)
    para comparar el target del DML vs el autorizado de forma robusta."""
    return tuple(p.strip().strip('"').strip().lower() for p in _split_fqn(fqn))


def write_target_matches(sql: str, authorized: str) -> bool:
    """True sii el DML escribe EXACTAMENTE la tabla autorizada."""
    target = extract_write_target(sql)
    if target is None:
        return False
    return normalize_fqn(target) == normalize_fqn(authorized)


def _extract_affected(cur: "duckdb.DuckDBPyConnection") -> "int | None":
    """Filas afectadas de un DML. DuckDB devuelve una única fila/columna con el
    Count para INSERT/UPDATE/DELETE (y las filas creadas para CTAS); DDL puro
    (CREATE SCHEMA/DROP) no devuelve nada → None. bool se descarta (no es un count)."""
    try:
        fetched = cur.fetchall()
    except Exception:  # noqa: BLE001 — un statement sin result set
        return None
    if (
        len(fetched) == 1
        and len(fetched[0]) == 1
        and isinstance(fetched[0][0], int)
        and not isinstance(fetched[0][0], bool)
    ):
        return int(fetched[0][0])
    return None

# ── Arrow physical type → logical BASE_TYPE (espejo INVERSO de
# lib/types/iceberg-types.ts BASE_TYPE_TO_ICEBERG + ml-runner types.py). El
# segundo elemento = string-encode (evita pérdida de precisión JS > 2^53 en
# int64/decimal). Debe NO divergir del mapa canónico — lo cubre el harness F1.1.
def pa_type_to_logical(t: "pa.DataType") -> "tuple[str, bool]":
    if pa.types.is_boolean(t):
        return ("Boolean", False)
    if pa.types.is_int64(t) or pa.types.is_uint64(t):
        return ("Long", True)          # string-encode: fuera del rango seguro JS
    if pa.types.is_integer(t):
        return ("Integer", False)
    if pa.types.is_float32(t):
        return ("Float", False)
    if pa.types.is_float64(t):
        return ("Double", False)
    if pa.types.is_decimal(t):
        return ("Decimal", True)       # string-encode: precisión exacta
    if pa.types.is_date(t):
        return ("Date", False)
    if pa.types.is_time(t):
        return ("Time", False)
    if pa.types.is_timestamp(t):
        return ("Timestamp", False)    # ISO via json default=str
    if pa.types.is_binary(t) or pa.types.is_large_binary(t):
        return ("Binary", True)
    if pa.types.is_list(t) or pa.types.is_large_list(t):
        return ("Array", False)
    if pa.types.is_struct(t):
        return ("Object", False)
    if pa.types.is_map(t):
        return ("Map", False)
    # string/large_string y todo lo demás. OJO: los 12 BASE_TYPES complejos
    # (Object/Map/Array/geo/media…) llegan como string (Stage 0a) → el OVERLAY
    # semántico contra datasets.schema lo hace Node (iceberg-decode.ts).
    return ("String", False)


_LINE_RE = re.compile(r"LINE (\d+):")


def parse_duck_error(exc: Exception) -> dict:
    """Excepción DuckDB → error estructurado para el marker Monaco del editor.

    M0 · Con `errors_as_json=true` (contrato de dialecto) el motor ENTREGA la
    estructura en vez de hacérnosla adivinar: `exception_type`, `error_subtype`,
    `position` (offset de carácter) y `candidates` («¿quisiste decir…?»). Antes esto
    era una regex buscando «LINE n» en el texto — otra rueda reinventada.

    Se conserva la ruta por texto porque el JSON llega **precedido** de un prefijo
    humano (`Catalog Error: {...}`) y porque en dev local el ajuste puede no estar
    puesto. El contrato de salida no cambia: la route ya consume estas claves.
    """
    msg = str(exc)
    datos: dict = {}
    inicio = msg.find("{")
    if inicio != -1:
        try:
            datos = json.loads(msg[inicio:])
        except (ValueError, TypeError):
            datos = {}

    line = None
    m = _LINE_RE.search(msg)
    if m:
        try:
            line = int(m.group(1))
        except ValueError:
            line = None

    mensaje = datos.get("exception_message") or (msg.splitlines()[0] if msg else "query_failed")
    salida = {
        # El tipo del motor ('Catalog', 'Parser', 'Conversion') es más útil que el de
        # la clase Python, que ya venía envuelta.
        "error_type": datos.get("exception_type") or type(exc).__name__,
        "message": str(mensaje)[:500],
        "line": line,
        "detail": msg[:2000],
    }
    if datos.get("error_subtype"):
        salida["error_subtype"] = datos["error_subtype"]
    if datos.get("position") is not None:
        # Offset de CARÁCTER en la sentencia — más preciso que el número de línea y
        # lo que Monaco necesita para subrayar el token exacto.
        try:
            salida["position"] = int(datos["position"])
        except (TypeError, ValueError):
            pass
    if datos.get("candidates"):
        # «¿Quisiste decir…?» — el motor ya lo calcula; regalarlo al usuario es gratis.
        salida["candidates"] = str(datos["candidates"])[:200]
    return salida


def _lit(value: str) -> str:
    """Literal SQL seguro (escapa comillas simples)."""
    return "'" + value.replace("'", "''") + "'"


def _s3_host(endpoint: str) -> str:
    """DuckDB S3 SECRET quiere el host sin esquema."""
    return re.sub(r"^https?://", "", endpoint).rstrip("/")


def _sanea_no_finitos(rows: "list[dict]") -> None:
    """`Infinity`/`-Infinity`/`NaN` → string, in-place.

    **JSON no tiene no-finitos** (RFC 8259), pero `json.dumps` de Python los emite
    crudos (`Infinity`, `NaN`) y **`JSON.parse` los rechaza**. Resultado medido en
    prod: `SELECT 1/0` devolvía HTTP **200 con un cuerpo imparseable** — el peor tipo
    de fallo, porque parece éxito.

    Se emiten como **string**, no como `null`: `null` confundiría un `inf` con un
    `NULL` real, y precisamente la división por cero es la divergencia ANSI que este
    contrato publica (spec §7.6) — colapsarla sería borrar la evidencia. Es además lo
    que hace la API REST de BigQuery, y es coherente con cómo ya serializamos
    BIGINT/DECIMAL (string por precisión): el tipo lógico va aparte, en `columns`.

    El camino **Arrow no se toca**: Arrow sí representa no-finitos de forma nativa.
    Esto es una limitación del sobre JSON, y se arregla sólo ahí.
    """
    for r in rows:
        for k, v in r.items():
            if isinstance(v, float) and (v != v or v in (float("inf"), float("-inf"))):
                r[k] = "NaN" if v != v else ("Infinity" if v > 0 else "-Infinity")


def loaded_extensions(con: "duckdb.DuckDBPyConnection") -> "dict[str, str]":
    """Las extensiones NO enlazadas estáticamente y su versión exacta."""
    rows = con.execute(
        "SELECT extension_name, extension_version FROM duckdb_extensions() "
        "WHERE install_mode = 'REPOSITORY' ORDER BY 1"
    ).fetchall()
    return {n: v for n, v in rows}


def verify_extension_pin(con: "duckdb.DuckDBPyConnection", settings: Settings) -> None:
    """M0 · El motor debe ser EXACTAMENTE el de la imagen.

    Toda la tesis «un solo parser» (y con ella el contrato de dialecto) descansa en
    que parser y ejecutor sean el mismo binario. Las extensiones NO van dentro de
    `duckdb==1.5.4`: se resuelven aparte, y una puede moverse sin que nadie toque el
    repo. Ya nos pasó con un DEFAULT ajeno gobernando nuestro comportamiento
    (`SUPPORT_NESTED_NAMESPACES`), y costó una tarde.

    El manifiesto lo escribe el Dockerfile con las versiones del build. Aquí se
    compara: si en runtime hay una extensión que no estaba, o con otra versión, se
    bajó de la red — el motor no es el que creemos y **no se sirve**.

    Sin manifiesto (dev local, tests) se avisa y se sigue: el pin es una propiedad de
    la imagen, no del código.
    """
    real = loaded_extensions(con)
    if not settings.duckdb_extension_dir:
        logger.warning("sin DUCKDB_EXTENSION_DIR — extensiones SIN pinear: %s", real)
        return

    ruta = os.path.join(settings.duckdb_extension_dir, "manifest.json")
    if not os.path.exists(ruta):
        logger.warning("sin manifiesto en %s — extensiones SIN verificar: %s", ruta, real)
        return

    with open(ruta, encoding="utf-8") as fh:
        esperado: dict = json.load(fh)

    desvios = [
        f"{n}: imagen={esperado.get(n, '(ausente)')} runtime={v}"
        for n, v in sorted(real.items())
        if esperado.get(n) != v
    ]
    if desvios:
        raise RuntimeError(
            "extension_pin_violado: el motor NO es el de la imagen — "
            + " · ".join(desvios)
            + ". Algo se descargó en runtime; el contrato de dialecto no está garantizado."
        )
    logger.info("extensiones verificadas contra el manifiesto: %s", real)


# Los cuatro ajustes que SON el contrato de dialecto. Se declaran con `SET GLOBAL`
# —no con `SET`— por lo que se midió en P1, y es una diferencia que no se ve venir:
#
#   `SET x=…` en la conexión padre **NO lo heredan los cursores**. Medido en 1.5.4:
#   padre `errors_as_json`=true · cursor recién creado=false · y sus errores salen
#   SIN el JSON estructurado. `SET GLOBAL x=…` sí se hereda (verificado igual).
#
# ⚠️ Y no vale mirar `duckdb_settings()` para saberlo. Su columna `scope` describe de
# dónde viene el valor EN VIGOR, no la capacidad del ajuste: en una conexión limpia
# `errors_as_json` sale `GLOBAL` —que es justo lo que hace creer que `SET` basta— y en
# cuanto alguien hace un `SET` normal pasa a `LOCAL`. La misma consulta contesta dos
# cosas distintas según lo que haya pasado antes.
#
# Es la misma clase de error que ya costó una tarde con `SUPPORT_NESTED_NAMESPACES`: un
# comportamiento ajeno gobernando el nuestro sin que nadie lo decidiera. Por eso debajo
# no se declara y ya: se COMPRUEBA sobre un cursor nuevo, que es el ejecutor real.
_CONTRATO_DIALECTO = (
    # Casting implícito desde VARCHAR: apagado (ya es el default).
    ("old_implicit_casting", "false"),
    # Semántica IEEE754 en flotantes: declarada.
    ("ieee_floating_point_ops", "true"),
    # Un subquery escalar con varias filas es un ERROR, no una fila al azar.
    ("scalar_subquery_error_on_multiple_rows", "true"),
    # ⭐ Errores ESTRUCTURADOS: exception_type · error_subtype · position ·
    #    candidates («¿quisiste decir?»). Hoy `parse_duck_error` saca la línea con
    #    una regex sobre el texto; esto lo entrega el motor.
    ("errors_as_json", "true"),
)


def apply_dialect_contract(con: "duckdb.DuckDBPyConnection") -> None:
    """M0 · Declara la ESTRICTEZ, aunque coincida con el default (spec §7.6).

    Medido sobre 1.5.4: DuckDB ya lanza en desbordamiento, casts inválidos, casts
    estrechantes y fechas imposibles — ANSI justo donde Spark 4 rompió compatibilidad.
    No hay nada que activar. Lo que sí hay que hacer es **no heredarlo en silencio**:
    sin declararlo, nuestra estrictez es lo que DuckDB decida y puede moverse entre
    versiones. Estas líneas convierten un default ajeno en contrato propio.

    Divergencia CONOCIDA y publicada: la división por cero devuelve `inf`/`NULL` en vez
    de lanzar, y **no existe palanca** para cambiarlo (`ieee_floating_point_ops=false`
    la pasa de `inf` a `NULL`, pero sigue sin lanzar). Se documenta, no se simula.

    P1 · Se declara GLOBAL y **se verifica sobre un cursor nuevo**, porque desde P1 el
    SQL de usuario NO corre en esta conexión: corre en cursores. Un contrato que el
    ejecutor real no ve no es un contrato.
    """
    for nombre, valor in _CONTRATO_DIALECTO:
        con.execute(f"SET GLOBAL {nombre}={valor}")

    # El control: lo que ve un cursor RECIÉN creado, que es lo que verá una query.
    sonda = con.cursor()
    try:
        desvios = [
            f"{nombre}: esperado={valor} cursor={real}"
            for nombre, valor in _CONTRATO_DIALECTO
            for (real,) in [sonda.execute(f"SELECT current_setting('{nombre}')").fetchone()]
            if str(real).lower() != valor
        ]
    finally:
        sonda.close()
    if desvios:
        raise RuntimeError(
            "contrato_de_dialecto_no_heredado: los cursores NO ven la estrictez declarada — "
            + " · ".join(desvios)
            + ". El SQL de usuario corre en cursores; servir así sería publicar un contrato falso."
        )
    logger.info(
        "contrato de dialecto aplicado y VERIFICADO sobre un cursor (Carbon SQL · estrictez declarada)"
    )


def build_engine(settings: Settings) -> "DuckEngine":
    """Crea la conexión, instala/carga extensiones, define secrets y ATTACHea el
    catálogo. Lanza si algo falla (lo captura el lifespan → /health degradado)."""
    alias = settings.catalog_alias
    if not _IDENT_RE.match(alias):
        raise ValueError(f"catalog_alias inválido: {alias!r}")

    config = {}
    if settings.duckdb_extension_dir:
        config["extension_directory"] = settings.duckdb_extension_dir
    con = duckdb.connect(config=config)

    for ext in _EXTENSIONS:
        con.execute(f"INSTALL {ext}")
        con.execute(f"LOAD {ext}")

    # M0 · el motor tiene que ser EL QUE CREEMOS antes de declarar nada más.
    verify_extension_pin(con, settings)
    apply_dialect_contract(con)

    client_id, _, client_secret = settings.lakehouse_catalog_credential.partition(":")
    con.execute(
        "CREATE OR REPLACE SECRET lake_oauth ("
        "TYPE ICEBERG,"
        f"CLIENT_ID {_lit(client_id)},"
        f"CLIENT_SECRET {_lit(client_secret)},"
        f"OAUTH2_SERVER_URI {_lit(settings.lakehouse_catalog_oauth2_server_uri)},"
        f"OAUTH2_SCOPE {_lit(settings.lakehouse_catalog_scope)})"
    )
    # B · Prefiere la credencial de SÓLO LECTURA si está configurada. duck-server
    # consulta; no escribe snapshots (su DML va por la puerta, no por esta secret).
    # Ver docs/architecture/storage-perimeter.md §2·B.
    _ro = bool(settings.lakehouse_s3_ro_access_key_id and settings.lakehouse_s3_ro_secret_access_key)
    # ⚠️ P1 · «tener la variable puesta» no es «tener credencial de sólo lectura». En
    # Railway `LAKEHOUSE_S3_RO_ACCESS_KEY_ID` y `LAKEHOUSE_S3_ACCESS_KEY_ID` son EL MISMO
    # VALOR: el código elegía la RO, el log decía «perímetro B» y el perímetro no existía.
    # Un nombre de variable no es una capacidad — se compara, y si coinciden se dice.
    _ro_es_la_misma = _ro and (
        settings.lakehouse_s3_ro_access_key_id == settings.lakehouse_s3_access_key_id
    )
    _key = settings.lakehouse_s3_ro_access_key_id if _ro else settings.lakehouse_s3_access_key_id
    _sec = settings.lakehouse_s3_ro_secret_access_key if _ro else settings.lakehouse_s3_secret_access_key
    con.execute(
        "CREATE OR REPLACE SECRET r2 ("
        "TYPE S3,"
        f"KEY_ID {_lit(_key)},"
        f"SECRET {_lit(_sec)},"
        f"ENDPOINT {_lit(_s3_host(settings.lakehouse_s3_endpoint))},"
        f"REGION {_lit(settings.lakehouse_s3_region)},"
        + (f"SCOPE {_lit(settings.duck_s3_scope)}," if settings.duck_s3_scope else "")
        + "URL_STYLE 'path',"
        "USE_SSL true)"
    )
    if _ro_es_la_misma:
        logger.error(
            "PERIMETRO ABIERTO: LAKEHOUSE_S3_RO_ACCESS_KEY_ID es EL MISMO valor que "
            "LAKEHOUSE_S3_ACCESS_KEY_ID — la variable existe pero la credencial de solo "
            "lectura NO. duck-server lleva hoy una llave que puede ESCRIBIR todo el "
            "warehouse. Emite un token R2 'Object Read only' acotado al bucket "
            "(docs/runbooks/storage-perimeter-a-b.md) y compruébalo con el control "
            "negativo: scripts/storage/duck-ro-credential-gate.ts"
        )
    elif _ro:
        logger.info("r2 secret usa la credencial de SOLO LECTURA (perimetro B)")
    else:
        logger.warning(
            "r2 secret usa la credencial COMPARTIDA read-write. duck-server solo "
            "consulta: fija LAKEHOUSE_S3_RO_ACCESS_KEY_ID / _SECRET_ACCESS_KEY con un "
            "token de R2 de solo lectura. Ver docs/architecture/storage-perimeter.md"
        )
    if settings.duck_s3_scope:
        logger.info("r2 secret SCOPED to %s", settings.duck_s3_scope)
    else:
        logger.warning(
            "r2 secret SIN SCOPE — alcanza todo s3:// (H5). La defensa activa es el "
            "rechazo de funciones de tabla en la puerta; fija DUCK_S3_SCOPE para la "
            "defensa en profundidad."
        )
    # ⭐ SUPPORT_NESTED_NAMESPACES — SIN esto el motor lee un warehouse FANTASMA.
    #
    # Un namespace Iceberg tiene profundidad arbitraria (la REST API separa los
    # niveles con 0x1F, por eso el punto queda libre como carácter de nombre),
    # pero `duckdb-iceberg` sólo pide los anidados si se le indica: su default es
    # `support_nested_namespaces = false` (iceberg_attach.hpp). Con el default,
    # DuckDB veía `bench`/`datasets`/`main`/`test` —los de un solo nivel, legacy—
    # y CERO tablas de `main.default`, que es donde vive el warehouse real. El
    # SQL Editor consultaba un catálogo que no era el que escribe el writer.
    #
    # Medido contra nuestro Lakekeeper (DuckDB 1.5.4): false → main.default NO
    # EXISTE · true → 78 tablas en main.default y 42 en main.test. Con el flag,
    # el schema anidado se direcciona citado: lake."main.default".ds_<uuid>, que
    # es justo lo que produce `datasetFqn`/`fqn.ts`.
    #
    # ⚠️ Ni DuckDB ni sus extensiones están pineados: un default como éste puede
    # moverse entre despliegues sin que nadie toque el repo. Ver
    # docs/architecture/warehouse-sql-layer-sota.md §1.
    con.execute(
        f"ATTACH {_lit(settings.lakehouse_rest_warehouse)} AS {alias} ("
        "TYPE ICEBERG,"
        "SECRET lake_oauth,"
        f"ENDPOINT {_lit(settings.lakehouse_rest_uri)},"
        "SUPPORT_NESTED_NAMESPACES true,"
        "ACCESS_DELEGATION_MODE 'none')"
    )
    logger.info(
        "catalog attached: %s -> %s (nested namespaces ON)", alias, settings.lakehouse_rest_uri
    )
    return DuckEngine(
        con,
        alias,
        query_timeout_s=settings.duck_query_timeout_s,
        lock_timeout_s=settings.duck_lock_timeout_s,
        interrupt_grace_s=settings.duck_interrupt_grace_s,
        max_concurrency=settings.duck_max_concurrent_queries,
        storage_credential="read_only" if (_ro and not _ro_es_la_misma) else "shared_read_write",
        warehouse=settings.lakehouse_rest_warehouse,
    )


class EngineBusy(Exception):
    """El motor está ocupado: el request no consiguió su turno a tiempo.

    Es fail-fast DELIBERADO. Sin esto los requests se encolan detrás de una query
    atascada y el cliente ve un cuelgue indistinguible de un servicio caído.
    """


class _Turno:
    """Un cursor prestado + el estado de su devolución, en un solo objeto.

    Existe porque la devolución puede ocurrir desde DOS hilos que no se conocen: el
    trabajador que termina, y el que se cansó de esperarlo. Sin un sitio único donde
    apuntar «esto ya se devolvió», el segundo suelta un slot que el primero ya soltó y
    el semáforo empieza a contar de más — que es un fallo silencioso y creciente, el
    peor de los que se pueden meter en un contador de concurrencia.
    """

    __slots__ = ("cur", "estado")

    def __init__(self, cur: "duckdb.DuckDBPyConnection") -> None:
        self.cur = cur
        self.estado = "vivo"          # vivo → devuelto | abandonado → recuperado


class QueryTimeout(Exception):
    """La query excedió su tiempo y se interrumpió (o no respondió al interrupt)."""

    def __init__(self, message: str, *, wedged: bool) -> None:
        super().__init__(message)
        # `wedged` = la conexión NO respondió al interrupt → sigue ocupada y el
        # lock sigue tomado. El servicio queda degradado hasta que se reinicie.
        self.wedged = wedged


class DuckEngine:
    def __init__(
        self,
        con: "duckdb.DuckDBPyConnection",
        alias: str,
        *,
        query_timeout_s: float = 120.0,
        lock_timeout_s: float = 20.0,
        interrupt_grace_s: float = 5.0,
        max_concurrency: int = 8,
        storage_credential: str = "unknown",
        warehouse: str = "",
    ) -> None:
        self._con = con
        self._alias = alias
        # ⭐ P2 · QUÉ warehouse Lakekeeper hay detrás del alias. Se guarda para poder
        # RECHAZAR una petición dirigida a otro (409) en vez de servir éste sin
        # decirlo, y para publicarlo en /health: un enrutado por inquilino que no se
        # puede verificar desde fuera no es un enrutado, es una intención.
        self._warehouse = warehouse
        self._query_timeout_s = query_timeout_s
        self._lock_timeout_s = lock_timeout_s
        self._interrupt_grace_s = interrupt_grace_s
        self._storage_credential = storage_credential
        # ── P1 · el pool de cursores ────────────────────────────────────────────
        #
        # Hasta aquí había UN lock sobre UNA conexión: duck-server servía a todos los
        # workspaces con **una query concurrente**, y el segundo que pulsaba Ejecutar
        # se iba con 503. El techo no era «un solo nodo» — era mucho más bajo, y era
        # nuestro: DuckDB soporta lectores concurrentes; lo serializábamos nosotros.
        #
        # Un `.cursor()` es una conexión nueva a la MISMA instancia. Medido en 1.5.4
        # antes de escribir esto (`services/duck-server/scripts/probe_cursor_pool.py`):
        #   · comparte el ATTACH del catálogo y los SECRET de R2  ⇒ prestarlo es gratis
        #   · corre DE VERDAD en paralelo (0,9 ms mientras otra llevaba 10,8 s)
        #   · `interrupt()` es POR CURSOR: mata la suya, los vecinos siguen, y el
        #     cursor se REUTILIZA después                        ⇒ el atasco es local
        #
        # Esa última línea es la que cambia la naturaleza del fallo: antes, una query
        # que ignoraba el interrupt dejaba el servicio entero inservible (`wedged`).
        # Ahora cuesta UN slot de N, y si el hilo termina tarde el slot se recupera.
        self._max_concurrency = max(1, int(max_concurrency))
        self._slots = threading.BoundedSemaphore(self._max_concurrency)
        self._libres: "queue.LifoQueue[duckdb.DuckDBPyConnection]" = queue.LifoQueue()
        self._contab = threading.Lock()
        self._perdidos = 0            # slots retenidos por cursores que ignoraron el interrupt
        self._en_vuelo = 0
        # Cursor de parseo POR HILO: parsear no toca catálogo ni red (es en memoria),
        # pero compartía un lock con todas las peticiones. Con el pool eso volvía a
        # serializar lo que acabamos de paralelizar.
        self._parser_tls = threading.local()
        # M2 · Conexión DEDICADA a parsear. Es el mismo binario —misma librería, misma
        # versión— así que la garantía «el parser no puede divergir del ejecutor» se
        # mantiene entera; lo que se evita es que parsear compita por el lock de la
        # conexión que ejecuta. Parsear no toca catálogo ni red: es en memoria.
        self._parser_con = duckdb.connect()
        self._sombra_lock = threading.Lock()
        self._sombra: dict = {
            "total": 0, "escritura_colada": 0, "lectura_rechazada": 0,
            "no_parsea": 0, "muestras": [],
        }
        # M2c · la sombra de la RESOLUCIÓN. Va aparte de la del clasificador porque
        # decide otra cosa: aquélla, quién manda sobre read/write; ésta, si el AST
        # puede sustituir a la pre-cualificación por texto.
        self._sombra_res: dict = {
            "total": 0, "identicas": 0, "difieren": 0,
            "sin_resolver": 0, "sin_ast": 0, "muestras": [],
        }
    @property
    def alias(self) -> str:
        return self._alias

    @property
    def duckdb_version(self) -> str:
        return duckdb.__version__

    @property
    def warehouse(self) -> str:
        """El warehouse Lakekeeper que sirve este proceso (P2)."""
        return self._warehouse

    @property
    def storage_credential(self) -> str:
        """`read_only` | `shared_read_write` — qué llave de R2 lleva el motor.

        No es cosmético: es la diferencia entre «un motor comprometido es un incidente»
        y «es una catástrofe». Se reporta porque tener la variable puesta no prueba
        nada — en prod las dos apuntaban al mismo token."""
        return self._storage_credential

    @property
    def wedged(self) -> bool:
        """El motor ya NO puede servir a nadie.

        Antes era «una query ignoró su interrupt». Ahora eso cuesta un slot de N, así
        que la pregunta correcta es otra: **¿se han perdido TODOS?** Un servicio con 7
        de 8 slots vivos está degradado, no muerto, y decir lo contrario es el mismo
        fallo de observabilidad al revés."""
        with self._contab:
            return self._perdidos >= self._max_concurrency

    def concurrencia(self) -> dict:
        """Instantánea del pool, para /health. Barata: no toca la conexión."""
        with self._contab:
            return {
                "max": self._max_concurrency,
                "en_vuelo": self._en_vuelo,
                "slots_perdidos": self._perdidos,
                "cursores_libres": self._libres.qsize(),
            }

    # ── M2 · El parser del motor como autoridad (hoy en SOMBRA) ────────────────

    def anotar_sombra(self, heuristica: str, parser: str, sql: str) -> None:
        """Acumula el veredicto de la sombra para poder PREGUNTARLO.

        El gate de M2b —«¿cuántas veces discrepan, y de qué clase?»— son estos datos.
        Escribirlos sólo en el log de Railway los deja fuera de alcance: no se pueden
        consultar desde una sonda, ni siquiera para confirmar que la sombra corre. Un
        contador en memoria expuesto por `/shadow` los vuelve una medición.

        Volátil a propósito: se reinicia con el proceso. Es una cuenta de tendencia
        durante el canary, no un registro de auditoría.
        """
        with self._sombra_lock:
            self._sombra["total"] += 1
            # `no_parsea` va a su propio cubo AUNQUE la decisión sea la misma que
            # `write`. Medido en vivo: la sonda de `RLIKE` aparecía como *escritura
            # colada* —la clase que señala un bypass— cuando en realidad era SQL que
            # DuckDB no reconoce y habría rechazado igual. Mezclarlas habría bloqueado
            # el gate de M2b para siempre con una sola query inválida.
            if parser == "no_parsea":
                if heuristica != "write":
                    self._sombra["no_parsea"] += 1
                return
            if heuristica == parser:
                return
            # Las dos clases restantes NO son igual de graves:
            #   escritura-colada  → la heurística dejaba pasar una escritura (RIESGO)
            #   lectura-rechazada → la heurística rechazaba una lectura (CAPACIDAD)
            clase = "escritura_colada" if parser == "write" else "lectura_rechazada"
            self._sombra[clase] += 1
            muestras = self._sombra["muestras"]
            recorte = sql.strip()[:180]
            if recorte not in [m["sql"] for m in muestras]:
                muestras.append({"clase": clase, "sql": recorte})
                del muestras[:-25]  # acotado: es una muestra, no un histórico

    def sombra(self) -> dict:
        with self._sombra_lock:
            d = dict(self._sombra)
            d["muestras"] = list(d["muestras"])
            # `no_parsea` NO cuenta como discrepancia: el motor la rechaza igual.
            discrepan = d["escritura_colada"] + d["lectura_rechazada"]
            d["discrepancias"] = discrepan
            d["tasa"] = round(discrepan / d["total"], 5) if d["total"] else 0.0
            return d

    def anotar_resolucion(
        self, *, iguales: bool, sin_resolver: "list[str]", sin_ast: bool,
        node_sql: str, ast_sql: "str | None",
    ) -> None:
        """M2c · Acumula el diff de resolución para poder PREGUNTARLO.

        Se separan cuatro casos porque llevan a decisiones distintas:
          · `identicas`    — el AST reproduce lo que Node pre-cualificó. Es el caso
                             bueno, y su masa es lo que autoriza el flip.
          · `difieren`     — hay que MIRARLAS una a una: puede ser que el AST resuelva
                             algo que el escáner no veía (mejora) o al revés (bloqueo).
          · `sin_resolver` — tablas fuera de la rebanada. En `enforce` serían un 403,
                             así que cualquier cifra > 0 hay que explicarla ANTES.
          · `sin_ast`      — el motor no da AST de esa sentencia. Es el LÍMITE DE
                             COBERTURA del flip: esas queries seguirían por el camino
                             viejo, y hay que saber cuántas son.
        """
        with self._sombra_lock:
            r = self._sombra_res
            r["total"] += 1
            if sin_ast:
                r["sin_ast"] += 1
                return
            if sin_resolver:
                r["sin_resolver"] += 1
            if iguales:
                r["identicas"] += 1
                return
            r["difieren"] += 1
            recorte = {"node": node_sql[:150], "ast": (ast_sql or "")[:150],
                       "sin_resolver": sin_resolver}
            if recorte["node"] not in [m["node"] for m in r["muestras"]]:
                r["muestras"].append(recorte)
                del r["muestras"][:-15]

    def sombra_resolucion(self) -> dict:
        with self._sombra_lock:
            d = dict(self._sombra_res)
            d["muestras"] = list(d["muestras"])
            comparables = d["total"] - d["sin_ast"]
            # La cifra que gobierna el flip: de lo que el AST SÍ puede resolver,
            # ¿qué fracción reproduce exactamente lo que hace Node hoy?
            d["cobertura_ast"] = round(comparables / d["total"], 5) if d["total"] else 0.0
            d["acuerdo"] = round(d["identicas"] / comparables, 5) if comparables else 0.0
            return d

    def _parser(self) -> "duckdb.DuckDBPyConnection":
        """El cursor de parseo DE ESTE HILO.

        Antes esto era un lock sobre una conexión, y con el pool de P1 habría vuelto a
        serializar lo que el pool acaba de paralelizar: cada petición parsea antes de
        ejecutar, así que el lock del parser se habría convertido en el nuevo cuello de
        botella — el mismo fallo, mudado de sitio.

        Un cursor por hilo lo elimina sin sincronización ninguna: el pool de hilos de
        FastAPI los reutiliza, así que su número está acotado por el pool, no por el
        tráfico. Parsear no toca catálogo ni red; son sesiones vacías sobre una
        instancia en memoria.
        """
        cur = getattr(self._parser_tls, "cur", None)
        if cur is None:
            cur = self._parser_con.cursor()
            self._parser_tls.cur = cur
        return cur

    def clasificar(self, sql: str) -> str:
        """`'read'` | `'write'` según el parser del propio motor. Ver `app/sqlast.py`.

        Va por la conexión dedicada a parsear: no toma un slot del ejecutor, así que
        una query en curso no retrasa la clasificación de la siguiente.
        """
        from . import sqlast

        return sqlast.clasificar(self._parser(), sql)

    def diagnosticar(self, sql: str) -> str:
        """`'read'` | `'write'` | `'no_parsea'` — para MEDIR, no para decidir."""
        from . import sqlast

        return sqlast.diagnosticar(self._parser(), sql)

    def resolver(
        self, sql: str, rebanada: "dict[str, str]"
    ) -> "tuple[str | None, list[str], str | None]":
        """M2c · Resuelve los nombres del SQL a identidad FÍSICA, por el AST.

        `rebanada`: `{nombre lógico: "catalogo.esquema.tabla"}`, ya autorizada por la
        puerta. Devuelve `(sql resuelto | None, tablas sin resolver, testigo)`.

        `None` significa «el motor no puede darme un AST de esto» (p. ej. no es un
        SELECT serializable), no «está mal»: el caller decide. Una tabla que no esté en
        la rebanada **no se reescribe y sale en la lista** — deny-by-default, y la
        diferencia con un escáner de texto es que aquí es imposible no verla.

        ⚠️ **P1 · el testigo se DEVUELVE, ya no se guarda en el objeto.** Antes vivía en
        `self._ultimo_testigo` y el router lo leía después de llamar aquí. Con una sola
        query a la vez eso no podía fallar; con el pool, la resolución de otra petición
        se cuela entre medias y el router compara contra el testigo AJENO. No rompe
        nada visible —la sombra no decide, mide— y ése es justo el problema: habría
        corrompido en silencio la cifra que gobierna el flip. El comentario de
        `inspeccionar_catalogo` ya avisaba de esta clase de fallo; aquí seguía vivo.
        """
        from . import sqlast

        mapa = {
            k.lower(): tuple(sqlast._split3(v))  # type: ignore[attr-defined]
            for k, v in (rebanada or {}).items()
        }
        con = self._parser()
        prefijo, cuerpo = sqlast.pelar_explain(sql)
        ast = sqlast.serializar(con, cuerpo)
        if ast is None:
            return None, [], None
        # El TESTIGO: el mismo SQL de entrada pasado por la impresora del motor,
        # SIN reescribir. Comparar contra esto —y no contra el texto original—
        # hace que lo cosmético desaparezca por construcción: `count(*)` y
        # `count_star()`, o un identificador citado y otro sin citar, imprimen
        # igual. Normalizar a mano habría sido perseguir canonicalizaciones una a
        # una, y cada una olvidada es un falso positivo.
        testigo = sqlast.deparse(con, sqlast.serializar(con, cuerpo))
        sin_resolver = sqlast.reescribir_refs(ast, mapa)
        resuelto = sqlast.deparse(con, ast)
        return (
            (f"{prefijo} {resuelto}" if prefijo else resuelto),
            sin_resolver,
            (f"{prefijo} {testigo}" if prefijo else testigo),
        )

    def inspeccionar_catalogo(self, sql: str) -> "list[str]":
        """M3 · F1 · Los constructos de CATÁLOGO DEL MOTOR que hay en el SQL.

        `[]` si no hay ninguno (o si el motor no puede darnos un AST — entonces no es
        una lectura y no llegará a ejecutarse por este camino).

        **Parsea aparte a propósito**, en vez de devolverlo desde `resolver()`: el
        resultado de una comprobación de SEGURIDAD no puede viajar en estado del
        objeto, porque dos peticiones concurrentes se lo pisarían. Un
        `json_serialize_sql` más sobre la conexión de parseo es barato; una carrera en
        un control de acceso, no. *(P1 aplicó el mismo criterio al testigo de
        `resolver()`, que era el último sitio donde esa carrera seguía viva.)*
        """
        from . import sqlast

        con = self._parser()
        _, cuerpo = sqlast.pelar_explain(sql)
        ast = sqlast.serializar(con, cuerpo)
        if ast is None:
            return []
        return sqlast.refs_de_catalogo(ast)

    def reimprimir(self, sql: str) -> "str | None":
        """El mismo SQL pasado por la impresora del motor, sin tocar nada.

        Comparar dos SQL que han salido de la MISMA impresora hace que las diferencias
        de formato desaparezcan por construcción, en vez de perseguirlas a mano."""
        from . import sqlast

        con = self._parser()
        prefijo, cuerpo = sqlast.pelar_explain(sql)
        ast = sqlast.serializar(con, cuerpo)
        if ast is None:
            return None
        fuera = sqlast.deparse(con, ast)
        return f"{prefijo} {fuera}" if prefijo else fuera

    # ── El arriendo de un cursor: turno acotado + query acotada ────────────────
    #
    # Todo lo que ejecuta SQL pasa por aquí. Dos relojes distintos, porque son dos
    # fallos distintos:
    #   · esperar el TURNO  — la culpa es de otras queries; fail-fast → 503
    #   · esperar la QUERY  — la culpa es de ésta;          interrupt → 504
    #
    # El trabajo corre en un hilo aparte para poder abandonarlo, y la devolución del
    # cursor la hace ESE hilo, no el que espera: si la query sobrevive al interrupt,
    # el cursor sigue ocupado de verdad y devolverlo al pool sería entregarle a otra
    # petición una conexión que aún está dentro de una query.

    def _tomar_turno(self) -> "_Turno":
        if self.wedged:
            raise EngineBusy(
                f"engine_wedged: los {self._max_concurrency} cursores están retenidos por "
                "queries que ignoraron su interrupt — el proceso necesita reiniciarse"
            )
        if not self._slots.acquire(timeout=self._lock_timeout_s):
            raise EngineBusy(
                f"engine_busy: no se obtuvo turno en {self._lock_timeout_s:g}s "
                f"({self._max_concurrency} queries ya en curso)"
            )
        try:
            try:
                cur = self._libres.get_nowait()
            except queue.Empty:
                # Un cursor nuevo hereda el ATTACH, los SECRET y el contrato de
                # dialecto (`SET GLOBAL`, verificado en el arranque). Crearlo es barato
                # y perezoso: el pool crece hasta el techo sólo si hace falta.
                cur = self._con.cursor()
            with self._contab:
                self._en_vuelo += 1
            return _Turno(cur)
        except BaseException:
            self._slots.release()
            raise

    def _devolver(self, turno: "_Turno", *, reutilizable: bool) -> None:
        """Cierra el arriendo UNA sola vez, lo llame quien lo llame.

        Tres caminos llegan aquí y hay que distinguirlos, porque dos de ellos son el
        mismo cursor visto desde hilos distintos:
          · `vivo` → el trabajador terminó a tiempo: cursor al pool, slot libre.
          · `abandonado` → nos cansamos de esperar; el hilo sigue dentro. El slot NO se
            libera: sería prestar un cursor ocupado.
          · `abandonado` y el trabajador termina TARDE → se recupera el slot y se cierra
            el cursor. Un atasco temporal deja de ser permanente, que es la diferencia
            entre degradarse y morir.
        """
        with self._contab:
            estado = turno.estado
            if estado == "devuelto" or estado == "recuperado":
                return
            if estado == "abandonado":
                turno.estado = "recuperado"
                self._perdidos -= 1
                self._en_vuelo -= 1
                recuperar = True
            else:
                turno.estado = "devuelto"
                self._en_vuelo -= 1
                recuperar = False
        if recuperar:
            logger.info("un cursor abandonado terminó tarde — slot recuperado")
        try:
            if reutilizable and not recuperar:
                self._libres.put(turno.cur)
            else:
                turno.cur.close()
        except Exception as err:  # noqa: BLE001 — cerrar nunca debe tumbar al caller
            logger.warning("cierre de cursor falló: %s", err)
        self._slots.release()

    def _abandonar(self, turno: "_Turno") -> None:
        with self._contab:
            if turno.estado != "vivo":
                return
            turno.estado = "abandonado"
            self._perdidos += 1
            perdidos = self._perdidos
        logger.error(
            "la query NO respondió al interrupt en %.1fs — cursor retenido "
            "(%d/%d slots perdidos)",
            self._interrupt_grace_s, perdidos, self._max_concurrency,
        )

    def _run_leased(self, fn, *, timeout: "float | None" = None):
        turno = self._tomar_turno()
        box: dict = {}

        def _work() -> None:
            try:
                box["value"] = fn(turno.cur)
            except BaseException as err:  # noqa: BLE001 — se re-lanza en el caller
                box["error"] = err
            finally:
                # Un cursor que llegó hasta aquí está sano, incluso si su query falló:
                # un error de SQL no ensucia la sesión.
                self._devolver(turno, reutilizable=True)

        limit = self._query_timeout_s if timeout is None else timeout
        worker = threading.Thread(target=_work, name="duck-query", daemon=True)
        worker.start()
        worker.join(limit)

        if worker.is_alive():
            logger.warning("query excedió %.1fs — interrumpiendo su cursor", limit)
            try:
                turno.cur.interrupt()   # POR CURSOR: los vecinos ni se enteran
            except Exception as err:  # noqa: BLE001
                logger.warning("interrupt falló: %s", err)
            worker.join(self._interrupt_grace_s)
            if worker.is_alive():
                self._abandonar(turno)
                raise QueryTimeout(
                    f"query_timeout: excedió {limit:g}s y no respondió al interrupt",
                    wedged=True,
                )
            raise QueryTimeout(f"query_timeout: excedió {limit:g}s", wedged=False)

        if "error" in box:
            raise box["error"]
        return box["value"]

    def query_arrow(self, sql: str):
        """Ejecuta SQL y devuelve un pyarrow.Table (duckdb→arrow, sin pytz)."""
        return self._run_leased(lambda cur: cur.execute(sql).fetch_arrow_table())

    def query_typed(self, sql: str, cap: int) -> "tuple[list[dict], list[dict], int, bool]":
        """Ejecuta SQL → (columns[{name,type,nullable}], rows, total, truncated).
        Tipos lógicos desde el schema Arrow; int64/decimal/binary se serializan
        como string (precisión). El overlay de los 12 tipos complejos lo hace Node.
        """
        tbl = self._run_leased(lambda cur: cur.execute(sql).fetch_arrow_table())
        total = tbl.num_rows
        truncated = total > cap
        if truncated:
            tbl = tbl.slice(0, cap)
        columns: list[dict] = []
        str_cols: list[str] = []
        for field in tbl.schema:
            logical, as_str = pa_type_to_logical(field.type)
            columns.append({"name": field.name, "type": logical, "nullable": field.nullable})
            if as_str:
                str_cols.append(field.name)
        rows = tbl.to_pylist()
        if str_cols:
            for r in rows:
                for name in str_cols:
                    v = r.get(name)
                    if v is not None:
                        r[name] = str(v)
        _sanea_no_finitos(rows)
        return columns, rows, total, truncated

    def list_schemas(self) -> list[str]:
        rows = self._run_leased(
            lambda cur: cur.execute(
                "SELECT DISTINCT schema_name FROM duckdb_tables() "
                "WHERE database_name = ? ORDER BY 1",
                [self._alias],
            ).fetchall()
        )
        return [r[0] for r in rows]

    def list_tables(self) -> list[dict]:
        rows = self._run_leased(
            lambda cur: cur.execute(
                "SELECT schema_name, table_name FROM duckdb_tables() "
                "WHERE database_name = ? ORDER BY 1, 2",
                [self._alias],
            ).fetchall()
        )
        return [
            {"schema": s, "table": t, "fqn": f"{self._alias}.{s}.{t}"}
            for s, t in rows
        ]

    def probe(self) -> int:
        """Cuenta tablas del catálogo — sonda barata para /health?deep=1."""
        (n,) = self._run_leased(
            lambda cur: cur.execute(
                "SELECT count(*) FROM duckdb_tables() WHERE database_name = ?",
                [self._alias],
            ).fetchone()
        )
        return int(n)

    def columns_for(self, fqns: "list[str]") -> "list[dict]":
        """F2 · information_schema.columns REAL para las tablas dadas por FQN
        (data_type + character_maximum_length + numeric_precision/scale + ...).
        Carga cada tabla (LIMIT 0) porque el catálogo Iceberg REST es LAZY: no
        aparece en information_schema hasta que se la toca. Devuelve filas con el
        `table_name` FÍSICO (ds_<id>); Node re-etiqueta al nombre lógico."""
        fields = [
            "table_catalog", "table_schema", "table_name", "column_name",
            "ordinal_position", "data_type", "character_maximum_length",
            "numeric_precision", "numeric_scale", "is_nullable", "column_default",
        ]
        if not fqns:
            return []
        # H4 · se valida ANTES de pedir turno y ANTES de ejecutar nada: un FQN malo
        # del lote no debe dejar medio lote cargado.
        qualified = [safe_table_fqn(self._alias, f) for f in fqns]

        def _load_and_read(cur):
            names: list[str] = []
            for safe_fqn, table in qualified:
                cur.execute(f"SELECT * FROM {safe_fqn} LIMIT 0")  # carga (lazy)
                names.append(table)
            placeholders = ",".join(["?"] * len(names))
            return cur.execute(
                f"SELECT {', '.join(fields)} FROM information_schema.columns "
                f"WHERE table_name IN ({placeholders}) "
                f"ORDER BY table_name, ordinal_position",
                names,
            ).fetchall()

        rows = self._run_leased(_load_and_read)
        return [dict(zip(fields, r)) for r in rows]

    # ── Escritura gobernada (F4.1) — INERTE salvo allow_writes=true por-request ──

    def ensure_namespace(self, namespace: str) -> None:
        """Crea el namespace destino (parent-first) si no existe. INERTE hasta que
        el write-path lo pida (CTAS)."""
        self._run_leased(lambda cur: self._ensure_namespace_en(cur, namespace))

    def _ensure_namespace_en(self, cur, namespace: str) -> None:
        # Parent-first (espeja ml-runner writer._ensure_namespace): crea cada
        # prefijo del namespace multi-nivel. DuckDB mapea el identificador citado
        # con puntos ("main.test") al namespace Iceberg multi-nivel (['main','test'])
        # — verificado en el read-path (F1.1); IF NOT EXISTS lo hace idempotente.
        # H4 · el mismo agujero que `/columns`: `ensure_namespace` llega crudo del
        # body y se interpolaba dentro de las comillas. Se valida entero primero, y
        # cada prefijo se re-cita.
        safe_namespace(namespace)
        parts = [p for p in namespace.split(".") if p]
        if not parts:
            return
        for i in range(1, len(parts) + 1):
            prefix = safe_namespace(".".join(parts[:i]))
            cur.execute(f"CREATE SCHEMA IF NOT EXISTS {self._alias}.{prefix}")

    def execute_write(
        self,
        sql: str,
        ensure_namespace: "str | None" = None,
        max_retries: int = 0,
        retry_base_ms: int = 100,
    ) -> dict:
        """Ejecuta un WRITE (DML/DDL) gobernado y devuelve {rows_affected}.

        · `ensure_namespace`: asegura el namespace destino (parent-first) ANTES del
          write — necesario para CTAS (el catálogo REST no lo autocrea; duck.py no
          tenía equivalente a ml-runner `_ensure_namespace`).
        · Reintenta SOLO conflictos OCC de Iceberg (optimistic concurrency: el 2º
          commit sobre la misma tabla) con backoff exponencial + jitter, hasta
          `max_retries`.

        AVISO DE CORRECTITUD: un retry a ciegas de un DML NO idempotente ante un 409
        FALSO-NEGATIVO (el commit aterrizó server-side pero se perdió la respuesta)
        DUPLICARÍA el efecto. El caller gobernado debe emparejar el retry con
        idempotencia (commit-uuid en el snapshot summary + read-back-on-ambiguous,
        F4.5). Por eso `max_retries=0` por defecto (inerte)."""

        def _write(cur) -> dict:
            if ensure_namespace:
                self._ensure_namespace_en(cur, ensure_namespace)
            attempt = 0
            while True:
                try:
                    res = cur.execute(sql)
                    return {"rows_affected": _extract_affected(res)}
                except Exception as exc:  # noqa: BLE001
                    if _is_conflict(exc) and attempt < max_retries:
                        delay = (retry_base_ms / 1000.0) * (2 ** attempt) + random.uniform(
                            0, retry_base_ms / 1000.0
                        )
                        logger.info(
                            "write OCC conflict, retry %d/%d in %.3fs", attempt + 1, max_retries, delay
                        )
                        time.sleep(delay)
                        attempt += 1
                        continue
                    raise

        # El reloj cubre TODO el intento, reintentos OCC incluidos: lo que se acota
        # es el tiempo que este request retiene su cursor, no una sentencia suelta.
        #
        # ⚠️ P1 · con el pool, dos escrituras a la MISMA tabla Iceberg ya pueden
        # solaparse de verdad. No es un riesgo nuevo —el catálogo resuelve el segundo
        # commit con un conflicto OCC, que es exactamente lo que `_is_conflict` mira—
        # pero antes era imposible provocarlo desde este servicio y ahora no lo es.
        # El retry sigue en 0 por defecto, y por el mismo motivo de siempre: reintentar
        # a ciegas un DML no idempotente ante un 409 falso-negativo duplica el efecto.
        return self._run_leased(_write)

    def close(self) -> None:
        # En apagado NO se espera indefinidamente: si algún cursor quedó atascado,
        # bloquear aquí cuelga el shutdown del contenedor. Se cierra lo que está libre
        # y luego el padre; los cursores en vuelo mueren con el proceso, que es justo
        # lo que va a pasar a continuación.
        while True:
            try:
                self._libres.get_nowait().close()
            except queue.Empty:
                break
            except Exception as err:  # noqa: BLE001
                logger.warning("cierre de cursor libre falló: %s", err)
        try:
            self._parser_con.close()
        except Exception as err:  # noqa: BLE001
            logger.warning("cierre de la conexión de parseo falló: %s", err)
        self._con.close()
