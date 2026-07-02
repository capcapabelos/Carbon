"""Async orchestration for POST /lakehouse/ingest (Stage 0c · P2a; chunked in Fase 4).

The iceberg-native write path. Unlike sync_service (which READS dataset_rows and
mirrors), this receives the rows IN THE REQUEST (async NDJSON stream) and writes them
straight to the lakehouse — Postgres is out of the loop.

Fase 4 — RAM bound by CHUNK, not by the dataset (billion-row safe). Rows are stamped
(__row_index = monotonic stream ordinal, __row_id, __created_at), coerced into the
resolved Iceberg types, and buffered up to LAKEHOUSE_INGEST_CHUNK_ROWS. Each full chunk
is flushed to its OWN Parquet data file on S3 (the blocking PyIceberg/S3 work runs off
the event loop). Then:
  - replace / append → all chunk files are registered in ONE snapshot (table.add_files);
    each file holds a contiguous __row_index range, so keyset read pruning stays intact.
  - upsert           → each chunk is merged by primary key (add_files cannot merge);
    RAM still bounded by chunk, at the cost of one snapshot per chunk.
No full-dataset buffer is ever held.
"""

from __future__ import annotations

import asyncio
import os
import uuid
from collections.abc import AsyncIterator
from concurrent.futures import Executor
from datetime import datetime, timezone
from typing import Any

from .types import coerce_value
from .writer import (
    ROW_ID_NAMESPACE,
    SyncResult,
    _snapshot_total_records,
    arrow_schema_from_fields,
    build_arrow_table,
    build_catalog,
    catalog_config_from_env,
    catalog_lock,
    commit_add_files,
    native_fields,
    native_table_identifier,
    open_or_create_native_table,
    write_parquet_chunk,
)

# Rows per chunk = rows per Parquet data file. The RAM ceiling of the write path
# (one chunk buffered at a time) and the primary file-size lever. Env-tunable.
# For the add_files path this is also the file-size dial: size it so one chunk is
# ~128–256MB of Parquet given your row width (250k rows of a narrow table lands in
# that band; raise it for wide tables to avoid thousands of tiny files per snapshot).
CHUNK_ROWS = int(os.environ.get("LAKEHOUSE_INGEST_CHUNK_ROWS", "250000"))

# Fase 4 — read/flush pipelining. How many chunk flushes (Arrow build + Parquet
# encode + S3 PUT) may run CONCURRENTLY with continued NDJSON reading, on the
# replace/append (add_files) path. 0 (default) = sequential: reading pauses while
# each chunk flushes — behavior-preserving, RAM ≈ ONE chunk per ingest. 1 = overlap
# reading the next chunk with flushing the current one, which keeps the source→R2
# pipe busy end-to-end and roughly doubles single-sync throughput, at the cost of
# holding (INFLIGHT_FLUSHES + 1) chunks in RAM per ingest. Upsert stays strictly
# sequential (each chunk merge is its own catalog commit). Peak ingest RAM per
# process ≈ max_concurrent_ingest × (INFLIGHT_FLUSHES + 1) × chunk — if you raise
# BOTH this and CHUNK_ROWS for a big push, lower max_concurrent_ingest to compensate.
INFLIGHT_FLUSHES = int(os.environ.get("LAKEHOUSE_INGEST_INFLIGHT_FLUSHES", "0"))


def _flush_parquet(
    table: Any, buffers: dict[str, list[Any]], all_fields: list[dict[str, Any]], arrow_schema: Any
) -> tuple[str, int]:
    """Build the chunk's Arrow table and write it as one Parquet file. Blocking →
    run via asyncio.to_thread. Returns (path, in_memory_bytes)."""
    arrow_chunk = build_arrow_table(buffers, all_fields, arrow_schema)
    return write_parquet_chunk(table, arrow_chunk)


def _flush_upsert(
    table: Any,
    buffers: dict[str, list[Any]],
    all_fields: list[dict[str, Any]],
    arrow_schema: Any,
    primary_key: list[str],
) -> int:
    """Merge the chunk into the table by primary key. Blocking → run via
    asyncio.to_thread. Returns the chunk's in-memory bytes."""
    arrow_chunk = build_arrow_table(buffers, all_fields, arrow_schema)
    with catalog_lock:  # G1 — the upsert commit drives the shared catalog session
        table.upsert(arrow_chunk, join_cols=list(primary_key))
    return arrow_chunk.nbytes


def _upsert_result(catalog: Any, identifier: str, dataset_id: str, size_bytes: int) -> SyncResult:
    """Build the SyncResult for a chunked upsert by reading the table total after the
    last merge (mirrors write_upsert reporting the table total, not the delta)."""
    with catalog_lock:  # G1 — load_table hits the shared catalog session
        table = catalog.load_table(identifier)
        snapshot = table.current_snapshot()
    total = _snapshot_total_records(snapshot)
    return SyncResult(
        dataset_id=dataset_id,
        identifier=identifier,
        rows=total if total is not None else 0,
        snapshot_id=snapshot.snapshot_id if snapshot else None,
        location=table.location(),
        size_bytes=size_bytes,
    )


