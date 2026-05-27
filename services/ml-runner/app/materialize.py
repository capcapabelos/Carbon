"""Materialize pipeline — the heart of /materialize.

Streams ``dataset_rows`` from Postgres into a single Parquet file on
disk, ZSTD-compressed, then uploads to a Supabase Storage signed URL.
The snapshot row in ``ml_dataset_snapshots`` is transitioned through
``pending → materializing → ready`` (or ``failed`` on any error).

End-to-end flow:

.. code-block:: text

    claim_snapshot (atomic UPDATE pending → materializing)
         │
         ▼
    open_dataset_cursor (server-side, batch_size rows held client-side)
         │
         ▼  (loop: dict → pa.RecordBatch → ParquetWriter.write_batch)
    temp Parquet file on disk (ZSTD)
         │
         ▼
    upload_file_to_signed_url (chunked PUT, sha256 streamed)
         │
         ▼
    mark_snapshot_ready (status, storage_uri, size_bytes, materialized_at)

Memory footprint is bounded by ``batch_size`` (rows held in client
buffer) + 4MB (storage layer chunk). 10M rows of typical tabular data
fit on disk as ~500MB-1GB Parquet. We never load the full dataset
into RAM.

Errors are tagged with a ``code`` so the SSE layer can report them
verbatim and the Node bridge can branch.
"""

from __future__ import annotations

import asyncio
import logging
import time
from pathlib import Path
from typing import Any, Awaitable, Callable

import pyarrow as pa
import pyarrow.parquet as pq

from .pg import AsyncPgClient
from .schemas import (
    MaterializeColumn,
    MaterializeDoneEvent,
    MaterializeProgressEvent,
    MaterializeRequest,
    SupportedColumnType,
)
from .storage import (
    StorageUploadError,
    UploadResult,
    upload_file_to_signed_url,
)

logger = logging.getLogger(__name__)

ProgressCallback = Callable[[MaterializeProgressEvent], Awaitable[None]]
StorageUploader = Callable[..., Awaitable[UploadResult]]

PARQUET_CONTENT_TYPE = "application/vnd.apache.parquet"
DEFAULT_BATCH_SIZE = 10_000


# ──────────────────────────────────────────────────────────────────
# Errors
# ──────────────────────────────────────────────────────────────────


class MaterializeError(Exception):
    """Base for materialize pipeline errors. ``code`` is the wire-level
    tag the SSE ``error`` event surfaces."""

    code: str

    def __init__(self, code: str, message: str) -> None:
        self.code = code
        super().__init__(message)


class SnapshotNotPending(MaterializeError):
    """Claim returned False — snapshot is not in 'pending' state."""

    def __init__(self, message: str) -> None:
        super().__init__("SNAPSHOT_NOT_PENDING", message)


class SchemaMappingError(MaterializeError):
    """columns provided couldn't be mapped to a pyarrow schema."""

    def __init__(self, message: str) -> None:
        super().__init__("SCHEMA_MAPPING_FAILED", message)


class CursorError(MaterializeError):
    """PG cursor failed mid-stream."""

    def __init__(self, message: str) -> None:
        super().__init__("PG_CURSOR_FAILED", message)


class WriteError(MaterializeError):
    """ParquetWriter crashed or local disk write failed."""

    def __init__(self, message: str) -> None:
        super().__init__("PARQUET_WRITE_FAILED", message)


class LifecycleRaceError(MaterializeError):
    """mark_snapshot_ready updated 0 rows — another worker terminated
    the snapshot first."""

    def __init__(self, message: str) -> None:
        super().__init__("SNAPSHOT_RACE", message)


# ──────────────────────────────────────────────────────────────────
# Schema mapping
# ──────────────────────────────────────────────────────────────────


_ARROW_TYPE_BY_NAME: dict[SupportedColumnType, pa.DataType] = {
    "integer": pa.int64(),
    "number": pa.float64(),
    "string": pa.string(),
    "boolean": pa.bool_(),
    "timestamp": pa.timestamp("us"),
}


