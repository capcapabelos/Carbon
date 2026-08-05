"""El router del lakehouse: ingesta, lectura, agregación y las operaciones de tabla.

Este servicio es un EJECUTOR TONTO: no sabe nada de `BASE_TYPES`. Quien resuelve
BASE_TYPE → tipo Iceberg es Node (`lib/types/iceberg-types.ts`, la única fuente de
verdad) y manda aquí el esquema ya resuelto.

D·1c · aquí se anunciaba `POST /lakehouse/sync`, que publicaba un dataset como
snapshot Iceberg a petición del `iceberg-sync-worker` de Node. **Los dos se han
borrado**: eran el ESPEJO que copiaba el plano de datos de Postgres al lakehouse, y
sin plano que copiar no hay espejo. Ver docs/architecture/legacy-plane-removal.md.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import time
import weakref
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from ..auth import require_token
from ..config import get_settings
from ..lakehouse.bench_service import run_bench
from ..lakehouse.checksum_service import compute_checksum
from ..lakehouse.health import check_health
from ..lakehouse.parquet_source import iceberg_fields, inspect_parquet, rows_from_parquet
from ..lakehouse.ingest_service import (
    commit_lakehouse_files,
    init_native_table,
    run_lakehouse_ingest,
    stage_lakehouse_parquet,
)
from ..lakehouse.register_service import register_all
from ..lakehouse.namespace_migration_service import migrate_native_namespace
from ..lakehouse.read_service import (
    aggregate_distinct_values,
    ndjson_lines,
    read_dataset_arrow,
    table_to_ipc,
)
from ..lakehouse.verify_service import verify_datasets
from ..pg import AsyncPgClient

logger = logging.getLogger(__name__)

router = APIRouter()


# G3 — per-dataset ingest serialization. Two concurrent ingests to the SAME dataset
# (e.g. a manual "Run now" full_sync overlapping a scheduled incremental) would race:
# `replace` does drop+recreate, so an interleaving can drop the table another ingest is
# mid-committing to. G1's catalog lock keeps each metadata op session-safe but does NOT
# make a whole ingest atomic — so we hold ONE async lock per dataset_id across the
# entire ingest (open → chunk flush → commit). WeakValueDictionary: an entry lives only
# while some request holds the lock, so idle datasets don't accumulate. Distinct-dataset
# ingests never contend here — the common case is lock-free.
_dataset_ingest_locks: "weakref.WeakValueDictionary[str, asyncio.Lock]" = (
    weakref.WeakValueDictionary()
)


@asynccontextmanager
async def _dataset_ingest_lock(dataset_id: str) -> AsyncIterator[None]:
    """Serialize concurrent ingests targeting the same dataset (G3)."""
    lock = _dataset_ingest_locks.get(dataset_id)
    if lock is None:
        # No await between get and set → atomic in the single-threaded event loop, so
        # two requests for a new dataset_id can't create competing locks.
        lock = asyncio.Lock()
        _dataset_ingest_locks[dataset_id] = lock
    async with lock:
        yield


@asynccontextmanager
async def _ingest_admission(request: Request) -> AsyncIterator[None]:
    """G2 admission control for /lakehouse/ingest: acquire one slot of the process
    ingest semaphore (bounding concurrent ingests → peak RAM) or return 503 after
    ``ingest_acquire_timeout_s`` so the Node worker retries with backoff. A no-op when
    the semaphore isn't wired (e.g. tests that don't run the lifespan)."""
    semaphore = getattr(request.app.state, "ingest_semaphore", None)
    if semaphore is None:
        yield
        return
    try:
        await asyncio.wait_for(
            semaphore.acquire(), timeout=get_settings().ingest_acquire_timeout_s
        )
    except asyncio.TimeoutError:
        raise HTTPException(
            status_code=503,
            detail="ingest_admission_timeout: too many concurrent ingests, retry with backoff",
        )
    try:
        yield
    finally:
        semaphore.release()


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


# D-4 - La ruta POST /lakehouse/sync se ha BORRADO con el espejo. Leia dataset_rows
# de Postgres y publicaba un snapshot Iceberg; su unico llamante era el sync-worker,
# eliminado en D-1c. Ver docs/architecture/legacy-plane-removal.md.


async def _aiter_ndjson(byte_stream: AsyncIterator[bytes]) -> AsyncIterator[str]:
    """Yield complete NDJSON lines from a chunked byte stream (lines may straddle
    chunk boundaries). Trailing bytes without a newline are yielded last.

    NB: este helper es COMPARTIDO — lo usa `/lakehouse/ingest`, no sólo la ruta del
    espejo que vivia justo debajo. Al borrar `/lakehouse/sync` se fue con ella y
    dejo a `/lakehouse/ingest` llamando a un nombre inexistente: Python no falla al
    importar por eso —el nombre se resuelve en ejecucion—, asi que el modulo cargaba,
    el servicio arrancaba sano, y la escritura nativa devolvia un 500 sin `detail`
    (el `NameError` sube por encima del try/except del handler y lo sirve Starlette).
    """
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
    # P3 · El espacio de la organizacion. Lo resuelve Carbon —que es quien sabe de
    # quien es la peticion— y viaja aqui. Ausente = el warehouse del entorno, que
    # es el compartido: asi entra sin romper a quien todavia no tiene el suyo.
    warehouse = meta.get("warehouse") or None
    write_mode = meta.get("write_mode", "replace")
    primary_key = meta.get("primary_key") or None
    # JOP: viaja al snapshot_properties del commit → hace respondible
    # "¿aterrizó la MÍA?" vía /lakehouse/operation-status.
    operation_id = meta.get("operation_id") or None

    async def _rows() -> AsyncIterator[dict]:
        async for line in line_iter:
            if line.strip():
                yield json.loads(line)

    # G3 (serialize same-dataset ingests) OUTER of G2 (bound concurrency + peak RAM) so
    # a same-dataset waiter blocks WITHOUT holding an admission slot. Blocking chunk
    # work runs on the dedicated ingest executor.
    executor = getattr(request.app.state, "ingest_executor", None)
    async with _dataset_ingest_lock(dataset_id), _ingest_admission(request):
        try:
            result = await run_lakehouse_ingest(
                namespace, dataset_id, fields, _rows(), write_mode, primary_key,
                executor=executor, operation_id=operation_id, warehouse=warehouse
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


# ── Dataspaces landing (Fase 4) — fuente "Parquet ya en R2" ─────────────────
# Hermana de /lakehouse/sync (fuente Postgres): reutiliza run_lakehouse_ingest
# (identidad + chunking + add_files + commit + catálogo). NO es un stack nuevo.

@router.post("/lakehouse/inspect-parquet", dependencies=[Depends(require_token)])
async def post_lakehouse_inspect_parquet(request: Request) -> dict:
    """Inspecciona un Parquet de R2 → {fields (BASE), iceberg_fields, row_count}.
    Lo usa el landing Node para crear el dataset + alimentar el control plane."""
    body = await request.json()
    source_path = body.get("source_path")
    if not source_path:
        raise HTTPException(status_code=400, detail="source_path required")
    try:
        return inspect_parquet(source_path)
    except Exception as err:  # noqa: BLE001
        logger.exception("inspect-parquet failed", extra={"source_path": source_path})
        raise HTTPException(status_code=500, detail=f"inspect_parquet_failed: {err}") from err


@router.post("/lakehouse/ingest-parquet", dependencies=[Depends(require_token)])
async def post_lakehouse_ingest_parquet(request: Request) -> dict:
    """Registra un Parquet YA en R2 como snapshot Iceberg NATIVO (con identidad),
    reutilizando run_lakehouse_ingest (el mismo writer de /ingest). La fuente de
    filas es el Parquet en vez de NDJSON/Postgres.
    Body: {dataset_id, source_path, namespace?, write_mode?, schema?(iceberg fields)}."""
    body = await request.json()
    dataset_id = body.get("dataset_id")
    source_path = body.get("source_path")
    if not dataset_id or not source_path:
        raise HTTPException(status_code=400, detail="dataset_id + source_path required")
    namespace = body.get("namespace", "datasets")
    write_mode = body.get("write_mode", "replace")
    fields = body.get("schema") or iceberg_fields(source_path)

    executor = getattr(request.app.state, "ingest_executor", None)
    async with _dataset_ingest_lock(dataset_id), _ingest_admission(request):
        try:
            result = await run_lakehouse_ingest(
                namespace, dataset_id, fields, rows_from_parquet(source_path), write_mode, None, executor=executor
            )
        except ValueError as err:
            raise HTTPException(status_code=400, detail=str(err)) from err
        except Exception as err:  # noqa: BLE001
            logger.exception("ingest-parquet failed", extra={"dataset_id": dataset_id})
            raise HTTPException(status_code=500, detail=f"ingest_parquet_failed: {err}") from err

    return {
        "identifier": result.identifier,
        "rows": result.rows,
        "snapshot_id": result.snapshot_id,
        "location": result.location,
        "size_bytes": result.size_bytes,
    }


# ── Fan-out endpoints (Fase 5) ──────────────────────────────────────────────
#
# A single logical full_sync is parallelized across N partition workers:
#   1. /lakehouse/table/init — the coordinator creates the fresh table ONCE.
#   2. /lakehouse/stage       — N workers stream their partition's rows to Parquet on R2
#      concurrently, each with a RESERVED __row_index base (no commit).
#   3. /lakehouse/commit      — the coordinator registers EVERY file in one add_files
#      snapshot.
# Cross-request atomicity (one flow per dataset, abort/retry, orphan GC) is the
# coordinator's job (Node side, later phase) — these endpoints are the executors.


class LakehouseInitRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    dataset_id: str
    namespace: str = "datasets"
    columns: list[LakehouseField] = Field(alias="schema", min_length=1)
    write_mode: Literal["replace", "append"] = "replace"


class LakehouseInitResponse(BaseModel):
    identifier: str
    location: str
    # Filas que la tabla YA tenía (0 en replace, el total actual en append). Es un
    # CONTEO para el `expected_total` del commit — P·3 le quitó el segundo trabajo de
    # ser la base de `__row_index`, y con él el nombre `start_offset`.
    existing_rows: int


class LakehouseCommitRequest(BaseModel):
    dataset_id: str
    namespace: str = "datasets"
    paths: list[str]
    # Expected table total-records AFTER this commit (start offset + all staged rows).
    expected_total: int
    size_bytes: int = 0
    # Vaciar la tabla DENTRO de este mismo commit (el reemplazo que conserva el
    # linaje). Por defecto False: el init y el commit son peticiones distintas, y
    # si el coordinador no pide el borrado no se borra nada.
    replace: bool = False
    # La marca de procedencia del ledger (JOP). Sin ella este commit no es
    # atribuible y `ratify` no puede confirmarlo.
    operation_id: str | None = None


@router.post(
    "/lakehouse/table/init",
    dependencies=[Depends(require_token)],
    response_model=LakehouseInitResponse,
)
async def post_lakehouse_table_init(
    body: LakehouseInitRequest, request: Request
) -> LakehouseInitResponse:
    """Create the iceberg-native table ONCE before fanning out. replace = conservar la
    tabla (el vaciado viaja en el commit) o, con el canary apagado, drop+create fresh;
    append = load existing. Returns the table location + base __row_index. The
    coordinator MUST call this exactly once before any /lakehouse/stage."""
    executor = getattr(request.app.state, "ingest_executor", None)
    fields = [c.model_dump() for c in body.columns]
    try:
        res = await init_native_table(
            body.namespace, body.dataset_id, fields, body.write_mode, executor=executor
        )
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err)) from err
    except Exception as err:  # noqa: BLE001 — clean 500 to the caller
        logger.exception("lakehouse table init failed", extra={"dataset_id": body.dataset_id})
        raise HTTPException(status_code=500, detail=f"lakehouse_init_failed: {err}") from err
    return LakehouseInitResponse(
        identifier=res.identifier, location=res.location, existing_rows=res.existing_rows
    )


@router.post("/lakehouse/stage", dependencies=[Depends(require_token)])
async def post_lakehouse_stage(request: Request) -> dict:
    """Stage ONE partition's rows as Parquet files on R2 — NO commit. Body is NDJSON:
    the FIRST line is meta {dataset_id, namespace?, schema}, then one row per line.
    Returns {paths, rows, size_bytes}.

    P·3 · meta no longer carries `row_index_base`: the reserved-range protocol that made
    __row_index unique across concurrent partitions is gone with the keyset that
    justified it. See docs/architecture/legacy-plane-removal.md §P·3.

    Goes through G2 admission (bounds peak RAM) but deliberately NOT the per-dataset G3
    lock that /lakehouse/ingest holds: N partitions of the SAME dataset must stage
    CONCURRENTLY (that is the fan-out). Safe because init already created the table and
    stage mutates no catalog metadata (it only PUTs uniquely-named data files)."""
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

    async def _rows() -> AsyncIterator[dict]:
        async for line in line_iter:
            if line.strip():
                yield json.loads(line)

    executor = getattr(request.app.state, "ingest_executor", None)
    async with _ingest_admission(request):
        try:
            res = await stage_lakehouse_parquet(
                namespace, dataset_id, fields, _rows(), executor=executor,
            )
        except ValueError as err:
            raise HTTPException(status_code=400, detail=str(err)) from err
        except Exception as err:  # noqa: BLE001 — clean 500 to the caller
            logger.exception("lakehouse stage failed", extra={"dataset_id": dataset_id})
            raise HTTPException(status_code=500, detail=f"lakehouse_stage_failed: {err}") from err

    return {"paths": res.paths, "rows": res.rows, "size_bytes": res.size_bytes}


@router.post(
    "/lakehouse/commit",
    dependencies=[Depends(require_token)],
    response_model=LakehouseSyncResponse,
)
async def post_lakehouse_commit(
    body: LakehouseCommitRequest, request: Request
) -> LakehouseSyncResponse:
    """Register every partition's staged Parquet paths in ONE add_files snapshot. Fails
    loud (500) on a partial-write mismatch (snapshot total-records != expected_total)."""
    executor = getattr(request.app.state, "ingest_executor", None)
    try:
        res = await commit_lakehouse_files(
            body.namespace, body.dataset_id, body.paths,
            body.expected_total, body.size_bytes, executor=executor,
            operation_id=body.operation_id, replace=body.replace,
        )
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err)) from err
    except Exception as err:  # noqa: BLE001 — clean 500 to the caller
        logger.exception("lakehouse commit failed", extra={"dataset_id": body.dataset_id})
        raise HTTPException(status_code=500, detail=f"lakehouse_commit_failed: {err}") from err
    return LakehouseSyncResponse(
        identifier=res.identifier,
        rows=res.rows,
        snapshot_id=res.snapshot_id,
        location=res.location,
        size_bytes=res.size_bytes,
    )


@router.get("/lakehouse/health", dependencies=[Depends(require_token)])
async def get_lakehouse_health() -> dict:
    """Diagnose catalog connectivity + bucket writability without a commit.

    Returns {ok, catalog:{ok,...}, storage:{ok,...}}. The catalog probe also
    creates pyiceberg's metadata tables on first call, verifying the
    iceberg_catalog role's CREATE privilege.
    """
    return await asyncio.to_thread(check_health)


@router.get("/lakehouse/config", dependencies=[Depends(require_token)])
async def get_lakehouse_config() -> dict:
    """Self-describing runtime MODE (non-secret) — the single source of truth for
    which catalog this ml-runner actually runs against.

    One authed call answers sql-vs-rest, which Lakekeeper host, warehouse,
    vending on/off, namespace and auth mode — no Railway dashboard, no guessing
    from repo defaults. See docs/INFRA.md.
    """
    from ..lakehouse.writer import catalog_mode_report

    return catalog_mode_report()



class LakehouseOperationStatusRequest(BaseModel):
    dataset_id: str
    operation_id: str
    namespace: str | None = None


@router.post("/lakehouse/operation-status", dependencies=[Depends(require_token)])
async def post_lakehouse_operation_status(body: LakehouseOperationStatusRequest) -> dict:
    """¿ATERRIZÓ LA OPERACIÓN X? — la primitiva de `ratify` (JOP).

    Es la única forma de responder esa pregunta CON AUTORIDAD: leyendo el catálogo,
    no la memoria del proceso que escribió. Existe porque el camino feliz no es el
    problema — el problema es cuando el proceso muere entre el commit y su registro,
    y nadie puede volver a preguntar qué pasó.

    Busca el snapshot cuyo summary lleva `carbon.operation-id == operation_id`, que
    el writer graba DENTRO del mismo commit Iceberg que los datos (así el dato y su
    marca de procedencia no pueden desincronizarse).

    Devuelve:
      landed=true  → el commit ocurrió; se devuelve SU snapshot (no "el último")
      landed=false → no consta. Con `table_exists=false` la tabla ni existe.

    ⚠️ `landed=false` NO significa "no aterrizó" para toda operación: los merges
    (`sync.incremental` → `table.upsert`) no pueden marcarse porque pyiceberg no
    acepta `snapshot_properties` ahí. Para esos, la respuesta honesta es
    "no verificable", y el campo `attributable` lo dice.
    """
    from ..lakehouse.writer import (
        build_catalog,
        catalog_config_from_env,
        find_operation_snapshots,
        resolve_existing_identifier,
        native_table_identifier,
    )

    namespace = body.namespace or os.environ.get("LAKEHOUSE_NAMESPACE", "datasets")
    catalog = build_catalog(catalog_config_from_env())
    identifier = (
        resolve_existing_identifier(catalog, namespace, body.dataset_id)
        or native_table_identifier(namespace, body.dataset_id)
    )

    if not catalog.table_exists(identifier):
        return {
            "landed": False,
            "table_exists": False,
            "identifier": identifier,
            "operation_id": body.operation_id,
        }

    table = catalog.load_table(identifier)
    current = table.current_snapshot()
    # `snapshot_count` se devuelve SIEMPRE, no solo cuando no se encuentra nada:
    # es lo que permite comprobar desde fuera si la tabla ACUMULA historia o
    # renace con un snapshet en cada write, y ocultarlo en el camino feliz
    # obligaba a preguntar por una operación inexistente para averiguarlo.
    snapshot_count = len(list(getattr(table.metadata, "snapshots", []) or []))

    # El tramo, ORDENADO por sequence_number (la posición en el array no es
    # fiable — ver find_operation_snapshots). El último es el estado publicado.
    span = find_operation_snapshots(table, body.operation_id)
    snap = span[-1] if span else None
    if snap is None:
        return {
            "landed": False,
            "table_exists": True,
            "identifier": identifier,
            "operation_id": body.operation_id,
            # Contexto para diagnosticar: qué HAY, ya que lo buscado no está.
            "current_snapshot_id": getattr(current, "snapshot_id", None),
            "snapshot_count": snapshot_count,
        }

    summary = getattr(snap, "summary", None)

    def _sum(key: str) -> str | None:
        try:
            return summary[key]
        except (KeyError, TypeError):
            return None

    return {
        "landed": True,
        "table_exists": True,
        "identifier": identifier,
        "operation_id": body.operation_id,
        "snapshot_id": snap.snapshot_id,
        "timestamp_ms": getattr(snap, "timestamp_ms", None),
        "total_records": _sum("total-records"),
        "added_records": _sum("added-records"),
        "snapshot_count": snapshot_count,
        "current_snapshot_id": getattr(current, "snapshot_id", None),
        # Cuántos snapshots publicó ESTA operación: 1 el camino normal, 2 el
        # `replace` que conserva el linaje (vaciado + alta en un solo commit).
        "operation_snapshot_count": len(span),
    }


class LakehouseTableStatusRequest(BaseModel):
    dataset_id: str
    namespace: str | None = None


@router.post("/lakehouse/table-status", dependencies=[Depends(require_token)])
async def post_lakehouse_table_status(body: LakehouseTableStatusRequest) -> dict:
    """¿EN QUÉ ESTADO ESTÁ LA TABLA X, AHORA MISMO? — la primitiva de PULL de N·2b.

    Hermana de `/lakehouse/operation-status`, y la diferencia es justo el punto: esa
    responde «¿aterrizó MI operación?» y por tanto **exige un `operation_id`**. Ésta
    no pregunta por una operación: pregunta por la TABLA. Es lo que hace falta para
    DERIVAR los hechos que hoy cada escritor COPIA a Postgres —`row_count`,
    `size_bytes`, `column_count`, el snapshot vigente— sin que nadie tenga que
    acordarse de reportarlos.

    Por qué no valía ninguna de las que ya había:
      · `/operation-status` exige un `operation_id` que haya aterrizado, y su rama
        `landed=false` no devuelve el `total-records` del snapshot actual;
      · `/verify` sí lee `total-records`, pero **compara contra Postgres** y devuelve
        503 sin él — o sea, no desacopla, que es exactamente lo que se busca.

    ⚠️ `total_records` sale del summary del snapshot y es EXACTO mientras cada
    publicación sea un overwrite completo. Bajo merge-on-read (delete files) puede
    divergir del conteo visible — lo avisa `verify_service` y lo hereda quien
    consuma esto. Se devuelve `has_delete_files` para que el llamante pueda decidir
    si se fía o hace el `count(*)`, en vez de tener que adivinarlo.
    """
    from ..lakehouse.writer import (
        build_catalog,
        catalog_config_from_env,
        resolve_existing_identifier,
        native_table_identifier,
    )

    namespace = body.namespace or os.environ.get("LAKEHOUSE_NAMESPACE", "datasets")
    catalog = build_catalog(catalog_config_from_env())
    identifier = (
        resolve_existing_identifier(catalog, namespace, body.dataset_id)
        or native_table_identifier(namespace, body.dataset_id)
    )

    if not catalog.table_exists(identifier):
        return {"table_exists": False, "identifier": identifier, "namespace": namespace}

    table = catalog.load_table(identifier)
    current = table.current_snapshot()
    snapshot_count = len(list(getattr(table.metadata, "snapshots", []) or []))
    columns = list(table.schema().column_names)

    if current is None:
        # Tabla creada y nunca publicada: existe y no tiene hechos que derivar.
        return {
            "table_exists": True,
            "identifier": identifier,
            "namespace": namespace,
            "current_snapshot_id": None,
            "snapshot_count": snapshot_count,
            "columns": columns,
            "column_count": len(columns),
        }

    summary = getattr(current, "summary", None)

    def _sum(key: str) -> str | None:
        try:
            return summary[key]
        except (KeyError, TypeError):
            return None

    # Los delete files son la señal de merge-on-read: con ellos, `total-records`
    # deja de coincidir necesariamente con el conteo visible.
    delete_files = _sum("total-delete-files")
    try:
        has_delete_files = int(delete_files) > 0 if delete_files is not None else False
    except (TypeError, ValueError):
        has_delete_files = False

    return {
        "table_exists": True,
        "identifier": identifier,
        "namespace": namespace,
        "current_snapshot_id": current.snapshot_id,
        "timestamp_ms": getattr(current, "timestamp_ms", None),
        "snapshot_count": snapshot_count,
        # Los hechos que hoy se COPIAN a `datasets` y que esto permite DERIVAR.
        "total_records": _sum("total-records"),
        "total_files_size": _sum("total-files-size"),
        # El LAYOUT FISICO, que es lo que decide si una tabla se puede leer rapido:
        # `total-data-files` con `total-files-size` da el tamano medio de fichero, y
        # ahi se ve el problema clasico del small-files (cientos de Parquet de pocos
        # KB obligan a abrir cientos de footers antes de leer un byte util). Sin este
        # numero, `total_files_size` sola no dice nada sobre la forma de la tabla.
        "total_data_files": _sum("total-data-files"),
        "total_position_deletes": _sum("total-position-deletes"),
        "total_equality_deletes": _sum("total-equality-deletes"),
        # La particion y el orden declarados: los dos ejes que un motor usa para
        # podar. `partition_spec` vacio = tabla sin particionar (scan completo).
        "partition_spec": [f.name for f in table.spec().fields],
        "sort_order": [str(f.source_id) for f in table.sort_order().fields],
        "columns": columns,
        "column_count": len(columns),
        # Honestidad sobre la exactitud de `total_records` (ver docstring).
        "total_delete_files": delete_files,
        "has_delete_files": has_delete_files,
    }


class LakehouseCompensateRequest(BaseModel):
    dataset_id: str
    operation_id: str
    namespace: str | None = None
    dry_run: bool = False


@router.post("/lakehouse/compensate", dependencies=[Depends(require_token)])
async def post_lakehouse_compensate(body: LakehouseCompensateRequest) -> dict:
    """JOP · `compensate` — PRESERVA la posibilidad de deshacer. No deshace.

    Esa distinción no es cautela retórica, es el suelo real del motor:
      · pyiceberg NO expone `rollback_to_snapshot` ni `set_current_snapshot`
        (verificado en su API doc, 2026-07-28): solo tags y branches.
      · ml-runner NO tiene lectura por snapshot, así que tampoco se puede leer el
        estado anterior para reescribirlo hacia delante.
    Prometer un rollback con esas dos ausencias sería exactamente la clase de
    mentira que este protocolo existe para quitar.

    Lo que SÍ hace, y es lo que de verdad hace falta: **fija con un TAG el snapshot
    ANTERIOR a la operación**, para que sobreviva a la expiración de snapshots y el
    estado previo siga siendo recuperable. Sin eso, la ventana de recuperación se
    cierra sola con el tiempo y en silencio.

    REHÚSA si la operación ya no es el snapshot actual: alguien escribió después, y
    compensar destruiría su trabajo. Es el mismo principio que el guard
    anti-destrucción del mirror — una barrera que solo mira su propio caso no sirve.
    """
    from ..lakehouse.writer import (
        build_catalog,
        catalog_config_from_env,
        find_operation_snapshots,
        resolve_existing_identifier,
        native_table_identifier,
    )

    namespace = body.namespace or os.environ.get("LAKEHOUSE_NAMESPACE", "datasets")
    catalog = build_catalog(catalog_config_from_env())
    identifier = (
        resolve_existing_identifier(catalog, namespace, body.dataset_id)
        or native_table_identifier(namespace, body.dataset_id)
    )
    if not catalog.table_exists(identifier):
        return {"outcome": "not-found", "identifier": identifier, "reason": "la tabla no existe en el catálogo"}

    table = catalog.load_table(identifier)
    # Una operación puede haber publicado MÁS DE UN snapshot: el `replace` que
    # conserva el linaje vacía y añade dentro del mismo commit. `snap` (el último)
    # es lo que quedó publicado; el estado ANTERIOR a la operación es el padre del
    # PRIMERO — el padre del último sería la tabla vacía intermedia, y fijar eso
    # parecería funcionar sin preservar nada.
    span = find_operation_snapshots(table, body.operation_id)
    snap = span[-1] if span else None
    if snap is None:
        # Nada que compensar: la operación no llegó a commitear (o no dejó marca).
        return {
            "outcome": "nothing-to-compensate",
            "identifier": identifier,
            "reason": "ningún snapshot lleva esta operación",
        }

    current = table.current_snapshot()
    current_id = getattr(current, "snapshot_id", None)
    if current_id != snap.snapshot_id:
        # Alguien escribió DESPUÉS. Fijar/retroceder aquí sacrificaría su commit.
        return {
            "outcome": "superseded",
            "identifier": identifier,
            "operation_snapshot_id": snap.snapshot_id,
            "current_snapshot_id": current_id,
            "reason": (
                "la operación ya no es el snapshot actual: hubo escrituras posteriores. "
                "Compensar aquí destruiría trabajo ajeno; hace falta una decisión humana."
            ),
        }

    parent_id = getattr(span[0], "parent_snapshot_id", None)
    if parent_id is None:
        # Sin padre = no hay estado anterior que fijar. DOS causas, y desde el
        # catálogo son indistinguibles:
        #   (a) la operación creó la tabla (el estado previo es la no-existencia);
        #   (b) fue un `replace` con el canary APAGADO, que hace drop_table + create
        #       (writer.py:open_or_create_native_table) ⇒ la tabla nace con UN solo
        #       snapshot y SIN historia. Es el caso mayoritario: sync.full,
        #       manual.table e ingest.api escriben así.
        # En ambos, fijar es imposible. Para (b) además implica que estos datasets
        # NO tienen time-travel: cada full sync borra el linaje. Ver
        # docs/architecture/junction-replace-lineage.md.
        return {
            "outcome": "no-prior-state",
            "identifier": identifier,
            "operation_snapshot_id": snap.snapshot_id,
            "reason": (
                "no hay snapshot anterior que fijar: o la operación creó la tabla, o fue "
                "un replace (drop+create), que no deja historia"
            ),
        }

    tag = f"carbon-precomp-{body.operation_id}"
    if body.dry_run:
        return {
            "outcome": "would-pin",
            "identifier": identifier,
            "operation_snapshot_id": snap.snapshot_id,
            "parent_snapshot_id": parent_id,
            "tag": tag,
        }

    try:
        table.manage_snapshots().create_tag(parent_id, tag).commit()
    except Exception as err:  # noqa: BLE001 — se reporta, no se traga
        return {
            "outcome": "pin-failed",
            "identifier": identifier,
            "operation_snapshot_id": snap.snapshot_id,
            "parent_snapshot_id": parent_id,
            "tag": tag,
            "reason": f"no se pudo fijar el tag: {err}",
        }

    return {
        "outcome": "pinned",
        "identifier": identifier,
        "operation_snapshot_id": snap.snapshot_id,
        "parent_snapshot_id": parent_id,
        "tag": tag,
        "reason": (
            "el estado ANTERIOR queda fijado y recuperable. La reversión efectiva "
            "requiere reescribirlo hacia delante (el motor no ofrece rollback)."
        ),
    }

def _all_namespaces(catalog: Any, root: tuple[str, ...] = (), depth: int = 0) -> list[str]:
    """Todos los namespaces del catálogo, recorriendo los anidados.

    Existe porque el warehouse usa MÁS DE UNO (`main.default`, `main.test`, …) y un
    barrido que solo cubriera el default dejaría fuera al resto **en silencio**:
    reportaría "0 tablas", que se lee como «nada que expirar» y no como «no miré
    ahí». Es la misma clase de fallo que dataset-namespace.ts cierra en Node.
    """
    if depth > 4:  # tope de cordura: ningún catálogo real anida tanto
        return []
    encontrados: list[str] = []
    for ns in catalog.list_namespaces(root):
        tupla = tuple(ns)
        encontrados.append(".".join(tupla))
        encontrados.extend(_all_namespaces(catalog, tupla, depth + 1))
    return encontrados


class LakehouseExpireRequest(BaseModel):
    """Sin `dataset_id` se barre un namespace entero. Sin `namespace` TAMPOCO, se
    barren TODOS — que es el modo del job, porque el warehouse usa varios."""

    dataset_id: str | None = None
    namespace: str | None = None
    dry_run: bool = True
    limit: int | None = None
    # Barrido puntual del operador ("retira todo lo anterior a X en esta tabla").
    # NO es un bypass: es el mismo parámetro que expone cualquier
    # `expire_snapshots(older_than => …)`, y su contención es que `dry_run` nace
    # a True. El reporte marca la política como `override` para que no se
    # confunda con lo que la tabla declara.
    max_age_ms: int | None = None
    min_to_keep: int | None = None


@router.post("/lakehouse/expire-snapshots", dependencies=[Depends(require_token)])
async def post_lakehouse_expire_snapshots(body: LakehouseExpireRequest) -> dict:
    """R·3 · aplica la política de retención DECLARADA EN CADA TABLA.

    Conservar el linaje tiene una factura medida (+2 snapshots por operación); esto
    es lo que le pone techo. La política vive en las propiedades estándar de Iceberg
    de la propia tabla (`history.expire.*`), así que cualquier otro motor que
    recolecte honra la misma regla — este endpoint es UN ejecutor, no la fuente.

    `dry_run` por defecto **True**: un barrido que borra historia no debería poder
    dispararse por omitir un campo.

    ⚠️ NO recupera almacenamiento: en pyiceberg 0.11.1 expirar es metadata-only.
    Acota la ventana recuperable y el tamaño de `metadata.json`; los ficheros
    huérfanos siguen en R2 hasta que algo los recoja.
    """
    from ..lakehouse.writer import (
        build_catalog,
        catalog_config_from_env,
        expire_native_snapshots,
        native_table_identifier,
        resolve_existing_identifier,
        _ns_tuple,
    )

    namespace = body.namespace or os.environ.get("LAKEHOUSE_NAMESPACE", "datasets")
    # UN solo reloj para todo el barrido: si cada tabla tomara el suyo, dos tablas
    # con el mismo snapshot en el límite podrían decidir distinto.
    now_ms = int(time.time() * 1000)

    def _run() -> dict:
        catalog = build_catalog(catalog_config_from_env())

        if body.dataset_id:
            identifier = (
                resolve_existing_identifier(catalog, namespace, body.dataset_id)
                or native_table_identifier(namespace, body.dataset_id)
            )
            if not catalog.table_exists(identifier):
                return {"namespace": namespace, "tables": [], "reason": "la tabla no existe en el catálogo"}
            table = catalog.load_table(identifier)
            report = expire_native_snapshots(
                table, identifier, now_ms, body.dry_run, body.max_age_ms, body.min_to_keep
            )
            return {
                "namespace": namespace,
                "now_ms": now_ms,
                "dry_run": body.dry_run,
                "tables_scanned": 1,
                "expired_total": report["expired_count"],
                "errors": [],
                "tables": [report],
            }

        # Sin namespace explícito se barren TODOS. Cubrir solo el default dejaría
        # fuera al resto en silencio ("0 tablas" se lee como «nada que expirar»,
        # no como «no miré ahí»).
        namespaces = [namespace] if body.namespace else _all_namespaces(catalog)

        reports: list[dict] = []
        errores: list[dict] = []
        for ns in namespaces:
            try:
                tablas = list(catalog.list_tables(_ns_tuple(ns)))
            except Exception as err:  # noqa: BLE001 — un namespace ilegible no aborta
                errores.append({"identifier": ns, "error": f"list_tables: {err}"})
                continue
            for ident in tablas:
                if body.limit is not None and len(reports) >= body.limit:
                    break
                name = ".".join(ident)
                try:
                    reports.append(
                        expire_native_snapshots(
                            catalog.load_table(ident), name, now_ms, body.dry_run,
                            body.max_age_ms, body.min_to_keep,
                        )
                    )
                except Exception as err:  # noqa: BLE001 — una tabla mala no aborta el barrido
                    logger.exception("expire-snapshots failed", extra={"identifier": name})
                    errores.append({"identifier": name, "error": str(err)})

        return {
            "namespace": ", ".join(namespaces),
            "namespaces_scanned": len(namespaces),
            "now_ms": now_ms,
            "dry_run": body.dry_run,
            "tables_scanned": len(reports),
            "expired_total": sum(r["expired_count"] for r in reports),
            "errors": errores,
            "tables": [r for r in reports if r["expired_count"] > 0],
        }

    return await asyncio.to_thread(_run)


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


class LakehouseMigrateNamespaceRequest(BaseModel):
    dataset_id: str
    target_namespace: str
    dry_run: bool = False


@router.post("/lakehouse/migrate-namespace", dependencies=[Depends(require_token)])
async def post_lakehouse_migrate_namespace(body: LakehouseMigrateNamespaceRequest) -> dict:
    """D3.1 — re-catalog a dataset's native table to its canonical namespace
    `{catalog.slug}.{schema.slug}` (physical-namespace migration). Pure catalog op
    (data stays in R2); idempotent; `dry_run` plans without mutating. Paired with the
    resilient resolution (D3.0) so reads/writes stay zero-downtime. The Node driver
    computes `target_namespace` and stamps `datasets.iceberg_namespace` on success."""
    return await asyncio.to_thread(
        migrate_native_namespace, body.dataset_id, body.target_namespace, body.dry_run
    )


class LakehouseFilterPredicate(BaseModel):
    """One pushed-down predicate. `value` is unused for is_null/not_null."""

    column: str
    op: Literal[
        "eq", "ne", "gt", "gte", "lt", "lte", "in", "is_null", "not_null",
        "starts_with", "contains",
    ]
    value: Any = None


class LakehouseOrderBy(BaseModel):
    column: str
    desc: bool = False


class LakehouseReadRequest(BaseModel):
    dataset_id: str
    namespace: str = "datasets"
    # P4-bis · el espacio de la organizacion. Ausente = el compartido. Sin esto,
    # una tabla escrita en el warehouse del inquilino devuelve NoSuchTable al
    # leerla — un 404 que parece «no existe» y es «no la busco donde esta».
    warehouse: str | None = None
    columns: list[str] | None = None
    limit: int | None = Field(default=None, ge=1)
    format: Literal["ndjson", "arrow"] = "ndjson"
    # Fase 2 WS3 — predicate pushdown.
    filters: list[LakehouseFilterPredicate] | None = None
    # P·1 — the window (`offset`/`limit`) of a result ordered by `order_by`,
    # optionally pinned to `snapshot_id`. Replaces the keyset over __row_index.
    offset: int | None = Field(default=None, ge=0)
    order_by: list[LakehouseOrderBy] | None = None
    snapshot_id: int | None = None


@router.post("/lakehouse/read", dependencies=[Depends(require_token)])
async def post_lakehouse_read(body: LakehouseReadRequest) -> Response:
    """Read dataset rows from the Iceberg lakehouse (Stage 0b · P1).

    Rows come back AS STORED — complex/semantic columns are JSON strings the
    CONSUMER decodes against datasets.schema (lib/types/iceberg-decode.ts /
    app/lakehouse/decode.py). Optional predicate pushdown (`filters`) and
    RESULT-level pagination: a window (`offset`/`limit`) over the order the caller
    declares (`order_by`), served against `snapshot_id` if pinned. The snapshot
    actually served comes back in the `x-iceberg-snapshot-id` header — that is what
    the caller pins on the next window so the result stays the same one.
    format=ndjson (default, for Node) or arrow (Arrow IPC stream, for PyArrow).
    """
    try:
        table, snapshot_id = await read_dataset_arrow(
            body.namespace,
            body.dataset_id,
            body.columns,
            body.limit,
            [f.model_dump() for f in body.filters] if body.filters else None,
            body.offset,
            [o.model_dump() for o in body.order_by] if body.order_by else None,
            body.snapshot_id,
            body.warehouse,
        )
    except Exception as err:  # noqa: BLE001 — surface a clean 500 to the caller
        logger.exception("lakehouse read failed", extra={"dataset_id": body.dataset_id})
        raise HTTPException(
            status_code=500, detail=f"lakehouse_read_failed: {err}"
        ) from err

    headers = {"x-iceberg-snapshot-id": str(snapshot_id)} if snapshot_id is not None else {}
    if body.format == "arrow":
        return Response(
            content=table_to_ipc(table),
            media_type="application/vnd.apache.arrow.stream",
            headers=headers,
        )
    return StreamingResponse(
        ndjson_lines(table), media_type="application/x-ndjson", headers=headers
    )


class LakehouseAggregateRequest(BaseModel):
    dataset_id: str
    namespace: str = "datasets"
    # P4-bis · el espacio de la organizacion (ver LakehouseReadRequest).
    warehouse: str | None = None
    column: str
    # Case-insensitive substring narrow (the typed `q` in the faceted UI). None =
    # all distinct values.
    contains: str | None = None
    limit: int | None = Field(default=None, ge=1)


@router.post("/lakehouse/aggregate", dependencies=[Depends(require_token)])
async def post_lakehouse_aggregate(body: LakehouseAggregateRequest) -> dict:
    """Faceted distinct-values aggregation (Fase 4) — the Iceberg executor behind
    graph.explorer.values. Returns {values: [{value, count}]} for one column, top
    `limit` by count desc, optionally narrowed by a case-insensitive substring.
    Counts are GLOBAL (not a 500-row sample like the PG path). See
    read_service.aggregate_distinct_values for the scan/scale caveats.
    """
    try:
        values = await aggregate_distinct_values(
            body.namespace, body.dataset_id, body.column, body.contains, body.limit,
            body.warehouse,
        )
    except Exception as err:  # noqa: BLE001 — surface a clean 500 to the caller
        logger.exception(
            "lakehouse aggregate failed", extra={"dataset_id": body.dataset_id}
        )
        raise HTTPException(
            status_code=500, detail=f"lakehouse_aggregate_failed: {err}"
        ) from err
    return {"values": values}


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
