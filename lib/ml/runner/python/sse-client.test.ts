// lib/ml/runner/python/sse-client.test.ts
//
// Unit tests for the SSE consumer + POST helper. No real network —
// streams are constructed in-memory; fetch is replaced with a fake
// that returns a Response wrapping our test stream.

import { describe, expect, it } from 'vitest';
import {
  postAndStreamSse,
  streamSseEvents,
  type SseEvent,
} from './sse-client';
import {
  RunnerAbortError,
  RunnerHttpError,
  RunnerStreamError,
} from './errors';


// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────

function streamFrom(...chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

function streamThatThrows(message: string): ReadableStream<Uint8Array> {
  return new ReadableStream({
    pull(controller) {
      controller.error(new Error(message));
    },
  });
}

async function collect<T>(iter: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iter) out.push(item);
  return out;
}

function fakeFetch(impl: (input: RequestInfo, init?: RequestInit) => Promise<Response>) {
  return impl as unknown as typeof fetch;
}


// ──────────────────────────────────────────────────────────────────
// streamSseEvents — parsing
// ──────────────────────────────────────────────────────────────────


describe('streamSseEvents — parsing', () => {
  it('parses a single complete event', async () => {
    const stream = streamFrom('event: progress\ndata: {"phase":"claim"}\n\n');
    const events = await collect(streamSseEvents<{ phase: string }>(stream));

    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({ event: 'progress', data: { phase: 'claim' } });
  });

  it('parses multiple events in one chunk', async () => {
    const stream = streamFrom(
      'event: progress\ndata: {"phase":"claim"}\n\n' +
      'event: progress\ndata: {"phase":"fit"}\n\n' +
      'event: done\ndata: {"x":1}\n\n',
    );
    const events = await collect(streamSseEvents(stream));
    expect(events.map((e) => e.event)).toEqual(['progress', 'progress', 'done']);
  });

  it('reassembles events split across chunk boundaries', async () => {
    // Event split mid-data line.
    const stream = streamFrom(
      'event: progress\ndata: {"phase"',
      ':"claim","rows_read"',
      ':5}\n\n',
    );
    const events = await collect(streamSseEvents(stream));
    expect(events).toHaveLength(1);
    expect((events[0].data as any).rows_read).toBe(5);
  });

  it('ignores leading/trailing whitespace in event names', async () => {
    const stream = streamFrom('event:    done   \ndata: {"ok":true}\n\n');
    const events = await collect(streamSseEvents(stream));
    expect(events[0].event).toBe('done');
  });

  it('flushes a trailing block with no terminating blank line', async () => {
    const stream = streamFrom('event: done\ndata: {"x":1}\n');
    const events = await collect(streamSseEvents(stream));
    expect(events).toHaveLength(1);
  });

  it('skips blocks without an event name', async () => {
    // Comments / unknown lines should not produce an event.
    const stream = streamFrom(': just a comment\n\nevent: progress\ndata: {"a":1}\n\n');
    const events = await collect(streamSseEvents(stream));
    expect(events).toHaveLength(1);
    expect(events[0].event).toBe('progress');
  });

  it('handles events with no data field as null', async () => {
    const stream = streamFrom('event: ping\n\n');
    const events = await collect(streamSseEvents(stream));
    expect(events).toEqual([{ event: 'ping', data: null }]);
  });

  it('joins multi-line data: lines per SSE spec', async () => {
    // Two `data:` lines forming a single JSON document when joined by \n.
    const stream = streamFrom('event: chunk\ndata: {"a":\ndata: 1}\n\n');
    const events = await collect(streamSseEvents<{ a: number }>(stream));
    expect(events).toEqual([{ event: 'chunk', data: { a: 1 } }]);
  });
});


describe('streamSseEvents — errors', () => {
  it('throws RunnerStreamError on non-JSON data', async () => {
    const stream = streamFrom('event: progress\ndata: not-json\n\n');
    await expect(collect(streamSseEvents(stream))).rejects.toThrow(RunnerStreamError);
  });

  it('throws RunnerStreamError when the underlying stream errors', async () => {
    const stream = streamThatThrows('socket hangup');
    await expect(collect(streamSseEvents(stream))).rejects.toThrow(RunnerStreamError);
  });
});


describe('streamSseEvents — abort', () => {
  it('throws RunnerAbortError when signal is already aborted', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const stream = streamFrom('event: progress\ndata: {}\n\n');

    await expect(
      collect(streamSseEvents(stream, { signal: ctrl.signal })),
    ).rejects.toThrow(RunnerAbortError);
  });

  it('throws RunnerAbortError when caller aborts mid-stream', async () => {
    const ctrl = new AbortController();
    // A stream that never closes — we'll abort it.
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder();
        controller.enqueue(encoder.encode('event: progress\ndata: {"a":1}\n\n'));
        // Hold open: never call close().
      },
    });

    const iter = streamSseEvents(stream, { signal: ctrl.signal });
    const reader = iter[Symbol.asyncIterator]();

    const first = await reader.next();
    expect(first.value).toEqual({ event: 'progress', data: { a: 1 } });

    ctrl.abort();
    await expect(reader.next()).rejects.toThrow(RunnerAbortError);
  });
});


