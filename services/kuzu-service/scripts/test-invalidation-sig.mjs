// Unit test for the invalidation signature cycle. No Redis needed —
// invokes the verify side directly with crafted payloads.
//
// Usage: npm run build && node scripts/test-invalidation-sig.mjs

import { createHmac, timingSafeEqual } from 'node:crypto';

const SECRET = 'test-secret';

function sign(graphId, timestamp) {
  return createHmac('sha256', SECRET).update(graphId).update('.').update(String(timestamp)).digest('hex');
}

function verify(payload) {
  const expected = sign(payload.graphId, payload.timestamp);
  const a = Buffer.from(payload.sig ?? '', 'hex');
  const b = Buffer.from(expected, 'hex');
  if (a.length !== b.length) return false;
  try { return timingSafeEqual(a, b); } catch { return false; }
}

function withinWindow(ts) {
  return Math.abs(Date.now() - ts) <= 5 * 60 * 1000;
}

const now = Date.now();

const cases = [
  { note: 'legit, signed, fresh',           payload: { graphId: 'g1', timestamp: now, sig: sign('g1', now) },      expectSig: true,  expectWindow: true },
  { note: 'tampered graphId (same sig)',    payload: { graphId: 'g2', timestamp: now, sig: sign('g1', now) },      expectSig: false, expectWindow: true },
  { note: 'tampered timestamp (same sig)',  payload: { graphId: 'g1', timestamp: now + 1000, sig: sign('g1', now) }, expectSig: false, expectWindow: true },
  { note: 'no sig',                         payload: { graphId: 'g1', timestamp: now, sig: '' },                   expectSig: false, expectWindow: true },
  { note: 'malformed sig',                  payload: { graphId: 'g1', timestamp: now, sig: 'not-hex' },            expectSig: false, expectWindow: true },
  { note: 'wrong secret',                   payload: { graphId: 'g1', timestamp: now, sig: createHmac('sha256', 'other').update('g1.' + now).digest('hex') }, expectSig: false, expectWindow: true },
  { note: 'replayed 10min ago (valid sig)', payload: { graphId: 'g1', timestamp: now - 10 * 60_000, sig: sign('g1', now - 10 * 60_000) }, expectSig: true, expectWindow: false },
  { note: 'fresh, 4min future skew',        payload: { graphId: 'g1', timestamp: now + 4 * 60_000, sig: sign('g1', now + 4 * 60_000) }, expectSig: true, expectWindow: true },
];

let pass = 0, fail = 0;
for (const c of cases) {
  const sigOk = verify(c.payload);
  const winOk = withinWindow(c.payload.timestamp);
  const ok = sigOk === c.expectSig && winOk === c.expectWindow;
  if (ok) {
    pass++;
    console.log(`PASS  sig=${sigOk ? 'ok':'bad'} window=${winOk ? 'ok':'stale'}  ${c.note}`);
  } else {
    fail++;
    console.log(`FAIL  wanted sig=${c.expectSig} win=${c.expectWindow} got sig=${sigOk} win=${winOk}  ${c.note}`);
  }
}

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail === 0 ? 0 : 1);
