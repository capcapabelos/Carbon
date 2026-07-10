"""El motor: una conexión DuckDB con el catálogo Lakekeeper adjunto.

Reutiliza el setup validado en F0 (scripts/duckdb/f0-smoke.sql):
INSTALL/LOAD iceberg+httpfs+icu · SECRET OAuth2 (keycloak) · SECRET s3 (R2
estáticas) · ATTACH con ACCESS_DELEGATION_MODE 'none' (vending roto, §7.2).

Concurrencia F1: una sola conexión serializada por un threading.Lock; las
queries corren en el threadpool (asyncio.to_thread) desde los handlers async.
Cuando la concurrencia importe, migrar a cursor-por-query (con.cursor()).
"""

from __future__ import annotations

import logging
import re
import threading

import duckdb
import pyarrow as pa

from .config import Settings

logger = logging.getLogger(__name__)

_EXTENSIONS = ("iceberg", "httpfs", "icu")
_IDENT_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")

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
    """Excepción DuckDB → error estructurado para el marker Monaco del editor."""
    msg = str(exc)
    line = None
    m = _LINE_RE.search(msg)
    if m:
        try:
            line = int(m.group(1))
        except ValueError:
            line = None
    return {
        "error_type": type(exc).__name__,
        "message": msg.splitlines()[0][:500] if msg else "query_failed",
        "line": line,
        "detail": msg[:2000],
    }


def _lit(value: str) -> str:
    """Literal SQL seguro (escapa comillas simples)."""
    return "'" + value.replace("'", "''") + "'"


def _s3_host(endpoint: str) -> str:
    """DuckDB S3 SECRET quiere el host sin esquema."""
    return re.sub(r"^https?://", "", endpoint).rstrip("/")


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

    client_id, _, client_secret = settings.lakehouse_catalog_credential.partition(":")
    con.execute(
        "CREATE OR REPLACE SECRET lake_oauth ("
        "TYPE ICEBERG,"
        f"CLIENT_ID {_lit(client_id)},"
        f"CLIENT_SECRET {_lit(client_secret)},"
        f"OAUTH2_SERVER_URI {_lit(settings.lakehouse_catalog_oauth2_server_uri)},"
        f"OAUTH2_SCOPE {_lit(settings.lakehouse_catalog_scope)})"
    )
    con.execute(
        "CREATE OR REPLACE SECRET r2 ("
        "TYPE S3,"
        f"KEY_ID {_lit(settings.lakehouse_s3_access_key_id)},"
        f"SECRET {_lit(settings.lakehouse_s3_secret_access_key)},"
        f"ENDPOINT {_lit(_s3_host(settings.lakehouse_s3_endpoint))},"
        f"REGION {_lit(settings.lakehouse_s3_region)},"
        "URL_STYLE 'path',"
        "USE_SSL true)"
    )
    con.execute(
        f"ATTACH {_lit(settings.lakehouse_rest_warehouse)} AS {alias} ("
        "TYPE ICEBERG,"
        "SECRET lake_oauth,"
        f"ENDPOINT {_lit(settings.lakehouse_rest_uri)},"
        "ACCESS_DELEGATION_MODE 'none')"
    )
    logger.info("catalog attached: %s -> %s", alias, settings.lakehouse_rest_uri)
    return DuckEngine(con, alias)


class DuckEngine:
    def __init__(self, con: "duckdb.DuckDBPyConnection", alias: str) -> None:
        self._con = con
        self._alias = alias
        self._lock = threading.Lock()

    @property
    def alias(self) -> str:
        return self._alias

    @property
    def duckdb_version(self) -> str:
        return duckdb.__version__

    def query_arrow(self, sql: str):
        """Ejecuta SQL y devuelve un pyarrow.Table (duckdb→arrow, sin pytz)."""
        with self._lock:
            return self._con.execute(sql).fetch_arrow_table()

    def query_typed(self, sql: str, cap: int) -> "tuple[list[dict], list[dict], int, bool]":
        """Ejecuta SQL → (columns[{name,type,nullable}], rows, total, truncated).
        Tipos lógicos desde el schema Arrow; int64/decimal/binary se serializan
        como string (precisión). El overlay de los 12 tipos complejos lo hace Node.
        """
        with self._lock:
            tbl = self._con.execute(sql).fetch_arrow_table()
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
        return columns, rows, total, truncated

    def list_schemas(self) -> list[str]:
        with self._lock:
            rows = self._con.execute(
                "SELECT DISTINCT schema_name FROM duckdb_tables() "
                "WHERE database_name = ? ORDER BY 1",
                [self._alias],
            ).fetchall()
        return [r[0] for r in rows]

    def list_tables(self) -> list[dict]:
        with self._lock:
            rows = self._con.execute(
                "SELECT schema_name, table_name FROM duckdb_tables() "
                "WHERE database_name = ? ORDER BY 1, 2",
                [self._alias],
            ).fetchall()
        return [
            {"schema": s, "table": t, "fqn": f"{self._alias}.{s}.{t}"}
            for s, t in rows
        ]

    def probe(self) -> int:
        """Cuenta tablas del catálogo — sonda barata para /health?deep=1."""
        with self._lock:
            (n,) = self._con.execute(
                "SELECT count(*) FROM duckdb_tables() WHERE database_name = ?",
                [self._alias],
            ).fetchone()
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
        with self._lock:
            names: list[str] = []
            for fqn in fqns:
                self._con.execute(f"SELECT * FROM {fqn} LIMIT 0")  # carga (lazy)
                quoted = re.findall(r'"([^"]*)"', fqn)
                names.append(quoted[-1] if quoted else fqn.split(".")[-1])
            placeholders = ",".join(["?"] * len(names))
            rows = self._con.execute(
                f"SELECT {', '.join(fields)} FROM information_schema.columns "
                f"WHERE table_name IN ({placeholders}) "
                f"ORDER BY table_name, ordinal_position",
                names,
            ).fetchall()
        return [dict(zip(fields, r)) for r in rows]

    def close(self) -> None:
        with self._lock:
            self._con.close()
