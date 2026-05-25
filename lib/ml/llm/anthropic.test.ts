// lib/ml/llm/anthropic.test.ts
//
// Unit tests for the Anthropic adapter. fetch is replaced per-test so
// we can dial up the upstream's response without a network. Covers the
// happy path, the 5 error categories (4xx / 5xx / overload / timeout /
// invalid-json), and the usage-block extraction with cache fields.

import { describe, expect, it, vi } from 'vitest';
import { callAnthropic, AnthropicError } from './anthropic';


function makeFetchResponse(
  status: number,
  body: string | Record<string, unknown>,
): Response {
  const bodyStr = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(bodyStr, { status });
}


describe('callAnthropic — happy path', () => {
  it('returns text + usage on a 200 response', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeFetchResponse(200, {
        id: 'msg_abc',
        content: [{ type: 'text', text: 'Because of Rayleigh scattering.' }],
        stop_reason: 'end_turn',
        usage: {
          input_tokens: 10,
          output_tokens: 18,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
      }),
    );

    const result = await callAnthropic({
      model: 'claude-opus-4-7',
      messages: [{ role: 'user', content: 'why is the sky blue?' }],
      maxTokens: 256,
      apiKey: 'sk-ant-test',
    });

    expect(result.text).toBe('Because of Rayleigh scattering.');
    expect(result.finishReason).toBe('end_turn');
    expect(result.usage).toEqual({
      promptTokens: 10,
      completionTokens: 18,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
    expect(result.upstreamMessageId).toBe('msg_abc');

    expect(fetchSpy).toHaveBeenCalledOnce();
    const [, init] = fetchSpy.mock.calls[0];
    const sentBody = JSON.parse((init?.body as string) ?? '{}');
    expect(sentBody.model).toBe('claude-opus-4-7');
    expect(sentBody.max_tokens).toBe(256);
    expect(sentBody.messages).toHaveLength(1);

    fetchSpy.mockRestore();
  });

  it('concatenates multiple text blocks and skips non-text blocks', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeFetchResponse(200, {
        id: 'msg_def',
        content: [
          { type: 'text', text: 'Part one. ' },
          { type: 'tool_use', name: 'search', input: { q: 'sky' } },  // skipped
          { type: 'text', text: 'Part two.' },
        ],
        stop_reason: 'end_turn',
        usage: { input_tokens: 5, output_tokens: 5 },
      }),
    );

    const result = await callAnthropic({
      model: 'claude-opus-4-7',
      messages: [{ role: 'user', content: 'hi' }],
      maxTokens: 100,
      apiKey: 'sk-test',
    });

    expect(result.text).toBe('Part one. Part two.');
    fetchSpy.mockRestore();
  });

  it('extracts cache_read and cache_creation tokens', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeFetchResponse(200, {
        id: 'msg_x',
        content: [{ type: 'text', text: 'ok' }],
        stop_reason: 'end_turn',
        usage: {
          input_tokens: 100,
          output_tokens: 50,
          cache_read_input_tokens: 2000,
          cache_creation_input_tokens: 500,
        },
      }),
    );

    const result = await callAnthropic({
      model: 'claude-opus-4-7',
      messages: [{ role: 'user', content: 'hi' }],
      maxTokens: 100,
      apiKey: 'sk',
    });

    expect(result.usage.cacheReadTokens).toBe(2000);
    expect(result.usage.cacheWriteTokens).toBe(500);
    fetchSpy.mockRestore();
  });
});