async def run_lakehouse_ingest(
    namespace: str,
    dataset_id: str,
    fields: list[dict[str, Any]],
    rows: AsyncIterator[dict[str, Any]],
    write_mode: str = "replace",
    primary_key: list[str] | None = None,
    executor: Executor | None = None,
) -> SyncResult:
    """Ingest streamed rows into the dataset's iceberg-native table, chunk by chunk.

    `fields` is the resolved BUSINESS schema ([{name, type(iceberg), nullable}]); the
    reserved identity columns are prepended here (native_fields) and stamped per row.
      - replace → full overwrite: fresh table + add_files (one snapshot).
      - append  → add_files onto the existing table; __row_index continues monotonic.
      - upsert  → merge each chunk by `primary_key`; row_index non-canonical (PK is id).

    `executor` is the dedicated ingest ThreadPoolExecutor (G2 admission control) the
    blocking catalog / S3 work runs on. None → asyncio's default executor (tests,
    and any caller that doesn't wire the pool).
    """
    if write_mode not in ("replace", "upsert", "append"):
        raise ValueError(f"unsupported write_mode {write_mode!r} (replace | upsert | append)")
    if write_mode == "upsert" and not primary_key:
        raise ValueError("write_mode=upsert requires primary_key")

    loop = asyncio.get_running_loop()

    async def _offload(func, *args):  # noqa: ANN001, ANN202 — thin run_in_executor wrapper
        """Run a blocking call on the dedicated ingest executor (or the default one)."""
        return await loop.run_in_executor(executor, func, *args)

    all_fields = native_fields(fields)
    arrow_schema = arrow_schema_from_fields(all_fields)

    # __row_id is the stable per-row identity. Keyed (upsert) → DETERMINISTIC
    # uuid5(ns, "<dataset_id>:<pk>") so a row's id survives merges; replace/append →
    # uuid4 per row (a full snapshot re-mints identity; each append event is distinct).
    keyed = write_mode == "upsert" and bool(primary_key)

    def _row_id(row: dict[str, Any]) -> str:
        if keyed:
            pk_repr = ":".join(str(row.get(c)) for c in (primary_key or []))
            return str(uuid.uuid5(ROW_ID_NAMESPACE, f"{dataset_id}:{pk_repr}"))
        return str(uuid.uuid4())

    # Native rows have no source creation time — stamp ingest time (one value for the
    # whole request, since the rows are created together).
    now_iso = datetime.now(timezone.utc).isoformat()

    def _empty_buffers() -> dict[str, list[Any]]:
        return {f["name"]: [] for f in all_fields}

    # Resolve the target table + starting __row_index (blocking catalog work → thread).
    catalog = await _offload(lambda: build_catalog(catalog_config_from_env()))
    identifier = native_table_identifier(namespace, dataset_id)
    table, start_offset = await _offload(
        open_or_create_native_table, catalog, namespace, dataset_id, arrow_schema, write_mode
    )

    buffers = _empty_buffers()
    idx = start_offset
    chunk_count = 0
    total = 0
    total_bytes = 0
    paths: list[str] = []
    # In-flight Parquet flush tasks (replace/append path only), FIFO. Draining in
    # scheduling order keeps `paths` in chunk order — tidy, though add_files prunes
    # on each file's own __row_index footer stats regardless of registration order.
    pending: list[asyncio.Future] = []

    async def _drain_until(max_pending: int) -> None:
        """Await the oldest in-flight flushes until at most `max_pending` remain."""
        nonlocal total_bytes
        while len(pending) > max_pending:
            path, nbytes = await pending.pop(0)
            paths.append(path)
            total_bytes += nbytes

    async def _schedule_parquet_flush(chunk_buffers: dict[str, list[Any]]) -> None:
        """Start a Parquet flush for one full chunk, then bound the in-flight count.
        build_arrow_table copies the values out, so the handed-off dict is never
        shared once the caller reallocates its buffers. With INFLIGHT_FLUSHES=0 this
        awaits immediately → sequential, identical to the pre-Fase-4 behavior."""
        pending.append(
            asyncio.ensure_future(
                _offload(_flush_parquet, table, chunk_buffers, all_fields, arrow_schema)
            )
        )
        await _drain_until(INFLIGHT_FLUSHES)

    async for row in rows:
        buffers["__row_index"].append(idx)
        buffers["__row_id"].append(_row_id(row))
        buffers["__created_at"].append(coerce_value(now_iso, "timestamptz"))
        for f in fields:
            buffers[f["name"]].append(coerce_value(row.get(f["name"]), f["type"]))
        idx += 1
        chunk_count += 1
        total += 1

        if chunk_count >= CHUNK_ROWS:
            if write_mode == "upsert":
                total_bytes += await _offload(
                    _flush_upsert, table, buffers, all_fields, arrow_schema, primary_key or []
                )
            else:
                # Hand this chunk off to a flush and immediately start a fresh buffer
                # so reading the next chunk can overlap the flush (INFLIGHT_FLUSHES>0).
                await _schedule_parquet_flush(buffers)
            buffers = _empty_buffers()
            chunk_count = 0

    # Flush the final partial chunk.
    if chunk_count > 0:
        if write_mode == "upsert":
            total_bytes += await _offload(
                _flush_upsert, table, buffers, all_fields, arrow_schema, primary_key or []
            )
        else:
            await _schedule_parquet_flush(buffers)

    # Drain any still-in-flight flushes before committing (paths must be complete).
    await _drain_until(0)

    # Commit.
    if write_mode == "upsert":
        return await _offload(_upsert_result, catalog, identifier, dataset_id, total_bytes)

    expected_total = start_offset + total
    return await _offload(
        commit_add_files, table, paths, dataset_id, identifier, expected_total, total_bytes
    )
