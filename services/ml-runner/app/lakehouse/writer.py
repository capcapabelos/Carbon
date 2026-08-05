"""Iceberg writer for the lakehouse dual-write (Stage 0a).

Pure, synchronous Iceberg-writing primitives driven by an already-resolved
Iceberg schema (the Node worker resolves BASE_TYPE → Iceberg type and passes
it). Stage 0a semantics: full OVERWRITE per publish → one Iceberg snapshot per
platform commit. The async row-reading + orchestration lives in
app/lakehouse/sync_service.py (service) so these stay sync and unit-testable.
"""

from __future__ import annotations

import functools
import logging
import os
import threading
import uuid
from dataclasses import dataclass
from typing import Any

import pyarrow as pa
import pyarrow.parquet as pq

from .types import arrow_type_for_iceberg, coerce_value

logger = logging.getLogger(__name__)


# ── G1 — shared-catalog serialization ─────────────────────────────────
# The cached catalog (build_catalog) wraps ONE SQLAlchemy session for the SqlCatalog
# path, which pyiceberg 0.8/0.9 does NOT make thread-safe. Concurrent /lakehouse/ingest
# requests drive the SAME cached catalog from many executor threads, so every
# catalog/table METADATA op (create/drop/load/table_exists, add_files, upsert, append,
# overwrite, commit) is serialized through this lock. Data-plane Parquet writes
# (write_parquet_chunk → S3, PyArrow C++ SDK, already thread-safe) stay OUTSIDE it, so
# chunk flushes remain parallel — only the short metadata commits serialize. RLock =
# reentrant. Per-process, matching the single shared cache; a RestCatalog cutover
# (stateless HTTP, server-side commit serialization) removes the need for it.
catalog_lock = threading.RLock()


def _serialized(fn):  # noqa: ANN001, ANN202 — generic metadata-op decorator
    """Serialize a catalog/table metadata function through catalog_lock (G1)."""

    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        with catalog_lock:
            return fn(*args, **kwargs)

    return wrapper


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


# ── Atribución de operación (JOP · resuelve "¿aterrizó la MÍA?") ──────────────
#
# El `snapshot_id` que devolvemos hoy se lee con `table.current_snapshot()` JUSTO
# después de commitear. Eso funciona mientras el proceso sobreviva — pero si muere
# entre el commit y el registro, NO HAY FORMA de volver a preguntar cuál era el
# snapshot propio. Y "el último snapshot de la tabla" no es la respuesta: bajo
# concurrencia puede ser el de otro escritor.
#
# La solución no necesita un identificador nuevo: Carbon ya abre una transacción de
# ledger (durable, ANTES del data-plane) cuyo id sirve exactamente para esto. Se
# graba DENTRO del mismo commit Iceberg que los datos —vía `snapshot_properties`,
# soportado por pyiceberg en append/overwrite— así que el dato y su marca de
# procedencia no pueden desincronizarse. Es la misma técnica que la acción `txn` de
# Delta Lake.
#
# ⚠️ LIMITACIÓN REAL, no se disimula: `table.upsert()` de pyiceberg NO acepta
# `snapshot_properties` (verificado en la API doc de pyiceberg, 2026-07-28). El path
# `sync.incremental` queda por tanto SIN atribución hasta que pyiceberg lo soporte
# o se reescriba el upsert como delete+append en una Transaction.
OPERATION_ID_PROP = "carbon.operation-id"


def _op_props(operation_id: str | None) -> dict[str, str]:
    """Propiedades de snapshot que marcan de quién es este commit."""
    return {OPERATION_ID_PROP: operation_id} if operation_id else {}


def _snapshot_operation_id(snap: Any) -> str | None:
    """El `carbon.operation-id` grabado en el summary del snapshot, si lo lleva.

    El summary de pyiceberg es un objeto tipo-mapping; se accede defensivamente
    porque su forma exacta varía entre versiones menores.
    """
    summary = getattr(snap, "summary", None)
    if summary is None:
        return None
    try:
        return summary[OPERATION_ID_PROP]
    except (KeyError, TypeError):
        return getattr(summary, "additional_properties", {}).get(OPERATION_ID_PROP)


def _snapshot_order_key(snap: Any) -> tuple[int, int, int]:
    """Orden CRONOLÓGICO fiable de un snapshot.

    `sequence_number` es la autoridad: Iceberg v2 lo obliga a ser estrictamente
    monótono (rechaza un snapshot con secuencia menor que la última) y pyiceberg
    lo avanza con cada snapshot **dentro de la misma transacción**, así que ordena
    bien incluso los dos de un mismo commit. `timestamp_ms` y `snapshot_id` solo
    desempatan en tablas v1, donde la secuencia puede no venir.
    """
    def _int(value: Any) -> int:
        try:
            return int(value)
        except (TypeError, ValueError):
            return 0

    return (
        _int(getattr(snap, "sequence_number", None)),
        _int(getattr(snap, "timestamp_ms", None)),
        _int(getattr(snap, "snapshot_id", None)),
    )


def find_operation_snapshots(table: Any, operation_id: str) -> list[Any]:
    """TODOS los snapshots que lleva esta operación, en orden CRONOLÓGICO.

    Una operación no es siempre un snapshot. Un `replace` que conserva el linaje
    (commit_add_files con replace=True) publica DOS —el vaciado y el alta de
    ficheros— dentro de un ÚNICO commit atómico, así que su huella es un tramo,
    no un punto. Quien pregunta "¿qué publicó esta operación?" necesita el tramo
    entero: `ratify` mira el ÚLTIMO (el estado que quedó publicado) y
    `compensate` el PRIMERO (para llegar al padre, que es el estado ANTERIOR a
    la operación — no el intermedio).

    ⚠️ **Se ORDENA explícitamente; la posición en `metadata.snapshots` NO es
    fiable.** Medido contra Lakekeeper (2026-07-29): ocho llamadas idénticas
    devolvieron el array en dos órdenes distintos, así que "el último del array"
    tanto podía ser el alta (`total-records=4`) como el vaciado
    (`total-records=0`) — es decir, `ratify` podía informar de que una operación
    aterrizó CERO filas habiendo escrito cuatro. La fragilidad ya existía en el
    recorrido inverso anterior; solo era invisible mientras cada operación fuera
    un único snapshot.
    """
    snapshots = list(getattr(table.metadata, "snapshots", None) or [])
    found = [s for s in snapshots if _snapshot_operation_id(s) == operation_id]
    return sorted(found, key=_snapshot_order_key)