describe('callAnthropic — error mapping', () => {
  it('maps 400 → INVALID_REQUEST', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeFetchResponse(400, {
        type: 'error',
        error: { type: 'invalid_request_error', message: 'bad messages format' },
      }),
    );

    await expect(callAnthropic({
      model: 'claude-opus-4-7',
      messages: [{ role: 'user', content: 'hi' }],
      maxTokens: 100,
      apiKey: 'sk',
    })).rejects.toMatchObject({
      kind: 'INVALID_REQUEST',
      status: 400,
      message: 'bad messages format',
    });

    fetchSpy.mockRestore();
  });

  it('maps 401 → AUTH_FAILED', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeFetchResponse(401, { type: 'error', error: { type: 'auth', message: 'bad key' } }),
    );
    await expect(callAnthropic({
      model: 'm', messages: [{ role: 'user', content: 'h' }], maxTokens: 10, apiKey: 'sk',
    })).rejects.toMatchObject({ kind: 'AUTH_FAILED', status: 401 });
    fetchSpy.mockRestore();
  });

  it('maps 429 → RATE_LIMITED', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeFetchResponse(429, { type: 'error', error: { type: 'rate_limit', message: 'slow down' } }),
    );
    await expect(callAnthropic({
      model: 'm', messages: [{ role: 'user', content: 'h' }], maxTokens: 10, apiKey: 'sk',
    })).rejects.toMatchObject({ kind: 'RATE_LIMITED', status: 429 });
    fetchSpy.mockRestore();
  });

  it('maps 529 → OVERLOAD', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeFetchResponse(529, { type: 'error', error: { type: 'overloaded_error', message: 'busy' } }),
    );
    await expect(callAnthropic({
      model: 'm', messages: [{ role: 'user', content: 'h' }], maxTokens: 10, apiKey: 'sk',
    })).rejects.toMatchObject({ kind: 'OVERLOAD' });
    fetchSpy.mockRestore();
  });

  it('maps 5xx → UPSTREAM_ERROR', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeFetchResponse(503, 'service unavailable'),
    );
    await expect(callAnthropic({
      model: 'm', messages: [{ role: 'user', content: 'h' }], maxTokens: 10, apiKey: 'sk',
    })).rejects.toMatchObject({ kind: 'UPSTREAM_ERROR', status: 503 });
    fetchSpy.mockRestore();
  });

  it('maps invalid JSON in a 200 response → INVALID_RESPONSE', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('not json', { status: 200 }),
    );
    await expect(callAnthropic({
      model: 'm', messages: [{ role: 'user', content: 'h' }], maxTokens: 10, apiKey: 'sk',
    })).rejects.toMatchObject({ kind: 'INVALID_RESPONSE' });
    fetchSpy.mockRestore();
  });

  it('maps a thrown network error → NETWORK', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(
      new TypeError('ECONNREFUSED'),
    );
    await expect(callAnthropic({
      model: 'm', messages: [{ role: 'user', content: 'h' }], maxTokens: 10, apiKey: 'sk',
    })).rejects.toMatchObject({ kind: 'NETWORK' });
    fetchSpy.mockRestore();
  });

  it('AnthropicError carries the upstream body preview', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeFetchResponse(500, 'detailed stack trace here'),
    );

    let caught: AnthropicError | null = null;
    try {
      await callAnthropic({
        model: 'm', messages: [{ role: 'user', content: 'h' }], maxTokens: 10, apiKey: 'sk',
      });
    } catch (e) { caught = e as AnthropicError; }

    expect(caught).toBeInstanceOf(AnthropicError);
    expect(caught?.upstreamBodyPreview).toContain('detailed stack trace');
    fetchSpy.mockRestore();
  });
});


