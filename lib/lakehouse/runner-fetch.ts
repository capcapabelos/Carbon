// lib/lakehouse/runner-fetch.ts
//
// Shared HTTP transport for the ml-runner lakehouse endpoints (used by ingest-client
// and fanout-client). Two concerns:
//
//   • runnerConfig()   — resolve ML_RUNNER_URL / ML_RUNNER_TOKEN.
//   • longLivedFetch() — a fetch for the multi-hour streaming POSTs (/lakehouse/ingest,
//     /lakehouse/stage). Node's global fetch (undici) defaults headers/body timeouts to
//     300s, and the ml-runner only responds AFTER its final commit, so a large stream
//     would be aborted mid-flight. We resolve undici's OWN fetch + an Agent with those
//     timeouts disabled (0) — the same undici instance, since passing a dispatcher built
//     from a different undici copy to Node's bundled fetch is not reliable — and fall
//     back to the global fetch if undici can't be imported (small streams stay correct).
//   • buildNdjsonBody() — the streamed NDJSON request body (meta line + one row/line),
//     so a multi-million-row stream is never fully realized in memory on this side.

/**
 * Resuelve DÓNDE vive el writer del warehouse — el punto único por el que todos los
 * clientes del lakehouse deben pasar.
 *
 * ⭐ B6 · `WAREHOUSE_WRITER_URL` gana a `ML_RUNNER_URL` si está puesta.
 *
 * `ml-runner` no es «el servicio del lakehouse»: son 10 routers —`train`, `predict`,
 * `llm`, `jobs`, `deploy`, `import_headless`…— y `lakehouse` es UNO. Es decir, la
 * credencial que reescribe el warehouse entero comparte proceso con el código que
 * entrena modelos, habla con LLMs externos e importa datos de terceros. **El proceso
 * que commitea no debe ser el que corre código de usuario** — es la línea que separan
 * Databricks y Snowflake.
 *
 * La variable es OPCIONAL a propósito: sin ella todo sigue yendo a `ml-runner` y no
 * cambia nada. En cuanto el servicio dedicado exista, apuntarla es todo el cutover —
 * sin refactor y sin ventana de rotura. Ver docs/architecture/warehouse-writer-extraction.md
 */
export function warehouseWriterConfig(): { url: string; token: string; dedicated: boolean } {
  const dedicated = !!process.env.WAREHOUSE_WRITER_URL;
  const url = process.env.WAREHOUSE_WRITER_URL ?? process.env.ML_RUNNER_URL;
  // El token se comparte: el servicio nuevo es el MISMO código con otra configuración,
  // así que valida con el mismo secreto. Se separa cuando se parta el repo (Fase 3).
  const token = process.env.WAREHOUSE_WRITER_TOKEN ?? process.env.ML_RUNNER_TOKEN;
  if (!url) {
    throw new Error(
      'Ni WAREHOUSE_WRITER_URL ni ML_RUNNER_URL están puestas — no se puede alcanzar el ' +
        'writer del warehouse',
    );
  }
  if (!token) throw new Error('Ni WAREHOUSE_WRITER_TOKEN ni ML_RUNNER_TOKEN están puestos');
  return { url: url.endsWith('/') ? url.slice(0, -1) : url, token, dedicated };
}

/** @deprecated Usa `warehouseWriterConfig()`. Se conserva el nombre porque lo importan
 *  varios clientes; delega, así que reapuntar el writer los cubre a todos. */
export function runnerConfig(): { url: string; token: string } {
  const { url, token } = warehouseWriterConfig();
  return { url, token };
}

function intEnv(name: string, fallback: number): number {
  const raw = parseInt(process.env[name] || '', 10);
  return Number.isFinite(raw) && raw >= 0 ? raw : fallback;
}

/** A fetch-shaped call. Loosely typed because undici's fetch and the global fetch have
 *  structurally-identical-but-nominally-different types; callers only use ok/text/json. */
export type RunnerFetch = (url: string, init: RunnerRequestInit) => Promise<Response>;
export type RunnerRequestInit = RequestInit & { duplex?: 'half'; dispatcher?: unknown };

let _transport: { fetchImpl: RunnerFetch; dispatcher?: unknown } | undefined;

async function longLivedTransport(): Promise<{ fetchImpl: RunnerFetch; dispatcher?: unknown }> {
  if (_transport !== undefined) return _transport;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const undici: any = await import('undici');
    const dispatcher = new undici.Agent({
      headersTimeout: intEnv('LAKEHOUSE_INGEST_HEADERS_TIMEOUT_MS', 0),
      bodyTimeout: intEnv('LAKEHOUSE_INGEST_BODY_TIMEOUT_MS', 0),
      connect: { timeout: intEnv('LAKEHOUSE_INGEST_CONNECT_TIMEOUT_MS', 30_000) },
    });
    _transport = { fetchImpl: undici.fetch as RunnerFetch, dispatcher };
  } catch {
    _transport = { fetchImpl: fetch as unknown as RunnerFetch };
  }
  return _transport;
}

/** fetch() for a long-lived streaming POST: undici's fetch + a timeout-disabled Agent
 *  (falls back to the global fetch when undici is absent). */
export async function longLivedFetch(url: string, init: RunnerRequestInit): Promise<Response> {
  const { fetchImpl, dispatcher } = await longLivedTransport();
  return fetchImpl(url, { ...init, ...(dispatcher ? { dispatcher } : {}) });
}

/** Build the NDJSON request body: first line is the meta envelope, then one JSON row
 *  per line. Streamed so the dataset is never fully realized in memory on this side. */
export function buildNdjsonBody(
  meta: Record<string, unknown>,
  rows: AsyncIterable<Record<string, unknown>>,
): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        controller.enqueue(enc.encode(JSON.stringify(meta) + '\n'));
        for await (const row of rows) {
          controller.enqueue(enc.encode(JSON.stringify(row) + '\n'));
        }
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });
}
