// lib/ml/llm/google.test.ts
//
// Adapter tests for Gemini. Verifies:
//   - role 'assistant' translates to 'model'
//   - content: string wraps into parts: [{text}]
//   - system becomes top-level systemInstruction
//   - max_tokens / temperature land in generationConfig
//   - candidates[0].content.parts[*].text → flat text
//   - finishReason preserved (UPPERCASE)
//   - usageMetadata → usage (with cachedContentTokenCount)
//   - error mapping including SAFETY block → BLOCKED kind

import { describe, expect, it, vi } from 'vitest';
import { callGoogle, GoogleError, buildRequestBody } from './google';


function makeResponse(status: number, body: string | Record<string, unknown>): Response {
  const bodyStr = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(bodyStr, { status });
}

function baseInput(overrides: Record<string, unknown> = {}) {
  return {
    model: 'gemini-2.0-flash',
    messages: [{ role: 'user' as const, content: 'hi' }],
    maxTokens: 100,
    apiKey: 'gak-test',
    ...overrides,
  };
}

const OK_RESPONSE = {
  candidates: [{
    content: { role: 'model', parts: [{ text: 'Because of Rayleigh.' }] },
    finishReason: 'STOP',
  }],
  usageMetadata: {
    promptTokenCount: 12,
    candidatesTokenCount: 5,
    cachedContentTokenCount: 0,
    totalTokenCount: 17,
  },
};


// ──────────────────────────────────────────────────────────────────
// Wire shape — what we SEND
// ──────────────────────────────────────────────────────────────────


describe('buildRequestBody — input translation', () => {
  it('translates assistant role to model', () => {
    const body = buildRequestBody({
      model: 'gemini-2.0-flash',
      messages: [
        { role: 'user', content: 'q1' },
        { role: 'assistant', content: 'a1' },
        { role: 'user', content: 'q2' },
      ],
      maxTokens: 100,
      apiKey: 'k',
    });
    const contents = body.contents as Array<{ role: string; parts: Array<{ text: string }> }>;
    expect(contents).toEqual([
      { role: 'user',  parts: [{ text: 'q1' }] },
      { role: 'model', parts: [{ text: 'a1' }] },   // ← assistant renamed
      { role: 'user',  parts: [{ text: 'q2' }] },
    ]);
  });

  it('puts system at top-level as systemInstruction', () => {
    const body = buildRequestBody({
      model: 'gemini-2.0-flash',
      messages: [{ role: 'user', content: 'hi' }],
      system: 'be terse',
      maxTokens: 100,
      apiKey: 'k',
    });
    expect(body.systemInstruction).toEqual({ parts: [{ text: 'be terse' }] });
    // System is NOT in contents[]
    const contents = body.contents as Array<{ role: string }>;
    expect(contents.every((c) => c.role !== 'system')).toBe(true);
  });

  it('puts max_tokens + temperature in generationConfig', () => {
    const body = buildRequestBody({
      model: 'gemini-2.0-flash',
      messages: [{ role: 'user', content: 'hi' }],
      maxTokens: 256,
      temperature: 0.7,
      apiKey: 'k',
    });
    expect(body.generationConfig).toEqual({
      maxOutputTokens: 256,
      temperature: 0.7,
    });
    // NOT at top level
    expect(body).not.toHaveProperty('maxOutputTokens');
    expect(body).not.toHaveProperty('temperature');
  });

  it('omits empty messages so Gemini does not 400', () => {
    const body = buildRequestBody({
      model: 'gemini-2.0-flash',
      messages: [
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: '' },   // empty — drop
        { role: 'user', content: 'follow-up' },
      ],
      maxTokens: 100,
      apiKey: 'k',
    });
    const contents = body.contents as unknown[];
    expect(contents).toHaveLength(2);
  });

  it('omits systemInstruction when system is empty', () => {
    const body = buildRequestBody({
      model: 'gemini-2.0-flash',
      messages: [{ role: 'user', content: 'hi' }],
      maxTokens: 100,
      apiKey: 'k',
    });
    expect(body).not.toHaveProperty('systemInstruction');
  });
});


// ──────────────────────────────────────────────────────────────────
// Happy path
// ──────────────────────────────────────────────────────────────────


