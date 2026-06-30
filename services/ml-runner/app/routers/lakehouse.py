"""POST /lakehouse/sync — publish a dataset as an Iceberg snapshot (Stage 0a).

The Node iceberg-sync-worker resolves BASE_TYPE → Iceberg type (the single
source of truth in lib/types/iceberg-types.ts) and POSTs the resolved schema
here. We read the rows and write a full-overwrite Iceberg snapshot. This
service holds no BASE_TYPES knowledge — it's a dumb executor.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
from collections.abc import AsyncIterator
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from ..auth import require_token
from ..lakehouse.bench_service import run_bench
from ..lakehouse.checksum_service import compute_checksum
from ..lakehouse.health import check_health
from ..lakehouse.ingest_service import run_lakehouse_ingest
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


async def _aiter_ndjson(byte_stream: AsyncIterator[bytes]) -> AsyncIterator[str]:
    """Yield complete NDJSON lines from a chunked byte stream (lines may straddle
    chunk boundaries). Trailing bytes without a newline are yielded last."""
    buf = b""
    async for chunk in byte_stream:
        buf += chunk
        while True:
            nl = buf.find(b"\n")
            if nl < 0:
                break
            line = buf[:nl]
            buf = buf[nl + 1:]
            yield line.decode("utf-8")
    if buf.strip():
        yield buf.decode("utf-8")


@router.post("/lakehouse/ingest", dependencies=[Depends(require_token)])
async def post_lakehouse_ingest(request: Request) -> dict:
    """Write a dataset snapshot straight to the lakehouse (Stage 0c · P2a) — the
    iceberg-native path, Postgres out of the loop.

    Body is NDJSON: the FIRST line is meta
    {dataset_id, namespace?, schema:[{name,type,nullable}], write_mode?}, and every
    following line is one row (the JSONB `data` payload). row_index is stamped
    server-side = stream ordinal. Returns {identifier, rows, snapshot_id, ...}.
    """
    line_iter = _aiter_ndjson(request.stream())
    try:
        first = await line_iter.__anext__()
    except StopAsyncIteration:
        raise HTTPException(status_code=400, detail="empty body (expected NDJSON meta line)")
    try:
        meta = json.loads(first)
    except json.JSONDecodeError as err:
        raise HTTPException(status_code=400, detail=f"bad meta line: {err}") from err

    dataset_id = meta.get("dataset_id")
    fields = meta.get("schema")
    if not dataset_id or not fields:
        raise HTTPException(status_code=400, detail="meta requires dataset_id + schema")
    namespace = meta.get("namespace", "datasets")
    write_mode = meta.get("write_mode", "replace")
    primary_key = meta.get("primary_key") or None

    async def _rows() -> AsyncIterator[dict]:
        async for line in line_iter:
            if line.strip():
                yield json.loads(line)

    try:
        result = await run_lakehouse_ingest(
            namespace, dataset_id, fields, _rows(), write_mode, primary_key
        )
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err)) from err
    except RuntimeError as err:
        logger.error("lakehouse ingest config error: %s", err)
        raise HTTPException(status_code=500, detail=str(err)) from err
    except Exception as err:  # noqa: BLE001 — surface a clean 500 to the caller
        logger.exception("lakehouse ingest failed", extra={"dataset_id": dataset_id})
        raise HTTPException(status_code=500, detail=f"lakehouse_ingest_failed: {err}") from err

    return {
        "identifier": result.identifier,
        "rows": result.rows,
        "snapshot_id": result.snapshot_id,
        "location": result.location,
        "size_bytes": result.size_bytes,
    }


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


class LakehouseFilterPredicate(BaseModel):
    """One pushed-down predicate. `value` is unused for is_null/not_null."""

    column: str
    op: Literal[
        "eq", "ne", "gt", "gte", "lt", "lte", "in", "is_null", "not_null", "starts_with"
    ]
    value: Any = None


class LakehouseReadRequest(BaseModel):
    dataset_id: str
    namespace: str = "datasets"
    columns: list[str] | None = None
    limit: int | None = Field(default=None, ge=1)
    format: Literal["ndjson", "arrow"] = "ndjson"
    # Fase 2 WS3 — predicate pushdown + keyset pagination over __row_index.
    filters: list[LakehouseFilterPredicate] | None = None
    after_row_index: int | None = None
    order_by_row_index: bool = False


@router.post("/lakehouse/read", dependencies=[Depends(require_token)])
async def post_lakehouse_read(body: LakehouseReadRequest) -> Response:
    """Read dataset rows from the Iceberg lakehouse (Stage 0b · P1).

    Rows come back AS STORED — complex/semantic columns are JSON strings the
    CONSUMER decodes against datasets.schema (lib/types/iceberg-decode.ts /
    app/lakehouse/decode.py). Fase 2 (WS3): optional predicate pushdown (filters),
    ordering + keyset pagination over __row_index (after_row_index / order_by_row_index)
    — these require an identity-backfilled table. format=ndjson (default, for Node)
    or arrow (Arrow IPC stream, for PyArrow consumers).
    """
    try:
        table = await read_dataset_arrow(
            body.namespace,
            body.dataset_id,
            body.columns,
            body.limit,
            [f.model_dump() for f in body.filters] if body.filters else None,
            body.after_row_index,
            body.order_by_row_index,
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


class LakehouseChecksumRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    dataset_id: str
    namespace: str = "datasets"
    columns: list[LakehouseField] = Field(alias="schema", min_length=1)


@router.post("/lakehouse/checksum", dependencies=[Depends(require_token)])
async def post_lakehouse_checksum(
    body: LakehouseChecksumRequest, request: Request
) -> dict:
    """Content checksum parity (Stage 0c · P2d) — the cutover gate. Compares the
    PG vs Iceberg business-column content via an order-independent digest, both
    sides computed here in Python (identical canonicalization by construction).
    Returns {pg_digest, iceberg_digest, pg_rows, iceberg_rows, match}.
    """
    pg: AsyncPgClient | None = request.app.state.pg
    if pg is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="postgres_unavailable"
        )
    fields = [c.model_dump() for c in body.columns]
    try:
        return await compute_checksum(pg, body.namespace, body.dataset_id, fields)
    except Exception as err:  # noqa: BLE001 — surface a clean 500 to the caller
        logger.exception("lakehouse checksum failed", extra={"dataset_id": body.dataset_id})
        raise HTTPException(
            status_code=500, detail=f"lakehouse_checksum_failed: {err}"
        ) from err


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