def build_arrow_schema(columns: list[MaterializeColumn]) -> pa.Schema:
    """Translate the request's ``columns`` into a pyarrow schema.

    Public so the materialize tests can assert on the mapping; the
    pipeline calls it once at the top of :func:`materialize_snapshot`.
    """
    if not columns:
        raise SchemaMappingError("columns cannot be empty")

    fields: list[pa.Field] = []
    seen: set[str] = set()
    for col in columns:
        if col.name in seen:
            raise SchemaMappingError(f"duplicate column name: {col.name!r}")
        seen.add(col.name)

        try:
            arrow_type = _ARROW_TYPE_BY_NAME[col.type]
        except KeyError as err:
            raise SchemaMappingError(
                f"unsupported column type: {col.type!r} (column={col.name!r})",
            ) from err

        fields.append(pa.field(col.name, arrow_type, nullable=True))

    return pa.schema(fields)


# ──────────────────────────────────────────────────────────────────
# Pipeline
# ──────────────────────────────────────────────────────────────────


async def materialize_snapshot(
    request: MaterializeRequest,
    pg: AsyncPgClient,
    *,
    progress: ProgressCallback | None = None,
    storage_uploader: StorageUploader = upload_file_to_signed_url,
    batch_size: int = DEFAULT_BATCH_SIZE,
    temp_dir: Path | None = None,
) -> MaterializeDoneEvent:
    """Run the full materialize pipeline. Returns the terminal
    :class:`MaterializeDoneEvent` on success.

    On error:
      - Marks the snapshot ``failed`` (best-effort; logged if it itself fails)
      - Cleans up the temp Parquet file
      - Re-raises a :class:`MaterializeError` (or :class:`StorageUploadError`)
    """
    started = time.monotonic()
    temp_dir = temp_dir or Path("/tmp")
    temp_path = temp_dir / f"snapshot-{request.snapshot_id}.parquet"

    # ── 1. Claim the snapshot atomically. ──────────────────────
    if not await pg.claim_snapshot(request.snapshot_id):
        # Don't mark_failed: we never owned the row, another worker did.
        raise SnapshotNotPending(
            f"snapshot {request.snapshot_id} is not in 'pending' state",
        )

    if progress is not None:
        await progress(MaterializeProgressEvent(phase="claim"))

    # Past this point, every error path must mark_snapshot_failed and
    # delete the temp file.
    try:
        # ── 2. Build arrow schema from the request columns. ─────
        arrow_schema = build_arrow_schema(list(request.columns))

        # ── 3. Stream PG rows → Parquet. ────────────────────────
        rows_read = await _stream_rows_to_parquet(
            pg=pg,
            dataset_id=request.dataset_id,
            arrow_schema=arrow_schema,
            temp_path=temp_path,
            batch_size=batch_size,
            progress=progress,
        )

        # ── 4. Upload Parquet → Supabase Storage. ───────────────
        async def _upload_progress(done: int, total: int) -> None:
            if progress is not None:
                await progress(MaterializeProgressEvent(
                    phase="upload",
                    bytes_uploaded=done,
                    bytes_total=total,
                ))

        upload_result = await storage_uploader(
            temp_path,
            request.upload.signed_url,
            content_type=PARQUET_CONTENT_TYPE,
            on_progress=_upload_progress,
        )

        # ── 5. Mark snapshot ready. ─────────────────────────────
        try:
            await pg.mark_snapshot_ready(
                request.snapshot_id,
                storage_uri=request.upload.public_url,
                size_bytes=upload_result.bytes_uploaded,
                partition_count=1,
            )
        except RuntimeError as err:
            # Race: someone marked it failed/ready while we were uploading.
            raise LifecycleRaceError(str(err)) from err

        duration_ms = int((time.monotonic() - started) * 1000)
        result = MaterializeDoneEvent(
            snapshot_id=request.snapshot_id,
            row_count=rows_read,
            size_bytes=upload_result.bytes_uploaded,
            sha256=upload_result.sha256,
            storage_uri=request.upload.public_url,
            partition_count=1,
            duration_ms=duration_ms,
        )
        logger.info(
            "materialize done",
            extra={
                "snapshot_id": str(request.snapshot_id),
                "rows": rows_read,
                "size_bytes": upload_result.bytes_uploaded,
                "duration_ms": duration_ms,
            },
        )
        return result

    except (MaterializeError, StorageUploadError) as err:
        await _mark_failed_safe(pg, request.snapshot_id, str(err))
        raise
    except Exception as err:  # noqa: BLE001 — wrap unknowns into a tagged error
        wrapped = MaterializeError("UNKNOWN", str(err))
        await _mark_failed_safe(pg, request.snapshot_id, f"{wrapped.code}: {err}")
        raise wrapped from err
    finally:
        _cleanup_temp(temp_path)


