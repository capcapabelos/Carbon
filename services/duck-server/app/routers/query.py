"""Superficie de query del motor: /query (tipado), /tables, /config.

F1 read-first: /query bloquea DML por defecto (guard read-only) — abrir con
allow_writes=true será el camino gobernado en F4. La gobernanza real (RLS,
purpose, lineage) vive aguas arriba en la facade/Junction; este servicio es
el ejecutor. El caller se identifica por JWT de workspace (ver app/auth.py).
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field

from ..arrow import table_to_ipc
from ..auth import Principal, require_principal
from ..duck import parse_duck_error

logger = logging.getLogger(__name__)
router = APIRouter()

# Verbos cuyo primer token consideramos lectura pura.
_READ_VERBS = {
    "SELECT", "WITH", "SHOW", "DESCRIBE", "DESC", "EXPLAIN",
    "PRAGMA", "TABLE", "VALUES", "SUMMARIZE", "FROM",
}


def _first_keyword(sql: str) -> str:
    s = re.sub(r"--[^\n]*", " ", sql)              # comentarios de línea
    s = re.sub(r"/\*.*?\*/", " ", s, flags=re.S)   # comentarios de bloque
    m = re.match(r"[A-Za-z_]+", s.strip())
    return m.group(0).upper() if m else ""


def _is_read_only(sql: str) -> bool:
    return _first_keyword(sql) in _READ_VERBS


def _engine(request: Request):
    engine = getattr(request.app.state, "engine", None)
    if engine is None:
        raise HTTPException(
            status_code=503,
            detail="duck_engine_unavailable: catálogo no adjunto (ver /health)",
        )
    return engine


class QueryRequest(BaseModel):
    sql: str = Field(..., min_length=1)
    format: Literal["json", "arrow"] = "json"
    max_rows: int | None = Field(default=None, ge=1)
    allow_writes: bool = False


@router.post("/query")
async def post_query(
    body: QueryRequest,
    request: Request,
    principal: Principal = Depends(require_principal),
) -> Response:
    engine = _engine(request)
    settings = request.app.state.settings

    sql = body.sql.strip().rstrip(";").strip()
    if ";" in sql:
        raise HTTPException(status_code=400, detail="multiple_statements_not_allowed")
    if not body.allow_writes and not _is_read_only(sql):
        raise HTTPException(
            status_code=400,
            detail=(
                f"write_blocked: el verbo '{_first_keyword(sql)}' no es de lectura; "
                "usa allow_writes=true para DML (camino gobernado, F4)"
            ),
        )

    cap = min(body.max_rows or settings.max_query_rows, settings.max_query_rows)

    # Formato arrow (canónico para Junction/consumidores Arrow): tabla cruda.
    if body.format == "arrow":
        try:
            table = await asyncio.to_thread(engine.query_arrow, sql)
        except Exception as err:  # noqa: BLE001
            logger.info("query failed (arrow): %s", err)
            raise HTTPException(status_code=400, detail=parse_duck_error(err)) from err
        truncated = table.num_rows > cap
        if truncated:
            table = table.slice(0, cap)
        return Response(
            content=table_to_ipc(table),
            media_type="application/vnd.apache.arrow.stream",
            headers={"X-Row-Count": str(table.num_rows), "X-Truncated": str(truncated).lower()},
        )

    # Formato json TIPADO (el que consume la route Node → envelope).
    try:
        columns, rows, total, truncated = await asyncio.to_thread(engine.query_typed, sql, cap)
    except Exception as err:  # noqa: BLE001
        logger.info("query failed (json): %s", err)
        raise HTTPException(status_code=400, detail=parse_duck_error(err)) from err

    payload = {
        "columns": columns,           # [{name, type(BASE_TYPE lógico), nullable}]
        "rows": rows,                 # int64/decimal/binary como string (precisión)
        "row_count": len(rows),
        "total_rows": total,
        "truncated": truncated,
        "workspace_id": principal.workspace_id,
    }
    return Response(
        content=json.dumps(payload, default=str),
        media_type="application/json",
        headers={"X-Row-Count": str(len(rows)), "X-Truncated": str(truncated).lower()},
    )


@router.get("/tables")
async def get_tables(request: Request, principal: Principal = Depends(require_principal)) -> dict:
    engine = _engine(request)
    tables = await asyncio.to_thread(engine.list_tables)
    return {"catalog": engine.alias, "count": len(tables), "tables": tables}


@router.get("/config")
async def get_config(request: Request, principal: Principal = Depends(require_principal)) -> dict:
    """MODE auto-descriptivo (no-secreto) — espeja ml-runner /lakehouse/config."""
    engine = _engine(request)
    settings = request.app.state.settings
    schemas = await asyncio.to_thread(engine.list_schemas)
    return {
        "engine": "duckdb",
        "duckdb_version": engine.duckdb_version,
        "catalog_alias": engine.alias,
        "warehouse": settings.lakehouse_rest_warehouse,
        "rest_host": re.sub(r"^https?://", "", settings.lakehouse_rest_uri),
        "schemas": schemas,
        "auth_mode": "jwt" if settings.duck_jwt_secret else ("token" if settings.duck_server_token else "open"),
        "credential_vending": "off",
        "access_delegation_mode": "none",
        "note": "vending Lakekeeper→DuckDB roto (#792) → creds R2 estáticas interim (§7.2)",
    }
