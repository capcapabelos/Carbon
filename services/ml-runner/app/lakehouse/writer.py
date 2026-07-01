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
import uuid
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


# ── Iceberg-native snapshot (Stage 0c) ────────────────────────────────

# ── Stage 1 · Fase 2 keystone — reserved row-identity columns ──
# Every Fase-2 Iceberg table LEADS with two reserved identity columns (both the
# iceberg-native writes AND the Stage-0a mirror, which used to drop identity):
#   __row_index — monotonic long; the ordering + keyset-pagination cursor.
#   __row_id    — stable per-logical-row id: dataset_rows.id for mirrored datasets,
#                 a server-minted uuid for iceberg-native ones.
# MUST mirror IDENTITY_FIELDS / RESERVED_* in lib/types/iceberg-types.ts.
ROW_INDEX_FIELD: dict[str, Any] = {"name": "__row_index", "type": "long", "nullable": False}
ROW_ID_FIELD: dict[str, Any] = {"name": "__row_id", "type": "string", "nullable": False}
# __created_at — reserved row metadata (source row creation time); lets interactive
# readers surface per-row created_at without Postgres. nullable (native ingest stamps
# ingest time; the mirror carries dataset_rows.created_at).
CREATED_AT_FIELD: dict[str, Any] = {"name": "__created_at", "type": "timestamptz", "nullable": True}
IDENTITY_FIELDS: list[dict[str, Any]] = [ROW_INDEX_FIELD, ROW_ID_FIELD, CREATED_AT_FIELD]

# Fixed namespace for deterministic __row_id = uuid5(ns, "<dataset_id>:<pk>") on
# keyed (upsert) iceberg-native datasets, so a row's id is stable across merges.
ROW_ID_NAMESPACE: uuid.UUID = uuid.UUID("d8f3a2b1-4e5c-4a6d-9b8e-0c1d2e3f4a5b")