describe('callAnthropic — prompt caching (PR2.2)', () => {
  const LONG_SYSTEM = 'You are an expert. '.repeat(500); // ~9.5K chars

  it('wraps a large system prompt in a cache_control block', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeFetchResponse(200, {
        id: 'm', content: [{ type: 'text', text: 'ok' }], stop_reason: 'stop',
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    );

    await callAnthropic({
      model: 'claude-opus-4-7',
      messages: [{ role: 'user', content: 'hi' }],
      system: LONG_SYSTEM,
      maxTokens: 100,
      apiKey: 'sk',
      cacheSystem: true,
    });

    const init = fetchSpy.mock.calls[0][1];
    const sentBody = JSON.parse((init?.body as string) ?? '{}');
    expect(Array.isArray(sentBody.system)).toBe(true);
    expect(sentBody.system).toHaveLength(1);
    expect(sentBody.system[0]).toMatchObject({
      type: 'text',
      text: LONG_SYSTEM,
      cache_control: { type: 'ephemeral' },
    });
    fetchSpy.mockRestore();
  });

  it('keeps system as a plain string when below min cache size', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeFetchResponse(200, {
        id: 'm', content: [{ type: 'text', text: 'ok' }], stop_reason: 'stop',
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    );

    await callAnthropic({
      model: 'claude-opus-4-7',
      messages: [{ role: 'user', content: 'hi' }],
      system: 'Be terse.',                // ~9 chars — well below 8192
      maxTokens: 100,
      apiKey: 'sk',
      cacheSystem: true,                  // requested but doesn't apply
    });

    const init = fetchSpy.mock.calls[0][1];
    const sentBody = JSON.parse((init?.body as string) ?? '{}');
    expect(typeof sentBody.system).toBe('string');  // unchanged shape
    expect(sentBody.system).toBe('Be terse.');
    fetchSpy.mockRestore();
  });

  it('does not wrap when cacheSystem=false even on a large system', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeFetchResponse(200, {
        id: 'm', content: [{ type: 'text', text: 'ok' }], stop_reason: 'stop',
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    );

    await callAnthropic({
      model: 'claude-opus-4-7',
      messages: [{ role: 'user', content: 'hi' }],
      system: LONG_SYSTEM,
      maxTokens: 100,
      apiKey: 'sk',
      cacheSystem: false,
    });

    const init = fetchSpy.mock.calls[0][1];
    const sentBody = JSON.parse((init?.body as string) ?? '{}');
    expect(typeof sentBody.system).toBe('string');
    fetchSpy.mockRestore();
  });

  it('adds a second cache breakpoint for cache_context', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeFetchResponse(200, {
        id: 'm', content: [{ type: 'text', text: 'ok' }], stop_reason: 'stop',
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    );

    const LONG_CONTEXT = 'doc chunk. '.repeat(900); // ~10K chars

    await callAnthropic({
      model: 'claude-opus-4-7',
      messages: [{ role: 'user', content: 'hi' }],
      system: LONG_SYSTEM,
      cacheContext: LONG_CONTEXT,
      maxTokens: 100,
      apiKey: 'sk',
    });

    const init = fetchSpy.mock.calls[0][1];
    const sentBody = JSON.parse((init?.body as string) ?? '{}');
    expect(Array.isArray(sentBody.system)).toBe(true);
    expect(sentBody.system).toHaveLength(2);
    expect(sentBody.system[0]).toMatchObject({
      type: 'text', text: LONG_SYSTEM,
      cache_control: { type: 'ephemeral' },
    });
    expect(sentBody.system[1]).toMatchObject({
      type: 'text', text: LONG_CONTEXT,
      cache_control: { type: 'ephemeral' },
    });
    fetchSpy.mockRestore();
  });

  it('omits system entirely when neither system nor cache_context is set', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeFetchResponse(200, {
        id: 'm', content: [{ type: 'text', text: 'ok' }], stop_reason: 'stop',
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    );

    await callAnthropic({
      model: 'claude-opus-4-7',
      messages: [{ role: 'user', content: 'hi' }],
      maxTokens: 100,
      apiKey: 'sk',
    });

    const init = fetchSpy.mock.calls[0][1];
    const sentBody = JSON.parse((init?.body as string) ?? '{}');
    expect(sentBody).not.toHaveProperty('system');
    fetchSpy.mockRestore();
  });
});


describe('callAnthropic — request shape', () => {
  it('omits system + temperature when not provided', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeFetchResponse(200, {
        id: 'm', content: [{ type: 'text', text: 'ok' }], stop_reason: 'stop',
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    );

    await callAnthropic({
      model: 'claude-opus-4-7',
      messages: [{ role: 'user', content: 'hi' }],
      maxTokens: 100,
      apiKey: 'sk',
    });

    const init = fetchSpy.mock.calls[0][1];
    const sentBody = JSON.parse((init?.body as string) ?? '{}');
    expect(sentBody).not.toHaveProperty('system');
    expect(sentBody).not.toHaveProperty('temperature');
    fetchSpy.mockRestore();
  });

  it('forwards system + temperature when set', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeFetchResponse(200, {
        id: 'm', content: [{ type: 'text', text: 'ok' }], stop_reason: 'stop',
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    );

    await callAnthropic({
      model: 'claude-opus-4-7',
      messages: [{ role: 'user', content: 'hi' }],
      system: 'be helpful',
      temperature: 0.3,
      maxTokens: 100,
      apiKey: 'sk',
    });

    const init = fetchSpy.mock.calls[0][1];
    const sentBody = JSON.parse((init?.body as string) ?? '{}');
    expect(sentBody.system).toBe('be helpful');
    expect(sentBody.temperature).toBe(0.3);
    fetchSpy.mockRestore();
  });

  it('sends the right auth headers', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeFetchResponse(200, {
        id: 'm', content: [{ type: 'text', text: 'ok' }], stop_reason: 'stop',
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    );

    await callAnthropic({
      model: 'claude-opus-4-7',
      messages: [{ role: 'user', content: 'hi' }],
      maxTokens: 100,
      apiKey: 'sk-ant-real-key',
    });

    const init = fetchSpy.mock.calls[0][1];
    const headers = init?.headers as Record<string, string>;
    expect(headers['x-api-key']).toBe('sk-ant-real-key');
    expect(headers['anthropic-version']).toBe('2023-06-01');
    expect(headers['Content-Type']).toBe('application/json');
    fetchSpy.mockRestore();
  });
});
