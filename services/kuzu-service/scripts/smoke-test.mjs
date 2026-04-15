// Quick smoke test for HMAC-protected endpoints. Not a unit test —
// just a curl-equivalent that signs payloads correctly.
//
// Usage: node test-hmac.mjs

import { createHmac } from 'node:crypto';

const SECRET = process.env.KUZU_AUTH_SECRET || 'dev';
const PORT = process.env.PORT || 3098;
const BASE = `http://localhost:${PORT}`;

function sign(ts, body) {
  return createHmac('sha256', SECRET).update(String(ts)).update('.').update(body).digest('hex');
}

async function call(path, body, opts = {}) {
  const raw = JSON.stringify(body);
  const ts = opts.ts ?? Date.now();
  const sig = opts.badSig ? 'deadbeef'.repeat(8) : sign(ts, raw);
  const headers = {
    'content-type': 'application/json',
    ...(opts.skipAuth ? {} : { 'x-kuzu-auth': sig, 'x-kuzu-timestamp': String(ts) }),
  };
  const r = await fetch(`${BASE}${path}`, { method: 'POST', headers, body: raw });
  const text = await r.text();
  return { status: r.status, body: text };
}

const T0 = Date.now();
const cases = [
  ['valid signature, /evict missing graphId',
    () => call('/evict', {}),
    400],
  ['valid signature, /evict OK',
    () => call('/evict', { graphId: 'fake-id-not-cached' }),
    200],
  ['no signature header',
    () => call('/evict', { graphId: 'x' }, { skipAuth: true }),
    401],
  ['bad signature',
    () => call('/evict', { graphId: 'x' }, { badSig: true }),
    401],
  ['expired timestamp (10 min ago)',
    () => call('/evict', { graphId: 'x' }, { ts: Date.now() - 10 * 60_000 }),
    401],
  ['/query missing cypher',
    () => call('/query', { graphId: 'x' }),
    400],
];

let pass = 0, fail = 0;
for (const [name, fn, expected] of cases) {
  try {
    const { status, body } = await fn();
    const ok = status === expected;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${status} (want ${expected})  ${name}`);
    if (!ok) console.log('       body:', body.slice(0, 200));
    ok ? pass++ : fail++;
  } catch (e) {
    fail++;
    console.log(`FAIL  threw  ${name}: ${e.message}`);
  }
}

console.log(`\n${pass}/${pass + fail} passed in ${Date.now() - T0}ms`);
process.exit(fail === 0 ? 0 : 1);
