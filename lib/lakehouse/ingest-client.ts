// lib/lakehouse/ingest-client.ts
//
// Node-side client for the ml-runner iceberg-native write endpoint (Stage 0c · P2).
// The mirror of read-client.ts: it streams rows to ml-runner POST /lakehouse/ingest
// as NDJSON (meta line + one row per line) and returns the snapshot result. Node
// never grows an Iceberg engine — it proxies to PyIceberg through ml-runner, just
// like the read path and the Stage 0a sync-worker.
//
// The body is a streamed ReadableStream so a multi-million-row sync never holds the
// whole dataset in Node's memory (the bound is one row at a time on this side). The
// long-lived transport (undici Agent with disabled timeouts) lives in runner-fetch.ts,
// shared with the fan-out client.

import { buildNdjsonBody, longLivedFetch, warehouseWriterConfig } from './runner-fetch';
import { resolveDatasetNamespace } from './dataset-namespace';
import { warehouseTokenForDataset } from './warehouse-token';

export interface IcebergIngestField {
  name: string;
  /** Resolved Iceberg type token (e.g. 'string', 'long', 'timestamptz'). */
  type: string;
  nullable: boolean;
}

export interface IcebergIngestResult {
  identifier: string;
  rows: number;
  snapshot_id: number | null;
  location: string;
  size_bytes: number;
}

export interface IcebergIngestOptions {
  namespace?: string;
  /** 'replace' = full overwrite snapshot (full_sync); 'upsert' = merge the delta
   *  by primaryKey (incremental_sync); 'append' = append a batch (CDC changelog). */
  writeMode?: 'replace' | 'upsert' | 'append';
  /** Required for 'upsert': the dataset's primary-key column name(s) (join cols). */
  primaryKey?: string[];
  /** JOP · id de la OPERACIÓN, grabado DENTRO del mismo commit Iceberg que los datos
   *  (`snapshot_properties`). Es lo que hace respondible "¿aterrizó la MÍA?" cuando
   *  el proceso muere entre el commit y su registro. En Carbon es el id de la txn de
   *  ledger, que ya se abre —durable— ANTES del data-plane: no hace falta un
   *  identificador nuevo. Ver /lakehouse/operation-status. */
  operationId?: string;
  signal?: AbortSignal;
}

/** @deprecated use `buildNdjsonBody` from runner-fetch. Kept as a named re-export for
 *  backward compatibility with any importer of the old symbol. */
export const buildIngestBody = buildNdjsonBody;

/**
 * Write a dataset snapshot straight to the Iceberg lakehouse. Throws on a non-2xx
 * response — the iceberg-native sink is fail-LOUD (no Postgres fallback; see
 * write-router.ts).
 */
export async function ingestDatasetToIceberg(
  datasetId: string,
  fields: IcebergIngestField[],
  rows: AsyncIterable<Record<string, unknown>>,
  opts: IcebergIngestOptions = {},
): Promise<IcebergIngestResult> {
  const { url, token, dedicated } = warehouseWriterConfig();
  // ⭐ P3 · El espacio de la organización viaja EN LA PETICIÓN.
  //
  // El inquilino se resuelve aquí —Carbon es quien lo sabe— y no en el escritor:
  // hacerlo allí exigiría una variable de entorno por organización, es decir un
  // escritor desplegado por cliente. `null` significa «el compartido», que es lo
  // que permite que esto entre sin romper a quien todavía no tiene el suyo.
  //
  // ⭐⭐ I·1 · Y QUÉ SE MANDA depende de con quién hable el escritor: Lakekeeper
  // quiere el ESPACIO de almacenamiento, la cara quiere el INQUILINO. Se derivan
  // los dos casos de un solo hecho —a dónde apunta el escritor, que él publica—
  // en vez de declararlo aquí otra vez. Ver `warehouse-token.ts`.
  const warehouse = await warehouseTokenForDataset(datasetId);

  const meta = {
    dataset_id: datasetId,
    namespace: opts.namespace ?? (await resolveDatasetNamespace(datasetId)),
    ...(warehouse ? { warehouse } : {}),
    schema: fields,
    write_mode: opts.writeMode ?? 'replace',
    primary_key: opts.primaryKey ?? null,
    operation_id: opts.operationId ?? null,
  };

  const res = await longLivedFetch(`${url}/lakehouse/ingest`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-ndjson', authorization: `Bearer ${token}` },
    body: buildNdjsonBody(meta, rows),
    signal: opts.signal,
    // Streaming request bodies require half-duplex; not yet in the DOM RequestInit type.
    duplex: 'half',
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    // ⚠️ El host va en el mensaje, y NO como adorno. Este error decía «ml-runner»
    // fijo, viniera de donde viniera: cuando el writer se extrajo a su propio
    // servicio (`WAREHOUSE_WRITER_URL`, 2026-07-31), un worker con el entorno rancio
    // seguía llamando a `ml-runner` —que ya corre `SERVICE_PROFILE=compute` y NO
    // monta el router de lakehouse— y devolvía 404. El mensaje mandaba a leer el
    // servicio equivocado. Un 404 aquí casi siempre significa «apuntas al host que
    // no es», así que el host y su procedencia son el dato que resuelve el fallo.
    const host = (() => { try { return new URL(url).host; } catch { return url; } })();
    throw new Error(
      `POST ${host}/lakehouse/ingest ${res.status} ` +
        `(${dedicated ? 'WAREHOUSE_WRITER_URL' : 'ML_RUNNER_URL — sin WAREHOUSE_WRITER_URL'}): ` +
        body.slice(0, 300),
    );
  }
  return (await res.json()) as IcebergIngestResult;
}
