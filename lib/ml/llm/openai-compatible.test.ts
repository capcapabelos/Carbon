// lib/ml/llm/openai-compatible.test.ts
//
// Adapter tests for OpenAI + xAI (single codebase, two baseURLs).
// Covers wire-shape transformation (system inline in messages[],
// Bearer auth), response extraction (choices[0] + cached_tokens),
// the 4 error categories, and the xAI baseURL switch.

import { describe, expect, it, vi } from 'vitest';
import { callOpenAICompatible, OpenAIError } from './openai-compatible';


function makeResponse(status: number, body: string | Record<string, unknown>): Response {
  const bodyStr = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(bodyStr, { status });
}

function baseInput(overrides: Record<string, unknown> = {}) {
  return {
    provider: 'openai' as const,
    model: 'gpt-4o',
    messages: [{ role: 'user' as const, content: 'hi' }],
    maxTokens: 100,
    apiKey: 'sk-test',
    ...overrides,
  };
}

const OK_RESPONSE = {
  id: 'chatcmpl-abc',
  choices: [{
    index: 0,
    message: { role: 'assistant', content: 'Because of Rayleigh scattering.' },
    finish_reason: 'stop',
  }],
  usage: {
    prompt_tokens: 12,
    completion_tokens: 7,
    prompt_tokens_details: { cached_tokens: 0 },
  },
};


// ──────────────────────────────────────────────────────────────────
// Happy path
// ──────────────────────────────────────────────────────────────────


describe('callOpenAICompatible — happy path', () => {
  it('returns normalised result with usage', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeResponse(200, OK_RESPONSE),
    );

    const result = await callOpenAICompatible(baseInput());

    expect(result.text).toBe('Because of Rayleigh scattering.');
    expect(result.finishReason).toBe('stop');
    expect(result.usage.promptTokens).toBe(12);
    expect(result.usage.completionTokens).toBe(7);
    expect(result.usage.cacheReadTokens).toBe(0);
    expect(result.usage.cacheWriteTokens).toBe(0);
    expect(result.upstreamMessageId).toBe('chatcmpl-abc');
    fetchSpy.mockRestore();
  });

  it('extracts cached_tokens from prompt_tokens_details', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeResponse(200, {
        ...OK_RESPONSE,
        usage: {
          prompt_tokens: 5000,
          completion_tokens: 100,
          prompt_tokens_details: { cached_tokens: 4000 },
        },
      }),
    );
    const result = await callOpenAICompatible(baseInput());
    expect(result.usage.cacheReadTokens).toBe(4000);
    // OpenAI doesn't report a cache write count — must stay 0
    expect(result.usage.cacheWriteTokens).toBe(0);
    fetchSpy.mockRestore();
  });

  it('handles tool_calls finish_reason with empty content', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeResponse(200, {
        id: 'chatcmpl-tool',
        choices: [{
          message: { role: 'assistant', content: null },  // tool_calls path
          finish_reason: 'tool_calls',
        }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      }),
    );
    const result = await callOpenAICompatible(baseInput());
    expect(result.text).toBe('');   // null → '' for stable string contract
    expect(result.finishReason).toBe('tool_calls');
    fetchSpy.mockRestore();
  });
});


// ──────────────────────────────────────────────────────────────────
// Wire shape — what we SEND
// ──────────────────────────────────────────────────────────────────


describe('callOpenAICompatible — request shape', () => {
  it('hits the OpenAI base URL with Bearer auth', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeResponse(200, OK_RESPONSE),
    );

    await callOpenAICompatible(baseInput({ apiKey: 'sk-real-key' }));

    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer sk-real-key');
    expect(headers['Content-Type']).toBe('application/json');
    fetchSpy.mockRestore();
  });

  it('routes xAI requests to api.x.ai', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeResponse(200, OK_RESPONSE),
    );

    await callOpenAICompatible(baseInput({ provider: 'xai', apiKey: 'xai-key', model: 'grok-3' }));

    const [url] = fetchSpy.mock.calls[0];
    expect(url).toBe('https://api.x.ai/v1/chat/completions');
    fetchSpy.mockRestore();
  });

  it('puts system prompt as the first messages[] entry (not top-level)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeResponse(200, OK_RESPONSE),
    );

    await callOpenAICompatible(baseInput({
      system: 'be terse',
      messages: [{ role: 'user', content: 'hi' }],
    }));

    const init = fetchSpy.mock.calls[0][1];
    const body = JSON.parse((init?.body as string) ?? '{}');
    expect(body).not.toHaveProperty('system');   // NOT top-level
    expect(body.messages).toEqual([
      { role: 'system', content: 'be terse' },
      { role: 'user',   content: 'hi' },
    ]);
    fetchSpy.mockRestore();
  });

  it('omits temperature when not provided', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeResponse(200, OK_RESPONSE),
    );
    await callOpenAICompatible(baseInput());
    const init = fetchSpy.mock.calls[0][1];
    const body = JSON.parse((init?.body as string) ?? '{}');
    expect(body).not.toHaveProperty('temperature');
    expect(body.max_tokens).toBe(100);
    fetchSpy.mockRestore();
  });
});


// ──────────────────────────────────────────────────────────────────
// Errors
// ──────────────────────────────────────────────────────────────────


describe('callOpenAICompatible — error mapping', () => {
  it('maps 400 → INVALID_REQUEST', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeResponse(400, { error: { type: 'invalid_request', message: 'bad messages' } }),
    );
    await expect(callOpenAICompatible(baseInput())).rejects.toMatchObject({
      kind: 'INVALID_REQUEST', status: 400, message: 'bad messages',
    });
    fetchSpy.mockRestore();
  });

  it('maps 401 → AUTH_FAILED', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeResponse(401, { error: { message: 'invalid key' } }),
    );
    await expect(callOpenAICompatible(baseInput())).rejects.toMatchObject({ kind: 'AUTH_FAILED' });
    fetchSpy.mockRestore();
  });

  it('maps 429 → RATE_LIMITED', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeResponse(429, { error: { message: 'slow down' } }),
    );
    await expect(callOpenAICompatible(baseInput())).rejects.toMatchObject({ kind: 'RATE_LIMITED' });
    fetchSpy.mockRestore();
  });

  it('maps 5xx → UPSTREAM_ERROR', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeResponse(503, 'service unavailable'),
    );
    await expect(callOpenAICompatible(baseInput())).rejects.toMatchObject({ kind: 'UPSTREAM_ERROR' });
    fetchSpy.mockRestore();
  });

  it('throws OpenAIError with bodyPreview attached', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeResponse(500, 'detailed stack trace here'),
    );
    let caught: OpenAIError | null = null;
    try { await callOpenAICompatible(baseInput()); } catch (e) { caught = e as OpenAIError; }
    expect(caught).toBeInstanceOf(OpenAIError);
    expect(caught?.upstreamBodyPreview).toContain('detailed stack trace');
    fetchSpy.mockRestore();
  });

  it('maps invalid JSON in 200 → INVALID_RESPONSE', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('not json', { status: 200 }),
    );
    await expect(callOpenAICompatible(baseInput())).rejects.toMatchObject({
      kind: 'INVALID_RESPONSE',
    });
    fetchSpy.mockRestore();
  });
});
