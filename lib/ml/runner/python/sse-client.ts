// lib/ml/runner/python/sse-client.ts
//
// Server-Sent Events consumer for the Python ml-runner.
//
// Two layers:
//   - `streamSseEvents`     — low-level: ReadableStream → AsyncIterable<SseEvent>.
//                             Buffers across chunk boundaries, surfaces abort.
//   - `postAndStreamSse`    — high-level: POST + bearer auth + SSE stream.
//                             Maps non-2xx → RunnerHttpError, abort → RunnerAbortError.
//
// The Python service's SSE wire format (see `services/ml-runner/app/sse.py`):
//   event: <name>\n
//   data: <json>\n
//   \n        ← blank line terminates the block
//
// We don't use EventSource because it doesn't support POST or custom
// headers (bearer auth) reliably across runtimes.

import {
  RunnerAbortError,
  RunnerHttpError,
  RunnerStreamError,
} from './errors';

export interface SseEvent<T = unknown> {
  event: string;
  data: T;
}

export interface StreamSseOptions {
  /** Aborts the stream early. Throws RunnerAbortError. */
  signal?: AbortSignal;
}

export interface PostAndStreamOptions extends StreamSseOptions {
  /** Bearer token for the Authorization header. Required. */
  token: string;
  /** Total request timeout in ms. Defaults to no timeout. */
  timeoutMs?: number;
  /** Override for tests. Defaults to globalThis.fetch. */
  fetchImpl?: typeof fetch;
}

const SSE_BLOCK_DELIM = '\n\n';
const HTTP_ERROR_BODY_PREVIEW_BYTES = 512;


// ──────────────────────────────────────────────────────────────────
// Low-level parser
// ──────────────────────────────────────────────────────────────────


/**
 * Async-iterate parsed SSE events from a ReadableStream.
 *
 * Buffers across chunk boundaries so a block split mid-`data:` line
 * still emits a single event. Yields `{event, data}` where `data` is
 * already JSON-parsed (caller does shape-narrowing). Lines that aren't
 * `event:` / `data:` are ignored (id/retry/comments are not used by
 * the Python service).
 */
export async function* streamSseEvents<T = unknown>(
  body: ReadableStream<Uint8Array>,
  opts: StreamSseOptions = {},
): AsyncIterable<SseEvent<T>> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  // If the caller aborts, propagate by cancelling the reader; the loop
  // below detects it via the signal check at the top of each iteration.
  const onAbort = () => {
    reader.cancel().catch(() => {
      /* swallow — we already raise below */
    });
  };
  if (opts.signal) {
    if (opts.signal.aborted) {
      reader.releaseLock();
      throw new RunnerAbortError();
    }
    opts.signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    while (true) {
      if (opts.signal?.aborted) throw new RunnerAbortError();

      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch (err) {
        if (opts.signal?.aborted) throw new RunnerAbortError();
        throw new RunnerStreamError(
          err instanceof Error ? err.message : String(err),
          { cause: err instanceof Error ? err : undefined },
        );
      }

      if (chunk.done) break;

      buffer += decoder.decode(chunk.value, { stream: true });

      let idx: number;
      while ((idx = buffer.indexOf(SSE_BLOCK_DELIM)) !== -1) {
        const block = buffer.slice(0, idx);
        buffer = buffer.slice(idx + SSE_BLOCK_DELIM.length);
        const parsed = parseBlock<T>(block);
        if (parsed) yield parsed;
      }
    }

    // Flush trailing block if the server didn't terminate with \n\n.
    if (buffer.trim()) {
      const parsed = parseBlock<T>(buffer);
      if (parsed) yield parsed;
    }
  } finally {
    if (opts.signal) {
      opts.signal.removeEventListener('abort', onAbort);
    }
    try {
      reader.releaseLock();
    } catch {
      /* already released by cancel() */
    }
  }
}


function parseBlock<T>(block: string): SseEvent<T> | null {
  let event = '';
  let dataRaw = '';
  for (const line of block.split('\n')) {
    if (line.startsWith('event: ')) {
      event = line.slice(7).trim();
    } else if (line.startsWith('data: ')) {
      // SSE allows multiple data: lines per block, joined by \n. We
      // concatenate so multi-line JSON survives — the Python service
      // never splits, but defending against the spec is cheap.
      dataRaw += (dataRaw ? '\n' : '') + line.slice(6);
    }
  }

  if (!event) return null;

  let data: T;
  try {
    data = dataRaw ? (JSON.parse(dataRaw) as T) : (null as T);
  } catch (err) {
    throw new RunnerStreamError(
      `non-JSON data on event '${event}': ${err instanceof Error ? err.message : String(err)}`,
      { cause: err instanceof Error ? err : undefined },
    );
  }
  return { event, data };
}


// ──────────────────────────────────────────────────────────────────
// High-level helper
// ──────────────────────────────────────────────────────────────────


/**
 * POST `body` to `url` with bearer auth, expect SSE response,
 * and async-iterate parsed events.
 *
 * Throws:
 *   - RunnerHttpError on non-2xx
 *   - RunnerHttpError if the response has no body (non-streaming proxy)
 *   - RunnerAbortError if the caller aborts
 *   - RunnerStreamError on connection failure mid-stream
 *
 * Does NOT interpret event semantics (progress/done/error) — that's
 * the caller's job. Returns whatever events the Python service emits,
 * untyped at the data level. Use the type parameter to narrow at the
 * call site (e.g. `postAndStreamSse<TrainProgressEvent | TrainDoneEvent | TrainErrorEvent>`).
 */
export async function* postAndStreamSse<T = unknown>(
  url: string,
  body: unknown,
  opts: PostAndStreamOptions,
): AsyncIterable<SseEvent<T>> {
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;

  // Compose timeout + caller signal into one inner signal so either can abort.
  const controller = new AbortController();
  const cleanup: Array<() => void> = [];

  if (opts.signal) {
    if (opts.signal.aborted) {
      throw new RunnerAbortError();
    }
    const onAbort = () => controller.abort();
    opts.signal.addEventListener('abort', onAbort, { once: true });
    cleanup.push(() => opts.signal!.removeEventListener('abort', onAbort));
  }

  if (opts.timeoutMs !== undefined && opts.timeoutMs > 0) {
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
    cleanup.push(() => clearTimeout(timer));
  }

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${opts.token}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    runCleanup(cleanup);
    if (opts.signal?.aborted) throw new RunnerAbortError();
    throw new RunnerStreamError(
      err instanceof Error ? err.message : String(err),
      { cause: err instanceof Error ? err : undefined },
    );
  }

  if (!response.ok) {
    const preview = await readBodyPreview(response);
    runCleanup(cleanup);
    throw new RunnerHttpError(response.status, preview);
  }

  if (!response.body) {
    runCleanup(cleanup);
    throw new RunnerHttpError(response.status, 'response has no body to stream');
  }

  try {
    yield* streamSseEvents<T>(response.body, { signal: controller.signal });
  } finally {
    runCleanup(cleanup);
  }
}


// ──────────────────────────────────────────────────────────────────
// Internals
// ──────────────────────────────────────────────────────────────────


function runCleanup(fns: Array<() => void>): void {
  for (const fn of fns) {
    try {
      fn();
    } catch {
      /* never let cleanup raise */
    }
  }
}

async function readBodyPreview(response: Response): Promise<string> {
  try {
    const text = await response.text();
    return text.length > HTTP_ERROR_BODY_PREVIEW_BYTES
      ? text.slice(0, HTTP_ERROR_BODY_PREVIEW_BYTES) + '…'
      : text;
  } catch {
    return '<unreadable body>';
  }
}
