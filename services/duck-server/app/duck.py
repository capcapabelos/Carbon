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

from .config import Settings

logger = logging.getLogger(__name__)

_EXTENSIONS = ("iceberg", "httpfs", "icu")
_IDENT_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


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

    def close(self) -> None:
        with self._lock:
            self._con.close()