def find_operation_snapshot(table: Any, operation_id: str) -> Any | None:
    """El snapshot en que quedó ESTA operación, o None si no aterrizó.

    Es la primitiva de `ratify`: responde con autoridad —leyendo el catálogo, no la
    memoria del proceso— si una operación concreta llegó a commitear. Devuelve el
    ÚLTIMO de su tramo: el que refleja el estado publicado.
    """
    found = find_operation_snapshots(table, operation_id)
    return found[-1] if found else None


# ── Iceberg overwrite ─────────────────────────────────────────────────


@_serialized
def write_overwrite(
    catalog: Any,  # pyiceberg.catalog.Catalog
    namespace: str,
    dataset_id: str,
    arrow_table: pa.Table,
    arrow_schema: pa.Schema,
    operation_id: str | None = None,
) -> SyncResult:
    """Publish the table as a new snapshot (full overwrite)."""
    _ensure_namespace(catalog, namespace)
    identifier = resolve_existing_identifier(catalog, namespace, dataset_id) or native_table_identifier(namespace, dataset_id)

    if catalog.table_exists(identifier):
        table = catalog.load_table(identifier)
        table.overwrite(arrow_table, snapshot_properties=_op_props(operation_id))
    else:
        table = catalog.create_table(identifier, schema=arrow_schema)
        table.append(arrow_table, snapshot_properties=_op_props(operation_id))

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

# ── D-4 - LAS COLUMNAS DE IDENTIDAD RESERVADAS, RETIRADAS ─────────────
#
# Aqui se declaraban tres columnas que TODA tabla nativa llevaba delante:
#   __row_index (long, no nulo) - contador monotono; el cursor de paginacion keyset.
#   __row_id    (string, no nulo) - id por fila logica.
#   __created_at (timestamptz)   - metadata de fila.
#
# No eran columnas: eran el ESQUEMA DE IDENTIDAD de `dataset_rows` copiado a Parquet
# (row_index -> __row_index, id -> __row_id, created_at -> __created_at). Con ellas se
# copiaba tambien la semantica de paginacion de Postgres, su contador monotono y su
# forma de direccionar una fila. Retirados sus tres consumidores -la paginacion (P-1),
# la reserva de rangos (P-3) y el direccionamiento (P-2)- lo que quedaba era el disfraz.
#
# Una tabla nativa lleva ahora SOLO las columnas de negocio. Ver seccion 0 de
# docs/architecture/legacy-plane-removal.md.