def native_fields(fields: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Prepend the reserved identity columns to the resolved business fields."""
    return [*IDENTITY_FIELDS, *fields]


def _schema_matches(table: Any, arrow_schema: pa.Schema) -> bool:
    """True iff the existing Iceberg table's columns match the target schema by
    name and order. A Stage-0a mirror (business columns only) will NOT match the
    native schema (which leads with row_index) → triggers a recreate."""
    try:
        existing = list(table.schema().column_names)
    except Exception:  # noqa: BLE001 — any read failure → treat as mismatch
        return False
    return existing == list(arrow_schema.names)


def write_snapshot(
    catalog: Any,  # pyiceberg.catalog.Catalog
    namespace: str,
    dataset_id: str,
    arrow_table: pa.Table,
    arrow_schema: pa.Schema,
) -> SyncResult:
    """Stage 0c iceberg-native write: publish `arrow_table` as one snapshot that
    fully replaces the table's contents.

    Unlike write_overwrite (the Stage-0a mirror, business schema only), the table
    carries a row_index identity column. If an existing table (e.g. a Stage-0a
    mirror) has a DIFFERENT schema, it is dropped and recreated to the native
    schema — the data is fully replaced anyway, so only mirror snapshot history is
    lost (irrelevant for a dataset being cut over to iceberg_native).
    """
    _ensure_namespace(catalog, namespace)
    identifier = f"{namespace}.ds_{dataset_id.replace('-', '')}"

    recreated = False
    if catalog.table_exists(identifier):
        table = catalog.load_table(identifier)
        if not _schema_matches(table, arrow_schema):
            catalog.drop_table(identifier)
            table = catalog.create_table(identifier, schema=arrow_schema)
            recreated = True
    else:
        table = catalog.create_table(identifier, schema=arrow_schema)
        recreated = True

    # A just-created table is empty → append; an existing matching table → overwrite
    # (atomic replace). Both produce exactly one new snapshot.
    if recreated:
        table.append(arrow_table)
    else:
        table.overwrite(arrow_table)

    snapshot = table.current_snapshot()
    written = arrow_table.num_rows

    # Same race-free partial-write defense as write_overwrite: the snapshot's own
    # metadata must report exactly the rows we built.
    if written > 0 and snapshot is None:
        raise ValueError(
            f"native write produced no snapshot for {identifier} despite {written} rows"
        )
    recorded = _snapshot_total_records(snapshot)
    if recorded is not None and recorded != written:
        raise ValueError(
            f"partial native write for {identifier}: built {written} rows but snapshot "
            f"{snapshot.snapshot_id} recorded {recorded}"
        )

    return SyncResult(
        dataset_id=dataset_id,
        identifier=identifier,
        rows=written,
        snapshot_id=snapshot.snapshot_id if snapshot else None,
        location=table.location(),
        size_bytes=arrow_table.nbytes,
    )


def write_append(
    catalog: Any,  # pyiceberg.catalog.Catalog
    namespace: str,
    dataset_id: str,
    arrow_table: pa.Table,
    arrow_schema: pa.Schema,
) -> SyncResult:
    """Stage 0c append write: add a batch to the dataset's iceberg-native table —
    the CDC change-stream (append-only changelog). row_index is RESTAMPED here to
    continue from the current table total, matching the PG sink's MAX(row_index)+ord
    so the changelog stays a monotonic, ordered stream across batches."""
    _ensure_namespace(catalog, namespace)
    identifier = f"{namespace}.ds_{dataset_id.replace('-', '')}"

    if catalog.table_exists(identifier):
        table = catalog.load_table(identifier)
        if not _schema_matches(table, arrow_schema):
            raise ValueError(
                f"schema mismatch for append on {identifier}: a schema change must re-snapshot"
            )
        offset = _snapshot_total_records(table.current_snapshot()) or 0
    else:
        table = catalog.create_table(identifier, schema=arrow_schema)
        offset = 0

    # Continue __row_index from the current total (monotonic across batches).
    n = arrow_table.num_rows
    idx_pos = arrow_table.schema.get_field_index("__row_index")
    if idx_pos >= 0:
        new_idx = pa.array([offset + i for i in range(n)], type=pa.int64())
        arrow_table = arrow_table.set_column(idx_pos, "__row_index", new_idx)

    table.append(arrow_table)
    snapshot = table.current_snapshot()
    total = _snapshot_total_records(snapshot)
    return SyncResult(
        dataset_id=dataset_id,
        identifier=identifier,
        rows=total if total is not None else (offset + n),  # table total after append
        snapshot_id=snapshot.snapshot_id if snapshot else None,
        location=table.location(),
        size_bytes=arrow_table.nbytes,
    )


def write_upsert(
    catalog: Any,  # pyiceberg.catalog.Catalog
    namespace: str,
    dataset_id: str,
    arrow_table: pa.Table,
    arrow_schema: pa.Schema,
    primary_key: list[str],
) -> SyncResult:
    """Stage 0c incremental write: merge a delta into the dataset's iceberg-native
    table by PRIMARY KEY — update matched rows, insert new ones, never delete
    absent (PyIceberg merge-on-read, table.upsert(join_cols=pk)).

    `arrow_table` is the DELTA (changed/new rows since the cursor), not the whole
    dataset. On first write (no table yet) it degrades to create+append. NB: the
    returned `rows` is the delta size, not the table total; the partial-write
    total-records assertion (used by the overwrite path) does NOT apply to upsert.
    """
    if not primary_key:
        raise ValueError("upsert requires a non-empty primary_key (the dataset has no PK)")
    _ensure_namespace(catalog, namespace)
    identifier = f"{namespace}.ds_{dataset_id.replace('-', '')}"

    if not catalog.table_exists(identifier):
        # Nothing to merge against yet — the delta IS the initial content.
        table = catalog.create_table(identifier, schema=arrow_schema)
        table.append(arrow_table)
    else:
        table = catalog.load_table(identifier)
        if not _schema_matches(table, arrow_schema):
            raise ValueError(
                f"schema mismatch for upsert on {identifier}: a schema change must "
                f"re-snapshot (replace), not upsert"
            )
        table.upsert(arrow_table, join_cols=list(primary_key))

    snapshot = table.current_snapshot()
    # Report the TABLE TOTAL after the merge (so datasets.row_count is correct),
    # not the delta size. total-records is exact for upsert's copy-on-write commit;
    # fall back to the delta count only if the metadata is somehow absent.
    total = _snapshot_total_records(snapshot)
    return SyncResult(
        dataset_id=dataset_id,
        identifier=identifier,
        rows=total if total is not None else arrow_table.num_rows,
        snapshot_id=snapshot.snapshot_id if snapshot else None,
        location=table.location(),
        size_bytes=arrow_table.nbytes,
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
    """Build (and optionally cache) a PyIceberg catalog from a flat config dict.

    config['type'] selects the catalog: 'sql' (default) → SqlCatalog over the
    iceberg_catalog Postgres role; 'rest' → a Lakekeeper Iceberg REST catalog (the
    Karma-facing control plane, P3 metadata-only cut). Required keys: uri,
    warehouse, s3.endpoint, s3.access-key-id, s3.secret-access-key, s3.region; for
    'rest' optionally token / credential / oauth2-server-uri / scope.

    use_cache=False builds a throwaway catalog WITHOUT reading or writing the
    shared _catalog_cache — used by the bench's cold mode so it never evicts the
    catalog out from under concurrent production reads.
    """
    catalog_type = config.get("type", "sql")
    cache_key = f"{catalog_type}|{config['uri']}|{config['warehouse']}"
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

    # Client-managed S3 FileIO (PyArrow). PyArrow FileIO uses the AWS C++ SDK (NOT
    # botocore), sidestepping the botocore>=1.36 aws-chunked checksum Supabase's S3
    # gateway rejects on PutObject AND DeleteObjects; it defaults to path-style for
    # custom endpoints, which Supabase needs. Kept CLIENT-side even under REST: the
    # P3 first cut is METADATA-ONLY REST (Lakekeeper governs the catalog, FileIO
    # stays self-managed PyArrow) — Lakekeeper's access-delegation modes are both
    # blocked against Supabase (vended-creds need an STS Supabase lacks;
    # remote-signing is FsspecFileIO-only → re-enters the botocore bug). See
    # C:\\Karma\\docs\\03-stage-0b-p3-rest-catalog-and-bench.md.
    s3_props = {
        "s3.endpoint": config["s3.endpoint"],
        "s3.access-key-id": config["s3.access-key-id"],
        "s3.secret-access-key": config["s3.secret-access-key"],
        "s3.region": config.get("s3.region", "us-east-1"),
        "py-io-impl": "pyiceberg.io.pyarrow.PyArrowFileIO",
    }

    catalog: Any
    if catalog_type == "rest":
        # Lakekeeper Iceberg REST catalog. config['uri'] is the HTTPS Lakekeeper
        # /catalog endpoint (NOT a Postgres DSN). Pin path-style explicitly —
        # PyArrow ignores the s3fs monkeypatch above.
        from pyiceberg.catalog.rest import RestCatalog

        props = {
            "uri": config["uri"],
            "warehouse": config["warehouse"],
            "s3.force-virtual-addressing": "false",
            **s3_props,
        }
        for cfg_key in ("token", "credential", "oauth2-server-uri", "scope"):
            if config.get(cfg_key):
                props[cfg_key] = config[cfg_key]
        catalog = RestCatalog("lakehouse", **props)
    else:
        # SqlCatalog: config['uri'] is the writable iceberg_catalog Postgres DSN.
        from pyiceberg.catalog.sql import SqlCatalog

        props = {"uri": config["uri"], "warehouse": config["warehouse"], **s3_props}
        catalog = SqlCatalog("lakehouse", **props)
    if use_cache:
        _catalog_cache[cache_key] = catalog
    return catalog


def catalog_config_from_env() -> dict[str, str]:
    """Read the lakehouse catalog + S3 config from the service environment.

    LAKEHOUSE_CATALOG_TYPE selects the catalog ('sql' default | 'rest'):
      - sql:  LAKEHOUSE_CATALOG_URI = the writable iceberg_catalog Postgres DSN
              (session pooler; the read-only ml_runner_reader can't own the tables).
      - rest: LAKEHOUSE_CATALOG_URI = the HTTPS Lakekeeper /catalog endpoint, plus
              optional LAKEHOUSE_CATALOG_TOKEN / _CREDENTIAL / _OAUTH2_SERVER_URI /
              _SCOPE for auth. The S3_* vars stay required — the P3 first cut is
              METADATA-ONLY REST, so FileIO is still client-configured PyArrow.
    """
    catalog_type = os.environ.get("LAKEHOUSE_CATALOG_TYPE", "sql").lower()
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
    config: dict[str, str] = {
        "type": catalog_type,
        "uri": os.environ["LAKEHOUSE_CATALOG_URI"],
        "warehouse": os.environ["LAKEHOUSE_WAREHOUSE"],
        "s3.endpoint": os.environ["LAKEHOUSE_S3_ENDPOINT"],
        "s3.access-key-id": os.environ["LAKEHOUSE_S3_ACCESS_KEY_ID"],
        "s3.secret-access-key": os.environ["LAKEHOUSE_S3_SECRET_ACCESS_KEY"],
        "s3.region": os.environ.get("LAKEHOUSE_S3_REGION", "us-east-1"),
    }
    if catalog_type == "rest":
        # For REST, the URI is the Lakekeeper /catalog endpoint (NOT the Postgres
        # DSN that LAKEHOUSE_CATALOG_URI carries for the SqlCatalog), and
        # 'warehouse' is the catalog warehouse NAME (e.g. 'lakehouse').
        rest_uri = os.environ.get("LAKEHOUSE_REST_URI")
        if not rest_uri:
            raise RuntimeError("LAKEHOUSE_CATALOG_TYPE=rest but LAKEHOUSE_REST_URI is not set")
        config["uri"] = rest_uri
        rest_wh = os.environ.get("LAKEHOUSE_REST_WAREHOUSE")
        if rest_wh:
            config["warehouse"] = rest_wh
        for env_key, prop in (
            ("LAKEHOUSE_CATALOG_TOKEN", "token"),
            ("LAKEHOUSE_CATALOG_CREDENTIAL", "credential"),
            ("LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI", "oauth2-server-uri"),
            ("LAKEHOUSE_CATALOG_SCOPE", "scope"),
        ):
            val = os.environ.get(env_key)
            if val:
                config[prop] = val
    return config
