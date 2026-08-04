"""Async orchestration for the iceberg-native write path (Stage 0c · P2a; chunked in
Fase 4; fan-out staging split in Fase 5).

Unlike sync_service (which READS dataset_rows and mirrors), this receives the rows IN
THE REQUEST (async NDJSON stream) and writes them straight to the lakehouse — Postgres
is out of the loop.

RAM bound by CHUNK, not by the dataset (billion-row safe). Rows are stamped
coerced into the resolved
Iceberg types, and buffered up to LAKEHOUSE_INGEST_CHUNK_ROWS. Each full chunk is
flushed to its OWN Parquet data file on S3 (the blocking PyIceberg/S3 work runs off the
event loop). Then:
  - replace / append → all chunk files are registered in ONE snapshot (table.add_files);
    each file holds a contiguous __row_index range, so keyset read pruning stays intact.
  - upsert           → each chunk is merged by primary key (add_files cannot merge);
    RAM still bounded by chunk, at the cost of one snapshot per chunk.
No full-dataset buffer is ever held.

Fase 5 — FAN-OUT primitives. The monolithic `run_lakehouse_ingest` (one POST → open +
stream + commit) is decomposed into three coordinatable steps so a single logical
full_sync can be parallelized across N partition workers (Snowflake-style: N writers
stage N files to object storage, one add_files registers them all in one snapshot):
  - init_native_table   → create the fresh table ONCE (replace) or load it (append);
    returns its location + how many rows it already held. Called once by the coordinator.
  - stage_lakehouse_parquet → one partition streams its rows to Parquet files on R2 and
    returns the paths WITHOUT committing. Safe to run concurrently for one dataset.
  - commit_lakehouse_files  → register every partition's paths in ONE add_files snapshot.
`run_lakehouse_ingest` chains init → stage → commit, so the single-POST path and the
fan-out path share the exact same staging engine.

D-4 - Las filas se escriben SIN columnas de identidad. Antes toda tabla nativa llevaba
delante __row_index / __row_id / __created_at -el esquema de identidad de dataset_rows
copiado a Parquet- y con ellas venia el SortOrder que impedia INSERT y UPDATE. Ver
seccion 0 de docs/architecture/legacy-plane-removal.md.
"""

from __future__ import annotations

import asyncio
import os

from collections.abc import AsyncIterator, Awaitable, Callable
from concurrent.futures import Executor
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