describe('callGoogle — happy path', () => {
  it('returns normalised result with usage', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeResponse(200, OK_RESPONSE),
    );

    const result = await callGoogle(baseInput());

    expect(result.text).toBe('Because of Rayleigh.');
    expect(result.finishReason).toBe('STOP');  // UPPERCASE preserved
    expect(result.usage.promptTokens).toBe(12);
    expect(result.usage.completionTokens).toBe(5);
    expect(result.usage.cacheReadTokens).toBe(0);
    expect(result.usage.cacheWriteTokens).toBe(0);
    fetchSpy.mockRestore();
  });

  it('hits the right URL with x-goog-api-key header', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeResponse(200, OK_RESPONSE),
    );

    await callGoogle(baseInput({ apiKey: 'real-google-key' }));

    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent',
    );
    const headers = init?.headers as Record<string, string>;
    expect(headers['x-goog-api-key']).toBe('real-google-key');
    expect(headers['Content-Type']).toBe('application/json');
    fetchSpy.mockRestore();
  });

  it('concatenates multiple parts in candidates[0]', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeResponse(200, {
        candidates: [{
          content: { role: 'model', parts: [
            { text: 'Part one. ' },
            { text: 'Part two.' },
          ] },
          finishReason: 'STOP',
        }],
        usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 5 },
      }),
    );

    const result = await callGoogle(baseInput());
    expect(result.text).toBe('Part one. Part two.');
    fetchSpy.mockRestore();
  });

  it('extracts cachedContentTokenCount as cacheReadTokens', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeResponse(200, {
        ...OK_RESPONSE,
        usageMetadata: {
          promptTokenCount: 10_000,
          candidatesTokenCount: 100,
          cachedContentTokenCount: 8_000,
        },
      }),
    );
    const result = await callGoogle(baseInput());
    expect(result.usage.cacheReadTokens).toBe(8_000);
    expect(result.usage.cacheWriteTokens).toBe(0);  // Gemini doesn't surface this
    fetchSpy.mockRestore();
  });

  it('handles SAFETY finish_reason with empty content', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeResponse(200, {
        candidates: [{
          content: { role: 'model', parts: [] },  // empty — safety blocked
          finishReason: 'SAFETY',
          safetyRatings: [],
        }],
        usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 0 },
      }),
    );
    const result = await callGoogle(baseInput());
    expect(result.text).toBe('');
    expect(result.finishReason).toBe('SAFETY');  // caller can branch
    fetchSpy.mockRestore();
  });
});


// ──────────────────────────────────────────────────────────────────
// Errors
// ──────────────────────────────────────────────────────────────────


describe('callGoogle — error mapping', () => {
  it('maps 400 INVALID_ARGUMENT non-safety → INVALID_REQUEST', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeResponse(400, {
        error: { code: 400, message: 'bad parts array', status: 'INVALID_ARGUMENT' },
      }),
    );
    await expect(callGoogle(baseInput())).rejects.toMatchObject({
      kind: 'INVALID_REQUEST', status: 400, message: 'bad parts array',
    });
    fetchSpy.mockRestore();
  });

  it('maps 400 SAFETY-keyword body → BLOCKED', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeResponse(400, {
        error: {
          code: 400,
          message: 'Prompt blocked due to SAFETY violation',
          status: 'INVALID_ARGUMENT',
        },
      }),
    );
    await expect(callGoogle(baseInput())).rejects.toMatchObject({
      kind: 'BLOCKED', status: 400,
    });
    fetchSpy.mockRestore();
  });

  it('maps 401 → AUTH_FAILED', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeResponse(401, { error: { message: 'invalid key' } }),
    );
    await expect(callGoogle(baseInput())).rejects.toMatchObject({ kind: 'AUTH_FAILED' });
    fetchSpy.mockRestore();
  });

  it('maps 429 → RATE_LIMITED', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeResponse(429, { error: { message: 'rate exceeded' } }),
    );
    await expect(callGoogle(baseInput())).rejects.toMatchObject({ kind: 'RATE_LIMITED' });
    fetchSpy.mockRestore();
  });

  it('maps 5xx → UPSTREAM_ERROR with bodyPreview', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      makeResponse(503, 'service unavailable'),
    );
    let caught: GoogleError | null = null;
    try { await callGoogle(baseInput()); } catch (e) { caught = e as GoogleError; }
    expect(caught?.kind).toBe('UPSTREAM_ERROR');
    expect(caught?.upstreamBodyPreview).toContain('service unavailable');
    fetchSpy.mockRestore();
  });
});
