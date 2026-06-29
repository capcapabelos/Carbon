"""Iceberg writer for the lakehouse dual-write (Stage 0a).

Pure, synchronous Iceberg-writing primitives driven by an already-resolved
Iceberg schema (the Node worker resolves BASE_TYPE → Iceberg type and passes
it). Stage 0a semantics: full OVERWRITE per publish → one Iceberg snapshot per
platform commit. The async row-reading + orchestration lives in
app/lakehouse/sync_service.py (service) so these stay sync and unit-testable.
"""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass
from typing import Any

import pyarrow as pa

from .types import arrow_type_for_iceberg, coerce_value

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class SyncResult:
    dataset_id: str
    identifier: str
    rows: int
    snapshot_id: int | None
    location: str
    size_bytes: int


# ── Arrow schema + table from resolved Iceberg fields ─────────────────


def arrow_schema_from_fields(fields: list[dict[str, Any]]) -> pa.Schema:
    """PyArrow schema from `[{name, type(iceberg), nullable}]`."""
    return pa.schema(
        [
            pa.field(f["name"], arrow_type_for_iceberg(f["type"]), nullable=bool(f.get("nullable", True)))
            for f in fields
        ]
    )


def build_arrow_table(
    buffers: dict[str, list[Any]],
    fields: list[dict[str, Any]],
    arrow_schema: pa.Schema,
) -> pa.Table:
    """Build a typed table from per-column coerced value lists.

    `buffers[name]` holds already-coerced Python values (see coerce_value),
    so each column is a single `pa.array(..., type=...)`.
    """
    arrays = []
    for f in fields:
        field = arrow_schema.field(f["name"])
        try:
            arrays.append(pa.array(buffers[f["name"]], type=field.type))
        except (pa.ArrowInvalid, pa.ArrowTypeError) as err:
            raise ValueError(
                f"column {f['name']!r} ({field.type}) failed Arrow conversion: {err}"
            ) from err
    return pa.Table.from_arrays(arrays, schema=arrow_schema)


# ── Iceberg overwrite ─────────────────────────────────────────────────


def write_overwrite(
    catalog: Any,  # pyiceberg.catalog.Catalog
    namespace: str,
    dataset_id: str,
    arrow_table: pa.Table,
    arrow_schema: pa.Schema,
) -> SyncResult:
    """Publish the table as a new snapshot (full overwrite)."""
    _ensure_namespace(catalog, namespace)
    identifier = f"{namespace}.ds_{dataset_id.replace('-', '')}"

    if catalog.table_exists(identifier):
        table = catalog.load_table(identifier)
        table.overwrite(arrow_table)
    else:
        table = catalog.create_table(identifier, schema=arrow_schema)
        table.append(arrow_table)

    snapshot = table.current_snapshot()
    written = arrow_table.num_rows

    # Partial-write defense (race-free): the snapshot's own metadata — written by
    # the SAME Iceberg commit — must report exactly the rows we built. A missing
    # snapshot despite rows, or a definite count mismatch, fails the publish so
    # the worker retries (overwrite is idempotent). total-records is exact for a
    # full overwrite (Stage 0a); revisit when 0b adds merge-on-read delete files.
    if written > 0 and snapshot is None:
        raise ValueError(
            f"overwrite produced no snapshot for {identifier} despite {written} rows"
        )
    recorded = _snapshot_total_records(snapshot)
    if recorded is not None and recorded != written:
        raise ValueError(
            f"partial write for {identifier}: built {written} rows but snapshot "
            f"{snapshot.snapshot_id} recorded {recorded}"
        )

    return SyncResult(
        dataset_id=dataset_id,
        identifier=identifier,
        rows=written,
        snapshot_id=snapshot.snapshot_id if snapshot else None,
        location=table.location(),
        size_bytes=arrow_table.nbytes,  # in-memory size (indicative)
    )


def _ensure_namespace(catalog: Any, namespace: str) -> None:
    try:
        catalog.create_namespace(namespace)
    except Exception as err:  # NamespaceAlreadyExistsError and friends
        if "already exists" not in str(err).lower():
            logger.debug("create_namespace non-fatal: %s", err)


def _snapshot_total_records(snapshot: Any) -> int | None:
    """`total-records` from a snapshot's summary, or None if absent/unparseable.

    Mirrors verify_service._iceberg_count's metadata read so the inline write
    assertion and the shadow verifier agree on what 'row count' means."""
    if snapshot is None:
        return None
    props = getattr(snapshot.summary, "additional_properties", None) or {}
    raw = props.get("total-records")
    try:
        return int(raw) if raw is not None else None
    except (TypeError, ValueError):
        return None


