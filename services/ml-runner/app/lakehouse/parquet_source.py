"""Fase 4 — leer un Parquet YA en R2 como fuente de filas para el writer nativo.

Fuente server-side hermana de /lakehouse/sync (que lee Postgres): NO es un stack
nuevo. Alimenta `run_lakehouse_ingest` (el mismo writer de /ingest) con las filas
del Parquet, reutilizando identidad (__row_index/__row_id), chunking, add_files,
commit y catálogo. Lo único propio de aquí: abrir el Parquet de R2 e inferir schema.

Reusa la config S3 del lakehouse (LAKEHOUSE_S3_*), path-style para R2/Supabase.
"""
from __future__ import annotations

import asyncio
import os
from typing import Any, AsyncIterator

import pyarrow as pa
import pyarrow.parquet as pq
import pyarrow.fs as pafs


# ── Mapeos de tipo pyarrow → BASE (para datasets.schema / control plane) y
#    pyarrow → Iceberg (para el writer). Espejo de BASE_TYPE_TO_ICEBERG (TS).
def _pa_to_base(t: pa.DataType) -> str:
    if pa.types.is_boolean(t): return "Boolean"
    if pa.types.is_int8(t) or pa.types.is_int16(t) or pa.types.is_int32(t) \
       or pa.types.is_uint8(t) or pa.types.is_uint16(t) or pa.types.is_uint32(t): return "Integer"
    if pa.types.is_integer(t): return "Long"
    if pa.types.is_float32(t): return "Float"
    if pa.types.is_floating(t): return "Double"
    if pa.types.is_decimal(t): return "Decimal"
    if pa.types.is_timestamp(t): return "Timestamp"
    if pa.types.is_date(t): return "Date"
    if pa.types.is_time(t): return "Time"
    if pa.types.is_binary(t) or pa.types.is_large_binary(t): return "Binary"
    return "String"


def _pa_to_iceberg(t: pa.DataType) -> str:
    if pa.types.is_boolean(t): return "boolean"
    if pa.types.is_int8(t) or pa.types.is_int16(t) or pa.types.is_int32(t) \
       or pa.types.is_uint8(t) or pa.types.is_uint16(t) or pa.types.is_uint32(t): return "int"
    if pa.types.is_integer(t): return "long"
    if pa.types.is_float32(t): return "float"
    if pa.types.is_floating(t): return "double"
    if pa.types.is_decimal(t): return "decimal(38,9)"
    if pa.types.is_timestamp(t): return "timestamptz"
    if pa.types.is_date(t): return "date"
    if pa.types.is_time(t): return "time"
    if pa.types.is_binary(t) or pa.types.is_large_binary(t): return "binary"
    return "string"


def _s3_filesystem() -> pafs.S3FileSystem:
    """S3 FS PyArrow contra R2 (path-style para endpoint custom)."""
    endpoint = os.environ["LAKEHOUSE_S3_ENDPOINT"]
    scheme = "https"
    host = endpoint
    if host.startswith("https://"):
        host = host[len("https://"):]
    elif host.startswith("http://"):
        host = host[len("http://"):]; scheme = "http"
    return pafs.S3FileSystem(
        access_key=os.environ["LAKEHOUSE_S3_ACCESS_KEY_ID"],
        secret_key=os.environ["LAKEHOUSE_S3_SECRET_ACCESS_KEY"],
        region=os.environ.get("LAKEHOUSE_S3_REGION", "us-east-1"),
        endpoint_override=host,
        scheme=scheme,
        # PyArrow usa path-style para endpoint_override (force_virtual_addressing=False).
    )


def _key(source_path: str) -> str:
    return source_path[5:] if source_path.startswith("s3://") else source_path


def _parquet_file(source_path: str) -> pq.ParquetFile:
    fs = _s3_filesystem()
    return pq.ParquetFile(fs.open_input_file(_key(source_path)))


def inspect_parquet(source_path: str) -> dict:
    """Devuelve {fields:[{name,type(BASE),nullable}], iceberg_fields:[...], row_count}."""
    pf = _parquet_file(source_path)
    schema = pf.schema_arrow
    fields = [{"name": f.name, "type": _pa_to_base(f.type), "nullable": f.nullable} for f in schema]
    iceberg_fields = [{"name": f.name, "type": _pa_to_iceberg(f.type), "nullable": f.nullable} for f in schema]
    return {"fields": fields, "iceberg_fields": iceberg_fields, "row_count": pf.metadata.num_rows}


def iceberg_fields(source_path: str) -> list[dict]:
    return inspect_parquet(source_path)["iceberg_fields"]


async def rows_from_parquet(source_path: str, batch_size: int = 10_000) -> AsyncIterator[dict]:
    """Async gen de filas (dict) — lecturas bloqueantes en el executor por batch."""
    loop = asyncio.get_event_loop()
    pf = await loop.run_in_executor(None, _parquet_file, source_path)
    batches = pf.iter_batches(batch_size=batch_size)

    def _next() -> Any:
        return next(batches, None)

    while True:
        batch = await loop.run_in_executor(None, _next)
        if batch is None:
            break
        for row in batch.to_pylist():
            yield row
