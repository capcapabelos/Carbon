// components/workspace/tabs/studio/mlclassic/snippetBuilders.ts
//
// Per-language code snippet builders for the Predict endpoint card.
// Pure functions, no React — kept separate from LiveDeploymentTab so
// they're trivially unit-testable and tabs can be added later
// (Go, Ruby, etc.) without touching the component.
//
// Output convention: each builder returns a copy-paste-ready snippet
// that, when the bearer is a real token, executes a working request
// against /api/ml/predict/<modelName>@<alias>.

import type { ApiKey } from '@/lib/api-keys/types';

export type SnippetLanguage = 'curl' | 'python' | 'javascript';

export const SNIPPET_LANGUAGES: ReadonlyArray<{
  id: SnippetLanguage;
  label: string;
}> = [
  { id: 'curl',       label: 'cURL' },
  { id: 'python',     label: 'Python' },
  { id: 'javascript', label: 'JavaScript' },
];

export interface SnippetInput {
  origin: string;
  modelName: string;
  alias: string;        // e.g. '@staging' (leading @)
  inputExample: unknown | null;
  apiKey: ApiKey | null;
  realToken: string | null;
}

// ──────────────────────────────────────────────────────────────────
// Shared helpers
// ──────────────────────────────────────────────────────────────────

const PLACEHOLDER_BODY = {
  instances: [{ feature_1: 1.0, feature_2: 'a' }],
};

/** Render the Bearer header value given what we know about the key:
 *   - realToken populated   → full sk_live_… (just-created in session)
 *   - key only              → prefix...<your-secret>...last4 placeholder
 *                             so the user sees WHICH key shape goes here
 *   - neither               → generic <YOUR_API_KEY>
 *
 * Exported so the contextual-hint UI can derive a parallel message
 * from the same source of truth.
 */
export function bearerValue(
  apiKey: ApiKey | null,
  realToken: string | null,
): string {
  if (realToken) return realToken;
  if (apiKey) return `${apiKey.prefix}...<your-secret>...${apiKey.last4}`;
  return '<YOUR_API_KEY>';
}

function predictUrl(origin: string, modelName: string, alias: string): string {
  const aliasNoAt = alias.replace(/^@/, '');
  const slug = encodeURIComponent(`${modelName}@${aliasNoAt}`);
  return `${origin}/api/ml/predict/${slug}`;
}

function resolvedBody(inputExample: unknown | null): unknown {
  return inputExample ?? PLACEHOLDER_BODY;
}

// ──────────────────────────────────────────────────────────────────
// cURL
// ──────────────────────────────────────────────────────────────────

export function buildCurlSnippet(input: SnippetInput): string {
  const url = predictUrl(input.origin, input.modelName, input.alias);
  const body = resolvedBody(input.inputExample);
  // Indent body lines by 2 chars so the curl reads naturally.
  const prettyBody = JSON.stringify(body, null, 2)
    .split('\n')
    .map((line, i) => (i === 0 ? line : `  ${line}`))
    .join('\n');
  return `curl -X POST '${url}' \\
  -H 'Authorization: Bearer ${bearerValue(input.apiKey, input.realToken)}' \\
  -H 'Content-Type: application/json' \\
  -d '${prettyBody}'`;
}

// ──────────────────────────────────────────────────────────────────
// Python  (uses `requests`, stdlib-adjacent: ubiquitous, no extras)
// ──────────────────────────────────────────────────────────────────

export function buildPythonSnippet(input: SnippetInput): string {
  const url = predictUrl(input.origin, input.modelName, input.alias);
  const body = resolvedBody(input.inputExample);
  // Python uses single quotes by default for strings, but JSON-style
  // dict literal is also valid Python. We dump JSON then it works as
  // a Python dict literal because keys are strings and values are
  // JSON-compatible. Indent 4 (PEP 8 reads better in copy-paste).
  const prettyBody = JSON.stringify(body, null, 4)
    .split('\n')
    .map((line, i) => (i === 0 ? line : `    ${line}`))
    .join('\n');
  return `import requests

response = requests.post(
    '${url}',
    headers={
        'Authorization': 'Bearer ${bearerValue(input.apiKey, input.realToken)}',
        'Content-Type': 'application/json',
    },
    json=${prettyBody},
)
print(response.json())`;
}

// ──────────────────────────────────────────────────────────────────
// JavaScript / Node  (fetch — modern, no deps)
// ──────────────────────────────────────────────────────────────────

export function buildJavaScriptSnippet(input: SnippetInput): string {
  const url = predictUrl(input.origin, input.modelName, input.alias);
  const body = resolvedBody(input.inputExample);
  const prettyBody = JSON.stringify(body, null, 2)
    .split('\n')
    .map((line, i) => (i === 0 ? line : `  ${line}`))
    .join('\n');
  return `const response = await fetch('${url}', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer ${bearerValue(input.apiKey, input.realToken)}',
    'Content-Type': 'application/json',
  },
  body: JSON.stringify(${prettyBody}),
});
const data = await response.json();
console.log(data);`;
}

// ──────────────────────────────────────────────────────────────────
// Dispatch
// ──────────────────────────────────────────────────────────────────

export function buildSnippet(
  lang: SnippetLanguage,
  input: SnippetInput,
): string {
  switch (lang) {
    case 'curl':       return buildCurlSnippet(input);
    case 'python':     return buildPythonSnippet(input);
    case 'javascript': return buildJavaScriptSnippet(input);
    default: {
      // Exhaustiveness check — if a new language is added without a
      // branch, TS makes the next line a compile error.
      const _exhaustive: never = lang;
      throw new Error(`[snippetBuilders] unsupported language: ${_exhaustive}`);
    }
  }
}