def native_fields(fields: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Los campos de la tabla nativa. D-4: son EXACTAMENTE los de negocio — ya no se
    antepone ninguna columna de identidad. Se conserva la funcion como el chokepoint
    donde antes se anadian, para que un futuro anadido pase por un solo sitio."""
    return list(fields)


# ── Karma-friendly table layout (Fase 4 · step 1) ─────────────────────
# Creamos las tablas con un layout explicito para que cualquier motor que las lea
# pueda confiar en el pruning por fichero:
#   - target-file-size + parquet row-group-size acotados, para que un scan en frio lea
#     un conjunto de ficheros pequeno y podable.
# D-4 - Aqui se declaraba ademas `SortOrder ASC` sobre __row_index. Ver
# _create_native_table: esa declaracion es la que cerraba INSERT y UPDATE.
TARGET_FILE_SIZE_BYTES = int(
    os.environ.get("LAKEHOUSE_TARGET_FILE_SIZE_BYTES", str(256 * 1024 * 1024))
)
ROW_GROUP_SIZE_BYTES = int(
    os.environ.get("LAKEHOUSE_ROW_GROUP_SIZE_BYTES", str(128 * 1024 * 1024))
)

# ── Retención de snapshots (R·3) ──────────────────────────────────────
# Conservar el linaje (el `replace` no destructivo) tiene una factura MEDIDA: +2
# snapshots por operación. Sin una política, eso crece sin techo.
#
# La política se DECLARA en la tabla con las propiedades estándar de Iceberg, no
# en un fichero de configuración nuestro: así cualquier motor que compacte o
# recolecte (Spark, un GC de Lakekeeper, Karma el día que lo haga) honra la misma
# regla sin que nadie se la tenga que contar. ⚠️ pyiceberg **define** estas
# propiedades pero **no las aplica** —solo las muestra su CLI—, así que el que
# las ejecuta es `expire_native_snapshots`. La tabla declara; el job aplica.
#
# Por defecto 7 días Y un mínimo de 5 snapshots: el mínimo garantiza ventana de
# recuperación aunque el sync sea tan frecuente que todo sea "viejo".
SNAPSHOT_MAX_AGE_MS = int(
    os.environ.get("LAKEHOUSE_SNAPSHOT_MAX_AGE_MS", str(7 * 24 * 60 * 60 * 1000))
)
SNAPSHOT_MIN_TO_KEEP = int(os.environ.get("LAKEHOUSE_SNAPSHOT_MIN_TO_KEEP", "5"))

MAX_SNAPSHOT_AGE_MS_PROP = "history.expire.max-snapshot-age-ms"
MIN_SNAPSHOTS_TO_KEEP_PROP = "history.expire.min-snapshots-to-keep"

TABLE_WRITE_PROPERTIES: dict[str, str] = {
    "write.target-file-size-bytes": str(TARGET_FILE_SIZE_BYTES),
    "write.parquet.row-group-size-bytes": str(ROW_GROUP_SIZE_BYTES),
    MAX_SNAPSHOT_AGE_MS_PROP: str(SNAPSHOT_MAX_AGE_MS),
    MIN_SNAPSHOTS_TO_KEEP_PROP: str(SNAPSHOT_MIN_TO_KEEP),
    # G4 — commit-conflict retry. On an optimistic-concurrency conflict pyiceberg
    # retries ONLY the metadata commit (not the data write), driven by these table
    # properties. Declared explicitly (pyiceberg's default is num-retries=4) so it's
    # visible + tunable. A MANUAL retry loop is deliberately avoided — it can apply
    # changes partially (apache/iceberg#9227); the property-driven retry is the safe
    # path. Belt-and-braces behind G1/G3, which already serialize commits in-process;
    # this covers the multi-replica future and the RestCatalog cutover.
    "commit.retry.num-retries": "4",
    "commit.retry.min-wait-ms": "100",
    "commit.retry.max-wait-ms": "10000",
}


def _create_native_table(catalog: Any, identifier: str, arrow_schema: pa.Schema) -> Any:
    """Crea la tabla Iceberg con las propiedades de escritura (tamano acotado de fichero
    y row-group + reintento de commit). Chokepoint unico de creacion para los caminos
    snapshot / append / upsert, para que el layout no derive entre ellos.

    ══════════════════════════════════════════════════════════════════════════════
    D-4 - AQUI SE DECLARABA `SortOrder ASC` SOBRE `__row_index`, Y ESA LINEA ES LA QUE
    CERRABA LA MITAD DE LOS VERBOS.

    La cadena, documentada en la seccion 0 del entregable: la extension Iceberg de
    DuckDB rehusa escribir en tablas ORDENADAS -> toda tabla nativa declaraba SortOrder
    -> luego INSERT y UPDATE eran imposibles -> luego la puerta los rechazaba. Y el
    orden se declaraba para que el pruning por min/max de fichero sirviera al cursor
    keyset... que P-1 retiro.

    Sin identidad que ordenar no hay orden que declarar. La tabla se crea SIN SortOrder.
    ══════════════════════════════════════════════════════════════════════════════
    """
    return catalog.create_table(
        identifier, schema=arrow_schema, properties=TABLE_WRITE_PROPERTIES
    )


def _schema_matches(table: Any, arrow_schema: pa.Schema) -> bool:
    """True iff the existing Iceberg table's columns match the target schema by
    name and order. A Stage-0a mirror (business columns only) will NOT match the
    native schema (which leads with row_index) → triggers a recreate."""
    try:
        existing = list(table.schema().column_names)
    except Exception:  # noqa: BLE001 — any read failure → treat as mismatch
        return False
    return existing == list(arrow_schema.names)


def _schema_evolvable(table: Any, arrow_schema: pa.Schema) -> bool:
    """True sii `union_by_name` POR SÍ SOLO puede convertir el esquema de la tabla
    en el objetivo.

    `union_by_name` solo AÑADE lo que falta (y ensancha tipos): nunca borra ni
    reordena. Así que el esquema evolucionado iguala al objetivo exactamente
    cuando las columnas existentes son un PREFIJO de las del objetivo — el caso
    aditivo, que es el común. Cualquier otro (una columna eliminada, un reorden)
    no es expresable como evolución metadata-only aquí.
    """
    try:
        existing = list(table.schema().column_names)
    except Exception:  # noqa: BLE001 — esquema ilegible → no evolucionable
        return False
    target = list(arrow_schema.names)
    return len(existing) <= len(target) and target[: len(existing)] == existing


# ── `replace` que CONSERVA el linaje ──────────────────────────────────
# Históricamente `replace` hacía drop_table + create incondicional, y con ello
# destruía toda la historia de snapshots de la tabla: sin time-travel, sin
# auditoría, sin compensación posible, y con una ventana real de pérdida de datos
# (init dropea la tabla y si el stage/commit falla el dataset queda VACÍO).
#
# El motivo del drop —«un cambio de esquema exige re-snapshot»— es falso en
# Iceberg: la evolución de esquema es metadata-only. Ver
# docs/architecture/junction-replace-lineage.md.
#
# Interruptor de canary: mientras esté a 0 el comportamiento es el destructivo de
# siempre, byte por byte. A 1, `replace` conserva la tabla y publica el reemplazo
# como delete-all + add_files en UNA transacción (un solo commit atómico).
REPLACE_PRESERVES_HISTORY_ENV = "LAKEHOUSE_REPLACE_PRESERVES_HISTORY"


def replace_preserves_history() -> bool:
    """¿Conserva `replace` el linaje de la tabla? (canary, por defecto NO)."""
    return os.environ.get(REPLACE_PRESERVES_HISTORY_ENV, "0") == "1"


@_serialized
def write_snapshot(
    catalog: Any,  # pyiceberg.catalog.Catalog
    namespace: str,
    dataset_id: str,
    arrow_table: pa.Table,
    arrow_schema: pa.Schema,
    operation_id: str | None = None,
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
    identifier = resolve_existing_identifier(catalog, namespace, dataset_id) or native_table_identifier(namespace, dataset_id)

    recreated = False
    if catalog.table_exists(identifier):
        table = catalog.load_table(identifier)
        if not _schema_matches(table, arrow_schema):
            catalog.drop_table(identifier)
            table = _create_native_table(catalog, identifier, arrow_schema)
            recreated = True
    else:
        table = _create_native_table(catalog, identifier, arrow_schema)
        recreated = True

    # A just-created table is empty → append; an existing matching table → overwrite
    # (atomic replace). Both produce exactly one new snapshot.
    if recreated:
        table.append(arrow_table, snapshot_properties=_op_props(operation_id))
    else:
        table.overwrite(arrow_table, snapshot_properties=_op_props(operation_id))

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


@_serialized
def write_append(
    catalog: Any,  # pyiceberg.catalog.Catalog
    namespace: str,
    dataset_id: str,
    arrow_table: pa.Table,
    arrow_schema: pa.Schema,
    operation_id: str | None = None,
) -> SyncResult:
    """Stage 0c append write: add a batch to the dataset's iceberg-native table —
    the CDC change-stream (append-only changelog).

    D-4 - aqui se RE-ESTAMPABA `row_index` sobre el lote para continuar el total de
    la tabla, replicando el `MAX(row_index)+ord` del sink de Postgres. Sin columna de
    identidad no hay contador que continuar: el orden lo da el snapshot, no una
    columna nuestra. Ver docs/architecture/legacy-plane-removal.md."""
    _ensure_namespace(catalog, namespace)
    identifier = resolve_existing_identifier(catalog, namespace, dataset_id) or native_table_identifier(namespace, dataset_id)

    if catalog.table_exists(identifier):
        table = catalog.load_table(identifier)
        if not _schema_matches(table, arrow_schema):
            raise ValueError(
                f"schema mismatch for append on {identifier}: a schema change must re-snapshot"
            )
        offset = _snapshot_total_records(table.current_snapshot()) or 0
    else:
        table = _create_native_table(catalog, identifier, arrow_schema)
        offset = 0

    # D-4 - Aqui se re-estampaba el contador monotono sobre el lote antes de anexarlo.
    # Sin columna de identidad no hay contador que continuar. `offset` SI se conserva:
    # ya no sirve para estampar, pero sigue siendo "las filas que habia" y con eso se
    # calcula el total si el snapshot no lo resume.
    table.append(arrow_table, snapshot_properties=_op_props(operation_id))
    snapshot = table.current_snapshot()
    total = _snapshot_total_records(snapshot)
    return SyncResult(
        dataset_id=dataset_id,
        identifier=identifier,
        # total de la tabla tras el append; si el snapshot no lo resume, las que
        # habia mas las de este lote.
        rows=total if total is not None else (offset + arrow_table.num_rows),
        snapshot_id=snapshot.snapshot_id if snapshot else None,
        location=table.location(),
        size_bytes=arrow_table.nbytes,
    )


@_serialized
def write_upsert(
    catalog: Any,  # pyiceberg.catalog.Catalog
    namespace: str,
    dataset_id: str,
    arrow_table: pa.Table,
    arrow_schema: pa.Schema,
    primary_key: list[str],
    operation_id: str | None = None,
) -> SyncResult:
    """Stage 0c incremental write: merge a delta into the dataset's iceberg-native
    table by PRIMARY KEY — update matched rows, insert new ones, never delete
    absent (PyIceberg merge-on-read, table.upsert(join_cols=pk)).

    `arrow_table` is the DELTA (changed/new rows since the cursor), not the whole
    dataset. On first write (no table yet) it degrades to create+append. NB: the
    returned `rows` is the delta size, not the table total; the partial-write
    total-records assertion (used by the overwrite path) does NOT apply to upsert.

    ⚠️ ATRIBUCIÓN PARCIAL: la rama de PRIMERA ESCRITURA (create+append) sí marca el
    `operation_id` en el snapshot; la rama de MERGE **no puede** — `table.upsert()`
    de pyiceberg no acepta `snapshot_properties`. Un merge queda por tanto sin
    atribución: `ratify` no podrá confirmarlo contra el catálogo y tendrá que
    tratarlo como no-verificable. Es una limitación del motor, no una decisión.
    """
    if not primary_key:
        raise ValueError("upsert requires a non-empty primary_key (the dataset has no PK)")
    _ensure_namespace(catalog, namespace)
    identifier = resolve_existing_identifier(catalog, namespace, dataset_id) or native_table_identifier(namespace, dataset_id)

    if not catalog.table_exists(identifier):
        # Nothing to merge against yet — the delta IS the initial content.
        table = _create_native_table(catalog, identifier, arrow_schema)
        table.append(arrow_table, snapshot_properties=_op_props(operation_id))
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


# ── Chunked native ingest (Stage 0c · Fase 4 · step 2) ────────────────
# The RAM-bounded write path for MASSIVE (billion-row) ingestion. Unlike the
# single-shot write_snapshot/append/upsert above (which the PG-bound mirror still
# uses, and which materialize the whole dataset as one Arrow table), these stream:
# the orchestrator (ingest_service.run_lakehouse_ingest) flushes each row chunk to
# its OWN Parquet file on S3 — RAM bounded by chunk, not by dataset — then registers
# all chunk files in ONE Iceberg snapshot via table.add_files. Files carry a
# un rango de filas cada uno (asignado por el orquestador), asi que por fichero
# min/max stats keep the keyset read path's pruning intact.


def native_table_identifier(namespace: str, dataset_id: str) -> str:
    """The catalog identifier for a dataset's native table — the single formula the
    single-shot writers inline. Extracted so the chunked path can't drift from it."""
    return f"{namespace}.ds_{dataset_id.replace('-', '')}"


# The namespace every native table was born in, pre-D3 (the physical-namespace
# migration to {catalog.slug}.{schema.slug}, docs/architecture/warehouse-object-model.md).
# During D3 a table may live at its canonical namespace OR still at this legacy one —
# `datasets.iceberg_namespace` (PG) and the catalog can disagree across the rename
# window. Resolving over both keeps reads from 404-ing and single-shot writes from
# FORKING (creating a second table) during that window (D3.0).
LEGACY_NATIVE_NAMESPACE = "datasets"


def resolve_existing_identifier(catalog: Any, namespace: str, dataset_id: str) -> str | None:
    """The identifier where the dataset's native table ACTUALLY exists — the requested
    `namespace` if present, else the legacy namespace — or None if it exists at neither
    (a table to be created, which is then born at the requested namespace). D3-safe."""
    ident = native_table_identifier(namespace, dataset_id)
    if catalog.table_exists(ident):
        return ident
    # D3.0 fallback across the rename window. Retired (D3.2) WITHOUT a redeploy by
    # setting LAKEHOUSE_LEGACY_NAMESPACE_FALLBACK=0 once every table has been migrated
    # to its canonical namespace (scripts/migrate-warehouse-namespace.ts). Default on.
    fallback_on = os.environ.get("LAKEHOUSE_LEGACY_NAMESPACE_FALLBACK", "1") != "0"
    if fallback_on and namespace != LEGACY_NATIVE_NAMESPACE:
        legacy = native_table_identifier(LEGACY_NATIVE_NAMESPACE, dataset_id)
        if catalog.table_exists(legacy):
            return legacy
    return None


@_serialized
def open_or_create_native_table(
    catalog: Any, namespace: str, dataset_id: str, arrow_schema: pa.Schema, write_mode: str
) -> tuple[Any, int]:
    """Resolve the target table for a chunked write.

      - replace → KEEP the existing table (its snapshot history is the dataset's
        lineage) and let commit_add_files publish the replacement as delete-all +
        add_files in ONE transaction. offset 0. Con el canary apagado
        (replace_preserves_history() == False) sigue siendo drop + create fresh.
      - append  -> load the existing table (or create if absent).
      - upsert  -> load the existing table (or create if absent).

    A schema mismatch on append/upsert raises (a schema change must re-snapshot via a
    replace), mirroring the single-shot writers. On replace it is resolved by
    METADATA-ONLY evolution when the change is additive; solo un cambio de verdad
    incompatible cae a la rama destructiva, y entonces se registra como incidente
    —no como un `warn` que nadie lee— porque destruye historia.
    """
    _ensure_namespace(catalog, namespace)
    identifier = native_table_identifier(namespace, dataset_id)

    if write_mode == "replace":
        if not catalog.table_exists(identifier):
            return _create_native_table(catalog, identifier, arrow_schema), 0
        if not replace_preserves_history():
            catalog.drop_table(identifier)
            return _create_native_table(catalog, identifier, arrow_schema), 0

        table = catalog.load_table(identifier)
        if _schema_matches(table, arrow_schema):
            return table, 0

        if _schema_evolvable(table, arrow_schema):
            # Metadata-only: milisegundos sobre ids de columna estables, sin
            # reescribir un solo fichero de datos, sea cual sea el tamaño.
            with table.update_schema() as update:
                update.union_by_name(arrow_schema)
            table = catalog.load_table(identifier)
            if _schema_matches(table, arrow_schema):
                logger.info(
                    "lakehouse replace: schema evolved in place (no history lost)",
                    extra={"identifier": identifier, "dataset_id": dataset_id},
                )
                return table, 0

        logger.error(
            "lakehouse replace: INCOMPATIBLE schema change — dropping the table and "
            "DESTROYING its snapshot history (no time-travel, no compensation)",
            extra={
                "identifier": identifier,
                "dataset_id": dataset_id,
                "existing_columns": list(table.schema().column_names),
                "target_columns": list(arrow_schema.names),
            },
        )
        catalog.drop_table(identifier)
        return _create_native_table(catalog, identifier, arrow_schema), 0

    if not catalog.table_exists(identifier):
        return _create_native_table(catalog, identifier, arrow_schema), 0

    table = catalog.load_table(identifier)
    if not _schema_matches(table, arrow_schema):
        raise ValueError(
            f"schema mismatch for {write_mode} on {identifier}: a schema change must "
            f"re-snapshot (replace), not {write_mode}"
        )
    if write_mode == "append":
        offset = _snapshot_total_records(table.current_snapshot()) or 0
        return table, offset
    return table, 0  # upsert


# ── R·3 · aplicar la retención declarada ──────────────────────────────


def _policy_for(
    table: Any, max_age_override: int | None = None, min_keep_override: int | None = None
) -> tuple[int, int, str]:
    """(max_age_ms, min_to_keep, origen) de la política de ESTA tabla.

    Orden de precedencia: **override explícito del operador** > lo declarado en la
    tabla > el default de entorno (que solo cubre las tablas nacidas antes de que
    la política existiera). Se devuelve el origen para que el reporte diga de dónde
    salió el número en vez de dejarlo a la fe.

    El override no es un bypass: es lo que hace operable un barrido puntual —
    «retira todo lo anterior a X en esta tabla» tras un incidente— y es el mismo
    parámetro que expone cualquier `expire_snapshots(older_than => …)`. Su
    contención es que el endpoint nace en `dry_run`.
    """
    props = getattr(table, "properties", None) or {}

    def _read(key: str, fallback: int) -> tuple[int, bool]:
        raw = props.get(key)
        try:
            value = int(raw)  # type: ignore[arg-type]
        except (TypeError, ValueError):
            return fallback, False
        return (value, True) if value > 0 else (fallback, False)

    max_age, from_table_age = _read(MAX_SNAPSHOT_AGE_MS_PROP, SNAPSHOT_MAX_AGE_MS)
    min_keep, from_table_min = _read(MIN_SNAPSHOTS_TO_KEEP_PROP, SNAPSHOT_MIN_TO_KEEP)
    if max_age_override is not None:
        max_age = max_age_override
    if min_keep_override is not None:
        min_keep = min_keep_override
    if max_age_override is not None or min_keep_override is not None:
        return max_age, min_keep, "override"
    origin = "table" if (from_table_age and from_table_min) else "default"
    return max_age, min_keep, origin


@_serialized
def expire_native_snapshots(
    table: Any,
    identifier: str,
    now_ms: int,
    dry_run: bool = False,
    max_age_override: int | None = None,
    min_keep_override: int | None = None,
) -> dict[str, Any]:
    """Expira los snapshots que la política de la tabla ya no exige conservar.

    Dos diales, y se aplica el MÁS CONSERVADOR de los dos: un snapshot solo cae si
    es más viejo que `max-snapshot-age-ms` **y** no está entre los
    `min-snapshots-to-keep` más recientes. El mínimo existe justamente para el caso
    que nos ocupa: con un full sync frecuente, TODO es viejo enseguida y solo por
    edad se vaciaría la ventana de recuperación entera.

    Nunca toca lo protegido: pyiceberg excluye las cabezas de rama y los snapshots
    **con tag**, que es exactamente lo que `compensate` fija — así que la promesa
    de que un estado compensado «sobrevive a la expiración» se sostiene, y no por
    convención sino porque el motor lo impide.

    ⚠️ **Esto NO recupera almacenamiento.** En pyiceberg 0.11.1 expirar es
    metadata-only (`RemoveSnapshotsUpdate` quita los snapshots de la lista, del log
    y de los refs, y no borra un solo fichero). Lo que acota es la ventana
    recuperable y el tamaño de `metadata.json`. Los ficheros de datos que ya no
    referencia nadie siguen en R2 hasta que algo los recoja — ver
    docs/architecture/junction-replace-lineage.md §7.
    """
    max_age_ms, min_to_keep, origin = _policy_for(table, max_age_override, min_keep_override)

    snapshots = sorted(
        list(getattr(table.metadata, "snapshots", None) or []), key=_snapshot_order_key
    )
    refs = getattr(table.metadata, "refs", None) or {}
    protected = {getattr(ref, "snapshot_id", None) for ref in refs.values()}
    # Los `min_to_keep` más recientes se conservan por política, tengan la edad
    # que tengan.
    recent = {s.snapshot_id for s in snapshots[-min_to_keep:]} if min_to_keep > 0 else set()
    cutoff_ms = now_ms - max_age_ms

    expirable = [
        s.snapshot_id
        for s in snapshots
        if getattr(s, "timestamp_ms", 0) < cutoff_ms
        and s.snapshot_id not in protected
        and s.snapshot_id not in recent
    ]

    report: dict[str, Any] = {
        "identifier": identifier,
        "dry_run": dry_run,
        "policy": {
            "max_snapshot_age_ms": max_age_ms,
            "min_snapshots_to_keep": min_to_keep,
            "source": origin,
        },
        "snapshots_before": len(snapshots),
        "expired": expirable,
        "expired_count": len(expirable),
        # Cuántos se salvan por cada motivo — sin esto, "no expiró nada" es
        # indistinguible de "el job no hizo nada".
        "kept_recent": len(recent),
        "kept_pinned_by_ref": len([s for s in snapshots if s.snapshot_id in protected]),
    }

    if not expirable or dry_run:
        report["snapshots_after"] = len(snapshots)
        return report

    table.maintenance.expire_snapshots().by_ids(expirable).commit()
    report["snapshots_after"] = len(list(getattr(table.metadata, "snapshots", None) or []))
    return report


def write_parquet_chunk(table: Any, arrow_chunk: pa.Table) -> tuple[str, int]:
    """Write ONE chunk as a Parquet data file under the table's own data location,
    using the table's FileIO (so it reuses the catalog's S3 config — path-style +
    the checksum workaround). Returns (path, in_memory_bytes). The file is NOT yet
    part of the table; the caller registers it via commit_add_files.
    """
    path = f"{table.location().rstrip('/')}/data/{uuid.uuid4().hex}.parquet"
    out = table.io.new_output(path)
    with out.create(overwrite=True) as stream:
        pq.write_table(arrow_chunk, stream)
    return path, arrow_chunk.nbytes


@_serialized
def commit_add_files(
    table: Any,
    paths: list[str],
    dataset_id: str,
    identifier: str,
    expected_total: int,
    size_bytes: int,
    operation_id: str | None = None,
    replace: bool = False,
) -> SyncResult:
    """Register all chunk Parquet files in ONE snapshot (table.add_files).

    NB (CI-validation item): the chunk files are written with plain PyArrow, so they
    carry NO Iceberg field-ids — add_files maps them to the table schema BY NAME via
    the table's name mapping. Column names match by construction (same arrow_schema
    used to create the table and to write the chunks).

    Con `replace=True` la tabla NO llega vacía (open_or_create la conservó), así que
    el reemplazo se publica como **delete-all + add_files dentro de UNA
    `Transaction`**: dos snapshots, un único commit. La atomicidad no se pierde —
    `Transaction` acumula los updates y emite un solo `commit_table`, es decir un
    solo CAS sobre `metadata.json`. Es exactamente el mecanismo que `table.overwrite()`
    ya usa en producción (pyiceberg implementa `overwrite` como delete + append en
    una transacción), solo que tomando los ficheros ya staged en vez de un Arrow en
    memoria.

    Partial-write defense: the snapshot's own total-records must equal expected_total
    (rows we streamed, offset-adjusted by the caller). A mismatch fails the publish so
    the caller retries — the native sink is fail-loud (no PG fallback).
    """
    # El `operation_id` va DENTRO de este commit: es lo que permitirá después
    # preguntarle al catálogo "¿aterrizó la MÍA?" aunque el proceso muera aquí. Se
    # marcan AMBOS snapshots del reemplazo porque los dos son huella de la misma
    # operación; find_operation_snapshot devuelve el último (el publicado) y
    # find_operation_snapshots el tramo entero.
    props = _op_props(operation_id)

    if replace:
        from pyiceberg.expressions import AlwaysTrue

        with table.transaction() as tx:
            # Sobre una tabla recién creada esto no afecta a ningún fichero y
            # pyiceberg NO produce snapshot (_DeleteFiles._commit devuelve vacío),
            # así que el primer write de un dataset sigue dejando UNO solo.
            tx.delete(delete_filter=AlwaysTrue(), snapshot_properties=props)
            if paths:
                # check_duplicate_files lee TODOS los manifests de la tabla para
                # buscar colisiones. Con drop+create la tabla estaba vacía y era
                # gratis; conservándola sería un escaneo completo antes de cada
                # full sync. Es innecesario: cada chunk se escribe con un uuid4
                # bajo el data/ de la propia tabla (write_parquet_chunk), así que
                # una colisión de ruta no es posible.
                tx.add_files(
                    file_paths=paths, snapshot_properties=props, check_duplicate_files=False
                )
    elif paths:
        table.add_files(file_paths=paths, snapshot_properties=props)

    snapshot = table.current_snapshot()
    if expected_total > 0 and snapshot is None:
        raise ValueError(
            f"add_files produced no snapshot for {identifier} despite {expected_total} rows"
        )
    recorded = _snapshot_total_records(snapshot)
    if recorded is not None and recorded != expected_total:
        raise ValueError(
            f"partial add_files for {identifier}: expected {expected_total} rows but "
            f"snapshot {snapshot.snapshot_id} recorded {recorded}"
        )

    return SyncResult(
        dataset_id=dataset_id,
        identifier=identifier,
        rows=recorded if recorded is not None else expected_total,
        snapshot_id=snapshot.snapshot_id if snapshot else None,
        location=table.location(),
        size_bytes=size_bytes,
    )


def _ns_tuple(namespace: str) -> tuple[str, ...]:
    """Split a (possibly multi-level) dotted namespace into its tuple parts.

    "datasets" -> ("datasets",);  "main.ventas" -> ("main", "ventas").
    """
    return tuple(p for p in namespace.split(".") if p)


def _ensure_namespace(catalog: Any, namespace: str) -> None:
    """Create a (possibly multi-level) namespace, parent-first and idempotent.

    Lakekeeper/pyiceberg require each level to exist before a child, so for
    "main.ventas" we create ("main",) then ("main","ventas"). Single-level
    ("datasets",) is unchanged in behaviour.
    """
    parts = _ns_tuple(namespace)
    for i in range(1, len(parts) + 1):
        try:
            catalog.create_namespace(parts[:i])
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


@_serialized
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
    catalog_type = config.get("type", "rest")
    # ⚠️ La credencial ENTRA en la clave. Sin esto, un catalogo cacheado
    # conservaria una credencial temporal ya caducada y las escrituras
    # empezarian a fallar con `SignatureDoesNotMatch` sin que nada hubiera
    # cambiado — el peor sintoma posible: intermitente y sin causa aparente.
    _cred_fp = config.get("s3.session-token", "")[-16:]
    cache_key = f"{catalog_type}|{config['uri']}|{config['warehouse']}|{_cred_fp}"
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
    # botocore), sidestepping the botocore>=1.36 aws-chunked checksum the object-store
    # gateway rejects on PutObject AND DeleteObjects; it defaults to path-style for
    # custom endpoints. This is the DEFAULT for 'sql' and for metadata-only 'rest'.
    #
    # VENDING (H1): the old "access-delegation blocked" note was a SUPABASE-era
    # conclusion (Supabase lacks STS). The warehouse is on R2 now, and Lakekeeper's
    # `cloudflare-r2` credential type vends short-lived, prefix-scoped R2 creds — so
    # vended-credentials ARE viable on R2. Gated by LAKEHOUSE_REST_VENDING=1 (default
    # off = metadata-only client FileIO). See docs/architecture/warehouse-open-catalog.md.
    s3_props = {
        "s3.endpoint": config["s3.endpoint"],
        "s3.access-key-id": config["s3.access-key-id"],
        "s3.secret-access-key": config["s3.secret-access-key"],
        "s3.region": config.get("s3.region", "us-east-1"),
        "py-io-impl": "pyiceberg.io.pyarrow.PyArrowFileIO",
    }
    # P4-bis · F3 · EL TOKEN DE SESION, sin el cual una credencial temporal NO VALE.
    #
    # ⚠️ Esta lista es una LISTA BLANCA, y por eso hubo que tocarla: la credencial
    # acuñada llegaba entera a `config` y aquí se quedaba fuera, porque nadie la
    # había declarado. El síntoma fue `SIGNATURE_DOES_NOT_MATCH` en
    # `CreateMultipartUpload` — un error que apunta a la firma y hace pensar en un
    # secreto equivocado, cuando lo que faltaba era el tercer campo.
    #
    # Medido el 2026-08-05, con la credencial ya acotada al prefijo correcto.
    if config.get("s3.session-token"):
        s3_props["s3.session-token"] = config["s3.session-token"]

    catalog: Any
    if catalog_type == "rest":
        # Lakekeeper Iceberg REST catalog. config['uri'] is the HTTPS Lakekeeper
        # /catalog endpoint (NOT a Postgres DSN).
        from pyiceberg.catalog.rest import RestCatalog

        props = {"uri": config["uri"], "warehouse": config["warehouse"]}
        if config.get("rest_vending") == "1":
            # ⚠️ vended-credentials NO funciona sobre R2 (verificado en vivo 2026-07-09):
            # Lakekeeper vende temp-creds R2 que R2 rechaza — los WRITES fallan en
            # CreateMultipartUpload y las READS en HeadObject (HTTP 400). Causa: la
            # temp-cred de R2 no concede multipart (lakekeeper#1630; la Temp-Credentials
            # API de R2 aún no soporta `actions`), y los overrides de cliente son INERTES
            # (el config del catálogo manda). La ruta SOTA para R2 = REMOTE-SIGNING
            # (Lakekeeper firma cada request con creds plenas; requiere FsspecFileIO +
            # s3.signer) — DIFERIDO. Mantener LAKEHOUSE_REST_VENDING=0. Ver docs/INFRA.md.
            props["header.X-Iceberg-Access-Delegation"] = "vended-credentials"
        else:
            # Metadata-only: Lakekeeper governs the catalog; FileIO stays client PyArrow.
            props["s3.force-virtual-addressing"] = "false"
            props.update(s3_props)
        for cfg_key in ("token", "credential", "oauth2-server-uri", "scope"):
            if config.get(cfg_key):
                props[cfg_key] = config[cfg_key]
        catalog = RestCatalog("lakehouse", **props)
    elif catalog_type == "sql":
        # SqlCatalog — LEGACY (retirado como modo de runtime, P2.5). Prod corre
        # 'rest' (Lakekeeper). Esta rama solo la mantiene viva el tool de adopción
        # one-shot (register_service / scripts/register_tables), que fuerza
        # type='sql' para leer el catálogo ORIGEN durante la ventana de coexistencia.
        # NO es un modo de runtime; se elimina al desmantelar el Postgres
        # iceberg_catalog. Ver docs/INFRA.md.
        from pyiceberg.catalog.sql import SqlCatalog

        props = {"uri": config["uri"], "warehouse": config["warehouse"], **s3_props}
        catalog = SqlCatalog("lakehouse", **props)
    else:
        raise RuntimeError(
            f"LAKEHOUSE_CATALOG_TYPE desconocido: {catalog_type!r} (esperado 'rest' | 'sql')"
        )
    if use_cache:
        _catalog_cache[cache_key] = catalog
    return catalog


def catalog_config_from_env(
    warehouse: str | None = None,
    credential: dict[str, str] | None = None,
) -> dict[str, str]:
    """Read the lakehouse catalog + S3 config from the service environment.

    ── P3 · `warehouse` — EL ESPACIO DE LA ORGANIZACIÓN ───────────────────────
    Cuando el llamante pasa un `warehouse`, MANDA sobre el del entorno. Es lo que
    permite que una tabla nazca dentro del prefijo de su organización en vez de
    en el espacio compartido: el inquilino se resuelve en Carbon —que es quien lo
    sabe— y viaja en la petición, en vez de volver a deducirse aquí.

    Es deliberado que sea un parámetro y no otra variable de entorno: una
    variable haría del escritor un proceso de UN inquilino, y habría que
    desplegar uno por organización. Ver docs/architecture/storage-tenancy-approach.md §6·P3.

    ⚠️ El caché de catálogos ya lleva el warehouse en su clave
    (`cache_key`), así que servir a varios inquilinos NO devuelve el catálogo del
    anterior. Esa línea era una coincidencia afortunada; ahora es portante.

    LAKEHOUSE_CATALOG_TYPE selects the catalog ('sql' default | 'rest'):
      - sql:  LAKEHOUSE_CATALOG_URI = the writable iceberg_catalog Postgres DSN
              (session pooler; the read-only ml_runner_reader can't own the tables).
      - rest: LAKEHOUSE_CATALOG_URI = the HTTPS Lakekeeper /catalog endpoint, plus
              optional LAKEHOUSE_CATALOG_TOKEN / _CREDENTIAL / _OAUTH2_SERVER_URI /
              _SCOPE for auth. The S3_* vars stay required — the P3 first cut is
              METADATA-ONLY REST, so FileIO is still client-configured PyArrow.
    """
    catalog_type = os.environ.get("LAKEHOUSE_CATALOG_TYPE", "rest").lower()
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
        # H1 · vending gate (default off = metadata-only client FileIO). Set to "1" once
        # Lakekeeper is configured with a `cloudflare-r2` credential to vend R2 creds.
        config["rest_vending"] = os.environ.get("LAKEHOUSE_REST_VENDING", "0")
        for env_key, prop in (
            ("LAKEHOUSE_CATALOG_TOKEN", "token"),
            ("LAKEHOUSE_CATALOG_CREDENTIAL", "credential"),
            ("LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI", "oauth2-server-uri"),
            ("LAKEHOUSE_CATALOG_SCOPE", "scope"),
        ):
            val = os.environ.get(env_key)
            if val:
                config[prop] = val

    # P3 · El warehouse del LLAMANTE gana, y se aplica el ULTIMO a proposito: si
    # se aplicara antes, la rama `rest` lo pisaria con el del entorno y el fallo
    # seria SILENCIOSO — la tabla naceria en el espacio compartido y todo
    # parecería correcto.
    if warehouse:
        config["warehouse"] = warehouse

    # P4-bis · F3 · La credencial ACUNADA gana sobre la del entorno.
    #
    # Va tambien la ultima, y por el mismo motivo que el warehouse: cualquier
    # rama de arriba que escriba `s3.*` la pisaria y el fallo seria SILENCIOSO
    # — se escribiria con la llave de bucket entero y todo parecería correcto.
    #
    # `s3.session-token` es la pieza que hace que la credencial temporal valga:
    # sin ella, el par clave/secreto da `SignatureDoesNotMatch`.
    if credential:
        config.update(credential)
    return config


def catalog_mode_report() -> dict[str, Any]:
    """Non-secret summary of the ACTIVE lakehouse catalog mode.

    The single source of truth for "what catalog does this runtime actually use".
    Reads the same env as catalog_config_from_env() but returns only NON-SECRET
    facts (hosts, names, booleans) — never keys, secrets or full DSNs. One call
    (GET /lakehouse/config) answers sql-vs-rest, which Lakekeeper, warehouse,
    vending on/off and auth mode, so nobody has to read the Railway dashboard or
    guess from repo defaults. See docs/INFRA.md.
    """
    from urllib.parse import urlparse

    def _host(url: str | None) -> str | None:
        if not url:
            return None
        try:
            return urlparse(url).netloc or None
        except Exception:  # noqa: BLE001
            return None

    try:
        from importlib.metadata import version as _pkg_version

        pyiceberg_version: str | None = _pkg_version("pyiceberg")
    except Exception:  # noqa: BLE001 — nunca romper el reporte por esto
        pyiceberg_version = None

    catalog_type = os.environ.get("LAKEHOUSE_CATALOG_TYPE", "rest").lower()
    report: dict[str, Any] = {
        "catalog_type": catalog_type,
        # requirements.txt pinea un RANGO (>=0.8,<1.0), así que la versión real la
        # decide el build. Las garantías del writer (snapshot_properties, delete +
        # add_files en una Transaction) son específicas de versión: se mide, no se
        # supone.
        "pyiceberg_version": pyiceberg_version,
        "replace_preserves_history": replace_preserves_history(),
        "warehouse": os.environ.get("LAKEHOUSE_WAREHOUSE"),
        "namespace": os.environ.get("LAKEHOUSE_NAMESPACE"),
        "legacy_namespace_fallback": os.environ.get("LAKEHOUSE_LEGACY_NAMESPACE_FALLBACK"),
        "s3_endpoint_host": _host(os.environ.get("LAKEHOUSE_S3_ENDPOINT")),
    }
    if catalog_type == "rest":
        report["rest_uri_host"] = _host(os.environ.get("LAKEHOUSE_REST_URI"))
        report["rest_warehouse"] = os.environ.get("LAKEHOUSE_REST_WAREHOUSE")
        report["vending"] = os.environ.get("LAKEHOUSE_REST_VENDING", "0") == "1"
        if os.environ.get("LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI"):
            report["auth"] = "oidc"
            report["oauth2_server_host"] = _host(
                os.environ.get("LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI")
            )
        elif os.environ.get("LAKEHOUSE_CATALOG_TOKEN"):
            report["auth"] = "token"
        else:
            report["auth"] = "none"
    else:
        uri = os.environ.get("LAKEHOUSE_CATALOG_URI", "")
        report["catalog_uri_scheme"] = uri.split("://", 1)[0] if "://" in uri else None
    return report