# ── Catalog (cached) ──────────────────────────────────────────────────

_catalog_cache: dict[str, Any] = {}


def build_catalog(config: dict[str, str], use_cache: bool = True) -> Any:
    """Build (and optionally cache) a PyIceberg SqlCatalog from a flat config dict.

    Required keys: uri, warehouse, s3.endpoint, s3.access-key-id,
    s3.secret-access-key, s3.region.

    use_cache=False builds a throwaway catalog WITHOUT reading or writing the
    shared _catalog_cache — used by the bench's cold mode so it never evicts the
    catalog out from under concurrent production reads.
    """
    cache_key = f"{config['uri']}|{config['warehouse']}"
    if use_cache:
        cached = _catalog_cache.get(cache_key)
        if cached is not None:
            return cached

    # Supabase's S3 endpoint requires PATH-style addressing. The default
    # 'auto' style puts the bucket in the hostname (lakehouse.<host>), which
    # isn't covered by Supabase's TLS cert → SSL handshake failure. pyiceberg's
    # FsspecFileIO doesn't forward an addressing property to s3fs, so we force
    # path-style into every s3fs client deterministically. (s3fs correctly
    # preserves the endpoint's /storage/v1/s3 path prefix.)
    import s3fs

    if not getattr(s3fs.S3FileSystem, "_lakehouse_pathstyle", False):
        _orig_init = s3fs.S3FileSystem.__init__

        def _init(self, *args, **kwargs):  # noqa: ANN001
            ck = dict(kwargs.get("config_kwargs") or {})
            s3c = dict(ck.get("s3") or {})
            s3c.setdefault("addressing_style", "path")
            ck["s3"] = s3c
            # NB: the botocore checksum fix is NOT here — config_kwargs doesn't
            # reach the checksum resolver (confirmed: apache/iceberg-python#1546).
            # It's applied via env vars in app/lakehouse/__init__.py.
            kwargs["config_kwargs"] = ck
            return _orig_init(self, *args, **kwargs)

        s3fs.S3FileSystem.__init__ = _init
        s3fs.S3FileSystem._lakehouse_pathstyle = True

    from pyiceberg.catalog.sql import SqlCatalog

    props = {
        "uri": config["uri"],
        "warehouse": config["warehouse"],
        "s3.endpoint": config["s3.endpoint"],
        "s3.access-key-id": config["s3.access-key-id"],
        "s3.secret-access-key": config["s3.secret-access-key"],
        "s3.region": config.get("s3.region", "us-east-1"),
        # PyArrow FileIO uses the AWS C++ SDK (NOT botocore), sidestepping the
        # botocore>=1.36 aws-chunked checksum that Supabase's S3 gateway rejects
        # on PutObject AND DeleteObjects ("must have required property 'Body'").
        # Confirmed write+read+delete via the /lakehouse/health probe. pyarrow
        # defaults to path-style for custom endpoints, which Supabase needs.
        "py-io-impl": "pyiceberg.io.pyarrow.PyArrowFileIO",
    }
    catalog = SqlCatalog("lakehouse", **props)
    if use_cache:
        _catalog_cache[cache_key] = catalog
    return catalog


def catalog_config_from_env() -> dict[str, str]:
    """Read the lakehouse catalog + S3 config from the service environment.

    Same keys as the Phase 0 .env.lakehouse, now provided to the ml-runner
    service. LAKEHOUSE_CATALOG_URI must point at a WRITABLE store (a Postgres
    DSN for prod; the read-only ml_runner_reader role cannot own the catalog
    tables).
    """
    missing = [
        k
        for k in (
            "LAKEHOUSE_CATALOG_URI",
            "LAKEHOUSE_WAREHOUSE",
            "LAKEHOUSE_S3_ENDPOINT",
            "LAKEHOUSE_S3_ACCESS_KEY_ID",
            "LAKEHOUSE_S3_SECRET_ACCESS_KEY",
        )
        if not os.environ.get(k)
    ]
    if missing:
        raise RuntimeError(f"lakehouse config missing env: {', '.join(missing)}")
    return {
        "uri": os.environ["LAKEHOUSE_CATALOG_URI"],
        "warehouse": os.environ["LAKEHOUSE_WAREHOUSE"],
        "s3.endpoint": os.environ["LAKEHOUSE_S3_ENDPOINT"],
        "s3.access-key-id": os.environ["LAKEHOUSE_S3_ACCESS_KEY_ID"],
        "s3.secret-access-key": os.environ["LAKEHOUSE_S3_SECRET_ACCESS_KEY"],
        "s3.region": os.environ.get("LAKEHOUSE_S3_REGION", "us-east-1"),
    }