from .types import coerce_value
from .vending_client import fetch_storage_credential
from .writer import (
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


# ── Fan-out step results (Fase 5) ───────────────────────────────────────────


@dataclass
class InitResult:
    """Outcome of creating/loading the target table once, before fan-out staging."""

    identifier: str
    location: str
    # How many rows the table ALREADY held: 0 for a fresh replace, the current total for
    # append. It is a COUNT, not an identity base — the coordinator turns it into the
    # `expected_total` that commit_add_files checks against (partial-write defense).
    # It was called `start_offset` while it doubled as the __row_index base; P·3 took
    # that second job away, so it is now named for what it is.
    existing_rows: int


@dataclass
class StageResult:
    """Outcome of one partition's staging: Parquet files written to R2, NOT committed."""

    paths: list[str] = field(default_factory=list)
    rows: int = 0
    size_bytes: int = 0


# ── Blocking flush helpers (run on the ingest executor) ─────────────────────


def _flush_parquet(
    table: Any, buffers: dict[str, list[Any]], all_fields: list[dict[str, Any]], arrow_schema: Any
) -> tuple[str, int]:
    """Build the chunk's Arrow table and write it as one Parquet file. Blocking →
    run via the ingest executor. Returns (path, in_memory_bytes)."""
    arrow_chunk = build_arrow_table(buffers, all_fields, arrow_schema)
    return write_parquet_chunk(table, arrow_chunk)


def _flush_upsert(
    table: Any,
    buffers: dict[str, list[Any]],
    all_fields: list[dict[str, Any]],
    arrow_schema: Any,
    primary_key: list[str],
) -> int:
    """Merge the chunk into the table by primary key. Blocking → run via the ingest
    executor. Returns the chunk's in-memory bytes."""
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


def _load_existing_table(catalog: Any, identifier: str) -> Any:
    """Load a table that must already exist (staging/commit run AFTER init created it).
    Serialized on the shared catalog session (G1)."""
    with catalog_lock:
        if not catalog.table_exists(identifier):
            raise ValueError(
                f"lakehouse table {identifier} does not exist — call init_native_table "
                f"before staging/committing (fan-out creates the table exactly once)"
            )
        return catalog.load_table(identifier)


# ── Shared row-stamping + chunk-streaming engine ────────────────────────────


def _stamp_row(
    buffers: dict[str, list[Any]],
    row: dict[str, Any],
    fields: list[dict[str, Any]],
) -> None:
    """Append one row's coerced business cells to the column buffers.

    D-4 - Aqui se estampaban ademas __row_index / __row_id / __created_at. Se fueron con
    el esquema de identidad: una fila escrita es AHORA sus columnas de negocio y nada
    mas."""
    for f in fields:
        buffers[f["name"]].append(coerce_value(row.get(f["name"]), f["type"]))


async def _stage_parquet_stream(
    *,
    table: Any,
    fields: list[dict[str, Any]],
    all_fields: list[dict[str, Any]],
    arrow_schema: Any,
    rows: AsyncIterator[dict[str, Any]],
    offload: Callable[..., Awaitable[Any]],
) -> tuple[list[str], int, int]:
    """Consume `rows` y vuelca cada chunk lleno
    to its own Parquet file on R2 (the add_files path — NO commit). RAM is bound by one
    chunk (or INFLIGHT_FLUSHES+1 chunks when pipelining). Returns (paths, rows, bytes).

    This is the single staging engine shared by the monolithic single-POST ingest and
    every fan-out partition. `row_index_base` is the SINGLE-WRITER continuation (the
    table's existing row count, so an append doesn't restamp from 0) — NOT the reserved
    per-partition base that P·3 removed; the fan-out passes 0."""

    def _empty() -> dict[str, list[Any]]:
        return {f["name"]: [] for f in all_fields}

    buffers = _empty()
    chunk_count = 0
    total = 0
    total_bytes = 0
    paths: list[str] = []
    # In-flight Parquet flush tasks (FIFO). Draining in scheduling order keeps `paths`
    # in chunk order — tidy, though add_files prunes on each file's own __row_index
    # footer stats regardless of registration order.
    pending: list[asyncio.Future] = []

    async def _drain_until(max_pending: int) -> None:
        nonlocal total_bytes
        while len(pending) > max_pending:
            path, nbytes = await pending.pop(0)
            paths.append(path)
            total_bytes += nbytes

    async def _schedule(chunk_buffers: dict[str, list[Any]]) -> None:
        # build_arrow_table copies the values out, so the handed-off dict is never
        # shared once the caller reallocates its buffers. With INFLIGHT_FLUSHES=0 this
        # awaits immediately → sequential, identical to the pre-pipelining behavior.
        pending.append(
            asyncio.ensure_future(
                offload(_flush_parquet, table, chunk_buffers, all_fields, arrow_schema)
            )
        )
        await _drain_until(INFLIGHT_FLUSHES)

    async for row in rows:
        _stamp_row(buffers, row, fields)
        chunk_count += 1
        total += 1
        if chunk_count >= CHUNK_ROWS:
            await _schedule(buffers)
            buffers = _empty()
            chunk_count = 0

    if chunk_count > 0:
        await _schedule(buffers)
    await _drain_until(0)
    return paths, total, total_bytes


async def _upsert_stream(
    *,
    table: Any,
    fields: list[dict[str, Any]],
    all_fields: list[dict[str, Any]],
    arrow_schema: Any,
    rows: AsyncIterator[dict[str, Any]],
    primary_key: list[str],
    offload: Callable[..., Awaitable[Any]],
) -> int:
    """Consume `rows`, stamp identity, and merge each full chunk into the table by
    primary key (one commit per chunk). Sequential by construction — each merge is its
    own catalog commit. Returns total in-memory bytes merged. __row_index is stamped
    from 0 but non-canonical for keyed datasets (the PK is the identity)."""

    def _empty() -> dict[str, list[Any]]:
        return {f["name"]: [] for f in all_fields}

    buffers = _empty()
    chunk_count = 0
    total_bytes = 0

    async for row in rows:
        _stamp_row(buffers, row, fields)
        chunk_count += 1
        if chunk_count >= CHUNK_ROWS:
            total_bytes += await offload(
                _flush_upsert, table, buffers, all_fields, arrow_schema, primary_key
            )
            buffers = _empty()
            chunk_count = 0

    if chunk_count > 0:
        total_bytes += await offload(
            _flush_upsert, table, buffers, all_fields, arrow_schema, primary_key
        )
    return total_bytes


# ── Small per-call helpers ──────────────────────────────────────────────────


def _make_offload(executor: Executor | None) -> Callable[..., Awaitable[Any]]:
    """Bind an `offload(func, *args)` that runs a blocking call on the dedicated ingest
    executor (or asyncio's default one when none is wired — tests / non-pooled callers)."""
    loop = asyncio.get_running_loop()

    async def _offload(func, *args):  # noqa: ANN001, ANN202
        return await loop.run_in_executor(executor, func, *args)

    return _offload


# ── Fan-out primitives (Fase 5) ─────────────────────────────────────────────


async def init_native_table(
    namespace: str,
    dataset_id: str,
    fields: list[dict[str, Any]],
    write_mode: str = "replace",
    executor: Executor | None = None,
) -> InitResult:
    """Create the target table ONCE before fanning out (or load it for append).

      - replace → load the existing table (its history is the dataset's lineage; el
        vaciado lo publica el commit, en el mismo snapshot que los datos nuevos);
        existing_rows 0. Con el canary apagado, drop + create fresh como siempre.
      - append  → load existing (or create if absent); existing_rows = current total.

    Returns the table location (so partitions can be told where to stage) and how many
    rows it already held. MUST be called by the coordinator exactly once per full_sync,
    before any stage_lakehouse_parquet — otherwise concurrent replaces would drop each
    other's fresh table."""
    if write_mode not in ("replace", "append"):
        raise ValueError(f"init_native_table supports replace | append, got {write_mode!r}")
    offload = _make_offload(executor)
    all_fields = native_fields(fields)
    arrow_schema = arrow_schema_from_fields(all_fields)
    catalog = await offload(lambda: build_catalog(catalog_config_from_env()))
    table, existing_rows = await offload(
        open_or_create_native_table, catalog, namespace, dataset_id, arrow_schema, write_mode
    )
    return InitResult(
        identifier=native_table_identifier(namespace, dataset_id),
        location=table.location(),
        existing_rows=existing_rows,
    )


async def stage_lakehouse_parquet(
    namespace: str,
    dataset_id: str,
    fields: list[dict[str, Any]],
    rows: AsyncIterator[dict[str, Any]],
    executor: Executor | None = None,
) -> StageResult:
    """Stage ONE partition's rows as Parquet files on R2 under the table's data location.
    Does NOT commit — returns the file paths so the coordinator can add_files every
    partition in a single snapshot.

    The table MUST already exist (create it once via init_native_table before fanning
    out). This is safe to run CONCURRENTLY for the same dataset: each partition writes
    uniquely-named files and mutates no catalog metadata, so N partitions parallelize
    (the fan-out win) without the per-dataset ingest lock that /lakehouse/ingest holds.

    ⚠️ P·3 · `__row_index` is stamped from 0 here and is therefore NOT unique across
    concurrent partitions — the reserved-base protocol that made it so is gone. The
    coordinator (Node) keeps the fan-out DISABLED until P·2 repoints the readers that
    still treat __row_index as a row identifier."""
    offload = _make_offload(executor)
    all_fields = native_fields(fields)
    arrow_schema = arrow_schema_from_fields(all_fields)
    catalog = await offload(lambda: build_catalog(catalog_config_from_env()))
    identifier = native_table_identifier(namespace, dataset_id)
    table = await offload(_load_existing_table, catalog, identifier)
    paths, total, total_bytes = await _stage_parquet_stream(
        table=table,
        fields=fields,
        all_fields=all_fields,
        arrow_schema=arrow_schema,
        rows=rows,
        offload=offload,
    )
    return StageResult(paths=paths, rows=total, size_bytes=total_bytes)


async def commit_lakehouse_files(
    namespace: str,
    dataset_id: str,
    paths: list[str],
    expected_total: int,
    size_bytes: int,
    executor: Executor | None = None,
    operation_id: str | None = None,
    replace: bool = False,
) -> SyncResult:
    """Register every partition's staged Parquet paths in ONE add_files snapshot.

    `expected_total` is the table's expected total-records AFTER this commit (start
    offset + all staged rows); commit_add_files fails loud on a mismatch (partial-write
    defense). The table MUST already exist (init + stage ran first).

    `replace` vacía la tabla dentro del MISMO commit (el reemplazo que conserva el
    linaje). Por defecto False —la opción no destructiva— porque el init y el commit
    son peticiones distintas: si el coordinador no lo dice, no se borra nada. Un
    desajuste no pasa desapercibido: el total-records del snapshot no cuadrará con
    `expected_total` y el commit falla en alto."""
    offload = _make_offload(executor)
    identifier = native_table_identifier(namespace, dataset_id)
    catalog = await offload(lambda: build_catalog(catalog_config_from_env()))
    table = await offload(_load_existing_table, catalog, identifier)
    return await offload(
        commit_add_files, table, list(paths), dataset_id, identifier, expected_total, size_bytes,
        operation_id, replace
    )


# ── Monolithic single-POST ingest (unchanged contract; now chains the split) ─


async def run_lakehouse_ingest(
    namespace: str,
    dataset_id: str,
    fields: list[dict[str, Any]],
    rows: AsyncIterator[dict[str, Any]],
    write_mode: str = "replace",
    primary_key: list[str] | None = None,
    executor: Executor | None = None,
    operation_id: str | None = None,
    warehouse: str | None = None,
) -> SyncResult:
    """Ingest streamed rows into the dataset's iceberg-native table, chunk by chunk —
    the single-POST path (one request opens the table, streams, and commits).

    `fields` is the resolved BUSINESS schema ([{name, type(iceberg), nullable}]); the
    reserved identity columns are prepended here (native_fields) and stamped per row.
      - replace → full overwrite: delete-all + add_files en UNA transacción (un commit).
      - append  → add_files onto the existing table; __row_index continues monotonic.
      - upsert  → merge each chunk by `primary_key` (la PK ES la identidad).

    Internally this is just init → stage → commit, so it shares the exact staging engine
    used by the fan-out partitions. It is ONE writer, so it legitimately continues
    __row_index from the table's existing row count.

    `executor` is the dedicated ingest ThreadPoolExecutor (G2 admission control) the
    blocking catalog / S3 work runs on. None → asyncio's default executor (tests, and
    any caller that doesn't wire the pool)."""
    if write_mode not in ("replace", "upsert", "append"):
        raise ValueError(f"unsupported write_mode {write_mode!r} (replace | upsert | append)")
    if write_mode == "upsert" and not primary_key:
        raise ValueError("write_mode=upsert requires primary_key")

    offload = _make_offload(executor)
    all_fields = native_fields(fields)
    arrow_schema = arrow_schema_from_fields(all_fields)

    # D-4 - aqui vivia `_row_id()`, que derivaba `__row_id` (uuid5 sobre la PK cuando
    # habia clave, uuid4 si no). Se quedo HUERFANA al retirar la identidad sintetica:
    # definida y sin un solo llamante, referenciando tres nombres ya borrados. Python
    # no se queja de eso hasta que alguien la llama, asi que no la delato nadie.

    # Resolve the target table + how many rows it already holds (blocking catalog work
    # → thread). Single writer, so that count is both the append continuation for
    # __row_index and the base of the commit's expected_total.
    # P4-bis · F3 · se PIDE la llave en vez de llevarla. `None` = la puerta no
    # contesta o este despliegue no la usa todavia ⇒ cae a la del entorno.
    _cred = await offload(lambda: fetch_storage_credential(dataset_id, "write"))
    catalog = await offload(lambda: build_catalog(catalog_config_from_env(warehouse, _cred)))
    identifier = native_table_identifier(namespace, dataset_id)
    table, existing_rows = await offload(
        open_or_create_native_table, catalog, namespace, dataset_id, arrow_schema, write_mode
    )

    if write_mode == "upsert":
        total_bytes = await _upsert_stream(
            table=table,
            fields=fields,
            all_fields=all_fields,
            arrow_schema=arrow_schema,
            rows=rows,
            primary_key=primary_key or [],
            offload=offload,
        )
        return await offload(_upsert_result, catalog, identifier, dataset_id, total_bytes)

    paths, total, total_bytes = await _stage_parquet_stream(
        table=table,
        fields=fields,
        all_fields=all_fields,
        arrow_schema=arrow_schema,
        rows=rows,
        offload=offload,
    )
    expected_total = existing_rows + total
    return await offload(
        commit_add_files, table, paths, dataset_id, identifier, expected_total, total_bytes,
        operation_id, write_mode == "replace"
    )
