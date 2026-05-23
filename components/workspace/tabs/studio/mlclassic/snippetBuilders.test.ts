// snippetBuilders.test.ts — pin the public contract of the snippet
// builders so refactors don't silently change what users see in the
// dashboard. Pure functions, no runtime, fast tests.

import { describe, expect, it } from 'vitest';

import {
  bearerValue,
  buildCurlSnippet,
  buildJavaScriptSnippet,
  buildPythonSnippet,
  buildSnippet,
  SNIPPET_LANGUAGES,
  type SnippetInput,
} from './snippetBuilders';
import type { ApiKey } from '@/lib/api-keys/types';

const FAKE_KEY: ApiKey = {
  id: 'k-1',
  workspaceId: 'ws-1',
  name: 'Production',
  prefix: 'sk_live_abc1',
  last4: 'xyz9',
  scopes: ['*'],
  createdBy: 'user-1',
  createdAt: '2026-05-01T00:00:00.000Z',
  lastUsedAt: null,
  revokedAt: null,
};

const BASE: SnippetInput = {
  origin: 'https://app.nodeworkspace.com',
  modelName: 'churn',
  alias: '@staging',
  inputExample: { instances: [{ feature_a: 42 }] },
  apiKey: null,
  realToken: null,
};

// ──────────────────────────────────────────────────────────────────
// bearerValue — three-state contract
// ──────────────────────────────────────────────────────────────────

describe('bearerValue', () => {
  it('returns the real token when provided', () => {
    expect(bearerValue(FAKE_KEY, 'sk_live_REALTOKEN'))
      .toBe('sk_live_REALTOKEN');
  });

  it('returns prefix...<your-secret>...last4 when only key is known', () => {
    expect(bearerValue(FAKE_KEY, null))
      .toBe('sk_live_abc1...<your-secret>...xyz9');
  });

  it('returns generic placeholder when no key picked', () => {
    expect(bearerValue(null, null)).toBe('<YOUR_API_KEY>');
  });

  it('prefers realToken even when key is also present', () => {
    expect(bearerValue(FAKE_KEY, 'sk_live_ACTUAL'))
      .toBe('sk_live_ACTUAL');
  });
});

// ──────────────────────────────────────────────────────────────────
// URL composition — shared across all builders
// ──────────────────────────────────────────────────────────────────

describe('URL composition', () => {
  it('encodes name@alias correctly across all builders', () => {
    const out = buildCurlSnippet({ ...BASE, modelName: 'name with spaces' });
    expect(out).toContain('name%20with%20spaces%40staging');
  });

  it('strips leading @ from alias before composing', () => {
    const out = buildCurlSnippet(BASE);
    expect(out).toContain('churn%40staging');
    expect(out).not.toContain('%40%40');
  });
});

// ──────────────────────────────────────────────────────────────────
// cURL
// ──────────────────────────────────────────────────────────────────

describe('buildCurlSnippet', () => {
  it('emits a POST with Bearer + Content-Type headers', () => {
    const out = buildCurlSnippet({ ...BASE, apiKey: FAKE_KEY });
    expect(out).toMatch(/^curl -X POST/);
    expect(out).toContain(`'Authorization: Bearer ${bearerValue(FAKE_KEY, null)}'`);
    expect(out).toContain("'Content-Type: application/json'");
  });

  it('embeds the input example as the request body', () => {
    const out = buildCurlSnippet(BASE);
    expect(out).toContain('"feature_a": 42');
  });

  it('falls back to placeholder body when no input example attached', () => {
    const out = buildCurlSnippet({ ...BASE, inputExample: null });
    expect(out).toContain('"feature_1"');
    expect(out).toContain('"feature_2"');
  });
});

// ──────────────────────────────────────────────────────────────────
// Python
// ──────────────────────────────────────────────────────────────────

describe('buildPythonSnippet', () => {
  it('imports requests and calls requests.post', () => {
    const out = buildPythonSnippet({ ...BASE, apiKey: FAKE_KEY });
    expect(out).toContain('import requests');
    expect(out).toContain('requests.post(');
  });

  it('uses the Bearer header via the headers kwarg', () => {
    const out = buildPythonSnippet({ ...BASE, apiKey: FAKE_KEY });
    expect(out).toContain(`'Authorization': 'Bearer ${bearerValue(FAKE_KEY, null)}'`);
  });

  it('serialises the body under json= kwarg (not data=)', () => {
    const out = buildPythonSnippet(BASE);
    expect(out).toMatch(/json=\{/);
  });

  it('indents the body with 4 spaces (PEP 8)', () => {
    const out = buildPythonSnippet({
      ...BASE,
      inputExample: { instances: [{ a: 1 }] },
    });
    expect(out).toMatch(/    "instances":/);
  });
});

// ──────────────────────────────────────────────────────────────────
// JavaScript
// ──────────────────────────────────────────────────────────────────

describe('buildJavaScriptSnippet', () => {
  it('uses fetch + await pattern', () => {
    const out = buildJavaScriptSnippet({ ...BASE, apiKey: FAKE_KEY });
    expect(out).toContain('await fetch(');
    expect(out).toContain('await response.json()');
  });

  it('serialises body via JSON.stringify(...)', () => {
    const out = buildJavaScriptSnippet(BASE);
    expect(out).toContain('body: JSON.stringify(');
  });

  it('passes method POST + Bearer header', () => {
    const out = buildJavaScriptSnippet({ ...BASE, apiKey: FAKE_KEY });
    expect(out).toContain("method: 'POST'");
    expect(out).toContain(`'Authorization': 'Bearer ${bearerValue(FAKE_KEY, null)}'`);
  });
});

// ──────────────────────────────────────────────────────────────────
// Dispatch + language registry
// ──────────────────────────────────────────────────────────────────

describe('buildSnippet — dispatch', () => {
  it('SNIPPET_LANGUAGES is exhaustive: every id resolves via buildSnippet', () => {
    for (const { id } of SNIPPET_LANGUAGES) {
      const out = buildSnippet(id, BASE);
      expect(typeof out).toBe('string');
      expect(out.length).toBeGreaterThan(20);
    }
  });

  it('curl branch matches buildCurlSnippet directly', () => {
    expect(buildSnippet('curl', BASE)).toBe(buildCurlSnippet(BASE));
  });

  it('python branch matches buildPythonSnippet directly', () => {
    expect(buildSnippet('python', BASE)).toBe(buildPythonSnippet(BASE));
  });

  it('javascript branch matches buildJavaScriptSnippet directly', () => {
    expect(buildSnippet('javascript', BASE)).toBe(buildJavaScriptSnippet(BASE));
  });
});
