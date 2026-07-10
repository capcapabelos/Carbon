"""F2 · Plano de metadata REAL del catálogo (information_schema / SHOW / DESCRIBE).

Sirve la metadata del catálogo DuckDB/Lakekeeper en vez del `information_schema`
sintetizado a mano (8 columnas fijas) del shim — arregla de raíz el bug
`character_maximum_length` (`SELECT character_maximum_length FROM
information_schema.columns` daba "column does not exist").

Node PRE-CUALIFICA los FQN (Node = SSOT de nombres) y re-etiqueta el
`table_name` físico (ds_<id>) al nombre lógico del dataset en su lado.
"""

from __future__ import annotations

import asyncio
import logging

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from ..auth import Principal, require_principal
from ..duck import parse_duck_error

logger = logging.getLogger(__name__)
router = APIRouter()


def _engine(request: Request):
    engine = getattr(request.app.state, "engine", None)
    if engine is None:
        raise HTTPException(status_code=503, detail="duck_engine_unavailable")
    return engine


class ColumnsRequest(BaseModel):
    # FQNs YA cualificados por Node (lake."<ns>"."ds_<id>").
    tables: list[str] = Field(..., min_length=1)


@router.post("/columns")
async def post_columns(
    body: ColumnsRequest,
    request: Request,
    principal: Principal = Depends(require_principal),
) -> dict:
    """information_schema.columns REAL para las tablas dadas → filas con
    `table_name` físico + data_type/character_maximum_length/numeric_precision/
    numeric_scale/is_nullable/ordinal_position/column_default."""
    engine = _engine(request)
    try:
        columns = await asyncio.to_thread(engine.columns_for, body.tables)
    except Exception as err:  # noqa: BLE001
        logger.info("columns failed: %s", err)
        raise HTTPException(status_code=400, detail=parse_duck_error(err)) from err
    return {"columns": columns}