# ──────────────────────────────────────────────────────────────────
# Internals
# ──────────────────────────────────────────────────────────────────


async def _stream_rows_to_parquet(
    *,
    pg: AsyncPgClient,
    dataset_id: Any,
    arrow_schema: pa.Schema,
    temp_path: Path,
    batch_size: int,
    progress: ProgressCallback | None,
) -> int:
    """Read the PG cursor, batch into ``pa.RecordBatch``, write Parquet.

    Returns the total row count read. Raises :class:`CursorError` on
    PG failure or :class:`WriteError` on Parquet failure.
    """
    rows_read = 0
    buffer: list[dict] = []

    try:
        # ParquetWriter is sync; the writes themselves run on the
        # asyncio event loop's thread. They're fast (microseconds per
        # batch for typical column counts) so we don't push them into
        # a thread pool. If profiling shows otherwise, wrap with
        # asyncio.to_thread.
        writer = pq.ParquetWriter(temp_path, arrow_schema, compression="zstd")
    except Exception as err:  # noqa: BLE001
        raise WriteError(f"failed to open ParquetWriter at {temp_path}: {err}") from err

    try:
        try:
            async for row in pg.open_dataset_cursor(dataset_id, batch_size=batch_size):
                buffer.append(row.get("data") or {})
                rows_read += 1
                if len(buffer) >= batch_size:
                    _flush_batch(writer, buffer, arrow_schema)
                    buffer.clear()
                    if progress is not None:
                        await progress(MaterializeProgressEvent(
                            phase="stream",
                            rows_read=rows_read,
                        ))
        except (MaterializeError, StorageUploadError):
            raise
        except Exception as err:  # noqa: BLE001
            raise CursorError(f"cursor failed mid-stream after {rows_read} rows: {err}") from err

        if buffer:
            _flush_batch(writer, buffer, arrow_schema)
            if progress is not None:
                await progress(MaterializeProgressEvent(
                    phase="stream",
                    rows_read=rows_read,
                ))
    finally:
        try:
            writer.close()
        except Exception as err:  # noqa: BLE001
            # If close fails after data was streamed, the parquet
            # file may be truncated. Surface as WriteError so the
            # snapshot is marked failed.
            raise WriteError(f"ParquetWriter.close() failed: {err}") from err

    return rows_read


def _coerce_row(row: dict, arrow_schema: pa.Schema) -> dict:
    """Build a clean dict with ONLY schema fields, coerced to the right type.

    Keys not in the schema are dropped. This prevents PyArrow from
    choking on extra columns with incompatible types.
    """
    import json as _json
    schema_names = {f.name for f in arrow_schema}
    out: dict = {}
    for field in arrow_schema:
        val = row.get(field.name)
        if val is None:
            out[field.name] = None
            continue

        if isinstance(val, (dict, list, tuple, set)):
            out[field.name] = _json.dumps(val, default=str)
            continue

        # bool check BEFORE int — Python bool is subclass of int
        if pa.types.is_boolean(field.type):
            if isinstance(val, bool):
                out[field.name] = val
            elif isinstance(val, str):
                out[field.name] = val.lower() in ("true", "1", "yes")
            else:
                out[field.name] = bool(val)
        elif pa.types.is_integer(field.type):
            if isinstance(val, bool):
                out[field.name] = int(val)
            elif isinstance(val, int):
                out[field.name] = val
            else:
                _log_coercion(field.name, field.type, type(val).__name__)
                try:
                    out[field.name] = int(float(val))
                except Exception:
                    out[field.name] = None
        elif pa.types.is_floating(field.type):
            if isinstance(val, (int, float)) and not isinstance(val, bool):
                out[field.name] = float(val)
            else:
                _log_coercion(field.name, field.type, type(val).__name__)
                try:
                    out[field.name] = float(val)
                except Exception:
                    out[field.name] = None
        elif pa.types.is_string(field.type) or pa.types.is_large_string(field.type):
            out[field.name] = str(val) if not isinstance(val, str) else val
        elif pa.types.is_timestamp(field.type):
            if isinstance(val, str):
                out[field.name] = val
            else:
                out[field.name] = str(val)
        else:
            out[field.name] = str(val)

    return out


_coercion_warnings: set[str] = set()


