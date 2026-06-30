"""POST /lakehouse/sync — publish a dataset as an Iceberg snapshot (Stage 0a).

The Node iceberg-sync-worker resolves BASE_TYPE → Iceberg type (the single
source of truth in lib/types/iceberg-types.ts) and POSTs the resolved schema
here. We read the rows and write a full-overwrite Iceberg snapshot. This
service holds no BASE_TYPES knowledge — it's a dumb executor.
"""

from __future__ import annotations

import asyncio
import logging
import os
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from ..auth import require_token
from ..lakehouse.bench_service import run_bench
from ..lakehouse.health import check_health
from ..lakehouse.register_service import register_all
from ..lakehouse.read_service import ndjson_lines, read_dataset_arrow, table_to_ipc
from ..lakehouse.sync_service import run_lakehouse_sync
from ..lakehouse.verify_service import verify_datasets
from ..pg import AsyncPgClient

logger = logging.getLogger(__name__)

router = APIRouter()


class LakehouseField(BaseModel):
    name: str
    type: str  # resolved Iceberg type token, e.g. 'string', 'long', 'timestamptz'
    nullable: bool = True


class LakehouseSyncRequest(BaseModel):
    # Accept the wire key `schema` while exposing it as `columns` internally
    # (avoids shadowing pydantic's schema machinery).
    model_config = ConfigDict(populate_by_name=True)

    dataset_id: str
    namespace: str = "datasets"
    columns: list[LakehouseField] = Field(alias="schema", min_length=1)


class LakehouseSyncResponse(BaseModel):
    identifier: str
    rows: int
    snapshot_id: int | None
    location: str
    size_bytes: int


@router.post(
    "/lakehouse/sync",
    dependencies=[Depends(require_token)],
    response_model=LakehouseSyncResponse,
)
async def post_lakehouse_sync(
    body: LakehouseSyncRequest, request: Request
) -> LakehouseSyncResponse:
    pg: AsyncPgClient | None = request.app.state.pg
    if pg is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="postgres_unavailable",
        )

    fields = [c.model_dump() for c in body.columns]

    try:
        result = await run_lakehouse_sync(pg, body.namespace, body.dataset_id, fields)
    except RuntimeError as err:
        # Misconfiguration (missing LAKEHOUSE_* env / catalog).
        logger.error("lakehouse sync config error: %s", err)
        raise HTTPException(status_code=500, detail=str(err)) from err
    except Exception as err:  # noqa: BLE001 — surface a clean 500 to the worker
        logger.exception("lakehouse sync failed", extra={"dataset_id": body.dataset_id})
        raise HTTPException(status_code=500, detail=f"lakehouse_sync_failed: {err}") from err

    return LakehouseSyncResponse(
        identifier=result.identifier,
        rows=result.rows,
        snapshot_id=result.snapshot_id,
        location=result.location,
        size_bytes=result.size_bytes,
    )


@router.get("/lakehouse/health", dependencies=[Depends(require_token)])
async def get_lakehouse_health() -> dict:
    """Diagnose catalog connectivity + bucket writability without a commit.

    Returns {ok, catalog:{ok,...}, storage:{ok,...}}. The catalog probe also
    creates pyiceberg's metadata tables on first call, verifying the
    iceberg_catalog role's CREATE privilege.
    """
    return await asyncio.to_thread(check_health)


@router.get("/lakehouse/verify", dependencies=[Depends(require_token)])
async def get_lakehouse_verify(request: Request, dataset_id: str | None = None) -> dict:
    """Shadow verification (Phase 3): compare each Iceberg table's row count to
    the live Postgres count. Pass ?dataset_id=<uuid> to check one, else all
    tables in the namespace are checked. Returns per-dataset match + a summary.
    """
    pg: AsyncPgClient | None = request.app.state.pg
    if pg is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="postgres_unavailable"
        )
    namespace = os.environ.get("LAKEHOUSE_NAMESPACE", "datasets")
    ids = [dataset_id] if dataset_id else None
    return await verify_datasets(pg, namespace, ids)


class LakehouseReadRequest(BaseModel):
    dataset_id: str
    namespace: str = "datasets"
    columns: list[str] | None = None
    limit: int | None = Field(default=None, ge=1)
    format: Literal["ndjson", "arrow"] = "ndjson"


@router.post("/lakehouse/read", dependencies=[Depends(require_token)])
async def post_lakehouse_read(body: LakehouseReadRequest) -> Response:
    """Read dataset rows from the Iceberg lakehouse (Stage 0b · P1).

    Rows come back AS STORED — complex/semantic columns are JSON strings the
    CONSUMER decodes against datasets.schema (lib/types/iceberg-decode.ts /
    app/lakehouse/decode.py). Scan order is unspecified (Stage 0a has no
    row_index); ordered keyset pagination is Phase 4. format=ndjson (default,
    for Node) or arrow (Arrow IPC stream, for PyArrow consumers).
    """
    try:
        table = await read_dataset_arrow(
            body.namespace, body.dataset_id, body.columns, body.limit
        )
    except Exception as err:  # noqa: BLE001 — surface a clean 500 to the caller
        logger.exception("lakehouse read failed", extra={"dataset_id": body.dataset_id})
        raise HTTPException(
            status_code=500, detail=f"lakehouse_read_failed: {err}"
        ) from err

    if body.format == "arrow":
        return Response(
            content=table_to_ipc(table),
            media_type="application/vnd.apache.arrow.stream",
        )
    return StreamingResponse(ndjson_lines(table), media_type="application/x-ndjson")


@router.get("/lakehouse/bench", dependencies=[Depends(require_token)])
async def get_lakehouse_bench(
    dataset_id: str,
    namespace: str = "datasets",
    columns: str | None = None,
    limit: int | None = None,
    mode: Literal["cold", "warm"] = "warm",
) -> dict:
    """SERVER-measured scan timing for the P3 latency gate (Stage 0b · P3a).

    Forces a real table.scan().to_arrow() and returns plan_ms / scan_ms /
    num_rows / bytes / files_scanned. NEVER reads the metadata-only total-records
    path (that would false-PASS every reader). `columns` is a comma-separated
    projection; mode=cold evicts the catalog cache first.
    """
    cols = [c for c in columns.split(",") if c] if columns else None
    return await run_bench(namespace, dataset_id, cols, limit, mode == "cold")


@router.post("/lakehouse/register", dependencies=[Depends(require_token)])
async def post_lakehouse_register(dry_run: bool = False) -> dict:
    """Adopt the existing SqlCatalog tables into the Lakekeeper REST catalog
    (Stage 0b · P3 · A3) via Iceberg register-table, then SOAK-read one table
    through REST. Needs LAKEHOUSE_REST_URI (+ optional LAKEHOUSE_REST_WAREHOUSE,
    LAKEHOUSE_CATALOG_TOKEN) in the env. Pass ?dry_run=true to preview.
    """
    rest_uri = os.environ.get("LAKEHOUSE_REST_URI")
    if not rest_uri:
        raise HTTPException(status_code=400, detail="LAKEHOUSE_REST_URI not set")
    namespace = os.environ.get("LAKEHOUSE_NAMESPACE", "datasets")
    rest_warehouse = os.environ.get("LAKEHOUSE_REST_WAREHOUSE")
    return await register_all(namespace, rest_uri, rest_warehouse, dry_run)
