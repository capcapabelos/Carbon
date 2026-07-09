"""Superficie de query del motor: /query (Arrow), /tables, /config.

F1 read-first: /query bloquea DML por defecto (guard read-only) — abrir con
allow_writes=true será el camino gobernado en F4. La gobernanza real (RLS,
purpose, lineage) vive aguas arriba en la facade/Junction; este servicio es
el ejecutor.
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
from ..auth import require_token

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
    format: Literal["arrow", "json"] = "arrow"
    max_rows: int | None = Field(default=None, ge=1)
    allow_writes: bool = False


@router.post("/query", dependencies=[Depends(require_token)])
async def post_query(body: QueryRequest, request: Request) -> Response:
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
    try:
        table = await asyncio.to_thread(engine.query_arrow, sql)
    except Exception as err:  # noqa: BLE001 — 400 limpio al caller
        logger.exception("query failed")
        raise HTTPException(status_code=400, detail=f"query_failed: {err}") from err

    truncated = table.num_rows > cap
    if truncated:
        table = table.slice(0, cap)
    headers = {"X-Row-Count": str(table.num_rows), "X-Truncated": str(truncated).lower()}

    if body.format == "arrow":
        return Response(
            content=table_to_ipc(table),
            media_type="application/vnd.apache.arrow.stream",
            headers=headers,
        )
    payload = {
        "columns": table.column_names,
        "rows": table.to_pylist(),
        "row_count": table.num_rows,
        "truncated": truncated,
    }
    return Response(
        content=json.dumps(payload, default=str),
        media_type="application/json",
        headers=headers,
    )


@router.get("/tables", dependencies=[Depends(require_token)])
async def get_tables(request: Request) -> dict:
    engine = _engine(request)
    tables = await asyncio.to_thread(engine.list_tables)
    return {"catalog": engine.alias, "count": len(tables), "tables": tables}


@router.get("/config", dependencies=[Depends(require_token)])
async def get_config(request: Request) -> dict:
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
        "credential_vending": "off",
        "access_delegation_mode": "none",
        "note": "vending Lakekeeper→DuckDB roto (#792) → creds R2 estáticas interim (§7.2)",
    }