// ──────────────────────────────────────────────────────────────────
// postAndStreamSse — high-level
// ──────────────────────────────────────────────────────────────────


describe('postAndStreamSse', () => {
  it('sends bearer token + JSON body and streams events', async () => {
    let captured: { url: string; headers: HeadersInit; body: string } | null = null;

    const fetchImpl = fakeFetch(async (input, init) => {
      captured = {
        url: typeof input === 'string' ? input : input.toString(),
        headers: init?.headers ?? {},
        body: typeof init?.body === 'string' ? init.body : '',
      };
      return new Response(
        streamFrom('event: done\ndata: {"ok":true}\n\n'),
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      );
    });

    const events = await collect(
      postAndStreamSse('https://runner/train', { run_id: 'abc' }, {
        token: 'tok-123',
        fetchImpl,
      }),
    );

    expect(events).toEqual([{ event: 'done', data: { ok: true } }]);
    expect(captured).not.toBeNull();
    expect(captured!.url).toBe('https://runner/train');
    expect(JSON.parse(captured!.body)).toEqual({ run_id: 'abc' });
    const headers = new Headers(captured!.headers);
    expect(headers.get('authorization')).toBe('Bearer tok-123');
    expect(headers.get('content-type')).toBe('application/json');
    expect(headers.get('accept')).toBe('text/event-stream');
  });

  it('throws RunnerHttpError on non-2xx', async () => {
    const fetchImpl = fakeFetch(async () =>
      new Response('postgres unavailable', { status: 503 }),
    );

    const iter = postAndStreamSse('https://runner/train', {}, {
      token: 't',
      fetchImpl,
    });

    await expect(collect(iter)).rejects.toMatchObject({
      name: 'RunnerHttpError',
      status: 503,
    });
  });

  it('truncates very long error bodies in the preview', async () => {
    const huge = 'x'.repeat(2000);
    const fetchImpl = fakeFetch(async () =>
      new Response(huge, { status: 500 }),
    );

    try {
      await collect(postAndStreamSse('https://runner', {}, { token: 't', fetchImpl }));
      throw new Error('expected throw');
    } catch (err) {
      expect(err).toBeInstanceOf(RunnerHttpError);
      const httpErr = err as RunnerHttpError;
      expect(httpErr.bodyPreview.length).toBeLessThanOrEqual(513);
      expect(httpErr.bodyPreview.endsWith('…')).toBe(true);
    }
  });

  it('throws RunnerHttpError when response has no body', async () => {
    const fetchImpl = fakeFetch(async () =>
      // 204 No Content — body is null.
      new Response(null, { status: 204 }),
    );

    await expect(
      collect(postAndStreamSse('https://runner', {}, { token: 't', fetchImpl })),
    ).rejects.toBeInstanceOf(RunnerHttpError);
  });

  it('throws RunnerStreamError on fetch network failure', async () => {
    const fetchImpl = fakeFetch(async () => {
      throw new TypeError('fetch failed: ENETUNREACH');
    });

    await expect(
      collect(postAndStreamSse('https://runner', {}, { token: 't', fetchImpl })),
    ).rejects.toBeInstanceOf(RunnerStreamError);
  });

  it('propagates caller abort as RunnerAbortError before fetch', async () => {
    const ctrl = new AbortController();
    ctrl.abort();

    const fetchImpl = fakeFetch(async () => new Response('', { status: 200 }));

    await expect(
      collect(
        postAndStreamSse('https://runner', {}, {
          token: 't',
          fetchImpl,
          signal: ctrl.signal,
        }),
      ),
    ).rejects.toBeInstanceOf(RunnerAbortError);
  });

  it('aborts the stream when timeoutMs elapses', async () => {
    // Build a stream that will be force-errored when the inner signal aborts.
    // The real `fetch` propagates this automatically; we simulate it here.
    const fetchImpl = fakeFetch(async (_input, init) => {
      let controller!: ReadableStreamDefaultController<Uint8Array>;
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          controller = c;
        },
      });
      init?.signal?.addEventListener('abort', () => {
        controller.error(new DOMException('aborted', 'AbortError'));
      });
      return new Response(stream, { status: 200 });
    });

    await expect(
      collect(
        postAndStreamSse('https://runner', {}, {
          token: 't',
          fetchImpl,
          timeoutMs: 30,
        }),
      ),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof RunnerAbortError || err instanceof RunnerStreamError,
    );
  });
});