def _log_coercion(col_name: str, expected_type: pa.DataType, actual_type: str) -> None:
    key = f"{col_name}:{expected_type}:{actual_type}"
    if key not in _coercion_warnings:
        _coercion_warnings.add(key)
        logger.warning(
            "type coercion in materialization",
            extra={"column": col_name, "expected": str(expected_type), "actual": actual_type},
        )


_PANDAS_DTYPE_MAP: dict[str, str] = {
    "int64": "Int64", "int32": "Int32", "int16": "Int16",
    "float64": "Float64", "float32": "Float32",
    "bool": "boolean",
}


def _flush_batch(
    writer: pq.ParquetWriter,
    rows: list[dict],
    arrow_schema: pa.Schema,
) -> None:
    """Convert rows → pandas DataFrame → Arrow RecordBatch.

    Pandas handles mixed types (str in int column → NaN → nullable Int64)
    far more gracefully than PyArrow's from_pylist.
    """
    import json as _json
    import pandas as pd

    col_names = [f.name for f in arrow_schema]

    try:
        # 1. Build raw rows with only schema columns, complex → json string
        clean_rows = []
        for row in rows:
            clean: dict = {}
            for name in col_names:
                val = row.get(name)
                if isinstance(val, (dict, list, tuple, set)):
                    val = _json.dumps(val, default=str)
                clean[name] = val
            clean_rows.append(clean)

        # 2. Load into pandas — infers types loosely, never crashes
        df = pd.DataFrame(clean_rows, columns=col_names)

        # 3. Coerce each column to the declared Arrow type via pandas nullable dtypes
        for field in arrow_schema:
            if field.name not in df.columns:
                df[field.name] = None
                continue

            if pa.types.is_integer(field.type):
                df[field.name] = pd.to_numeric(df[field.name], errors="coerce")
                df[field.name] = df[field.name].astype("Int64")
            elif pa.types.is_floating(field.type):
                df[field.name] = pd.to_numeric(df[field.name], errors="coerce")
                df[field.name] = df[field.name].astype("Float64")
            elif pa.types.is_boolean(field.type):
                col = df[field.name]
                if col.dtype == object:
                    col = col.map(lambda v: (
                        None if v is None or (isinstance(v, float) and pd.isna(v))
                        else bool(v) if isinstance(v, (bool, int))
                        else str(v).lower() in ("true", "1", "yes") if isinstance(v, str)
                        else bool(v)
                    ))
                df[field.name] = col.astype("boolean")
            elif pa.types.is_timestamp(field.type):
                df[field.name] = pd.to_datetime(df[field.name], errors="coerce", utc=True)
            else:
                df[field.name] = df[field.name].astype(str).where(df[field.name].notna(), None)

        # 4. Convert to Arrow via pandas (respects nullable dtypes)
        table = pa.Table.from_pandas(df, schema=arrow_schema, safe=False)
        batch = table.to_batches()[0] if table.num_rows > 0 else pa.RecordBatch.from_pylist([], schema=arrow_schema)

    except Exception as err:
        raise WriteError(f"row batch failed schema validation: {err}") from err

    try:
        writer.write_batch(batch)
    except Exception as err:  # noqa: BLE001
        raise WriteError(f"ParquetWriter.write_batch failed: {err}") from err


async def _mark_failed_safe(pg: AsyncPgClient, snapshot_id: Any, message: str) -> None:
    """Best-effort failure persistence. Logs but never raises so the
    original exception keeps propagating."""
    try:
        await pg.mark_snapshot_failed(snapshot_id, message)
    except Exception as err:  # noqa: BLE001
        logger.exception(
            "failed to mark snapshot failed",
            extra={"snapshot_id": str(snapshot_id), "err": str(err)},
        )


def _cleanup_temp(path: Path) -> None:
    if not path.exists():
        return
    try:
        path.unlink()
    except OSError as err:
        logger.warning(
            "failed to delete temp file",
            extra={"path": str(path), "err": str(err)},
        )


# ── Re-exports for ergonomic imports from the route layer (PR4.2.5) ──

__all__ = [
    "ProgressCallback",
    "StorageUploader",
    "MaterializeError",
    "SnapshotNotPending",
    "SchemaMappingError",
    "CursorError",
    "WriteError",
    "LifecycleRaceError",
    "build_arrow_schema",
    "materialize_snapshot",
]
