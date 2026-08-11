/**
 * ⭐⭐ P·6·0 · ¿cómo se ve en el PLAN cada forma del predicado de un DELETE?
 *
 *   BRIDGE_JWT_SECRET=… npx tsx scripts/bridge/p6-0-formas-del-predicado.ts
 *
 * ── QUÉ SE DECIDE AQUÍ ───────────────────────────────────────────────────────
 *
 * C3 caracterizó el corruptor: **la NEGACIÓN DE UNA IGUALDAD** en un `DELETE` borra
 * también las filas donde el predicado es UNKNOWN (las que tienen NULL). Las tres
 * formas —`<>`, `!=`, `NOT (=)`— fallan; `>`, `NOT IN` y `… AND col IS NOT NULL` no.
 *
 * Para poder DETECTARLO hay que saber cómo lo escribe el plan, y sobre todo **qué NO
 * debe disparar**. Un detector construido sobre lo que yo imagine que dice el plan es
 * exactamente el error que este approach existe para no repetir.
 *
 * Sale 0 siempre: es una MEDICIÓN, no un gate.
 */
import { createHash, createHmac } from 'node:crypto';

const BASE = process.env.BRIDGE_URL ?? 'http://127.0.0.1:18080';
const SECRETO = process.env.BRIDGE_JWT_SECRET ?? '';
const WS = process.env.WORKSPACE_ID ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const T = 'main.default.`c3_corpus_txt`';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function tok() {
  const a = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub: 'p6-0', workspaceId: WS, aud: 'carbon-bridge', iat: a, exp: a + 900 });
  return `${h}.${b}.${createHmac('sha256', SECRETO).update(`${h}.${b}`).digest('base64url')}`;
}
async function parsed(sql: string): Promise<string> {
  const r = await fetch(`${BASE}/v1/statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tok()}` },
    body: JSON.stringify({ statement: `EXPLAIN EXTENDED ${sql}`, wait_timeout_s: 45 }),
  });
  const t = await r.text();
  if (!r.ok) return `HTTP ${r.status}`;
  const c: any = JSON.parse(t);
  if (c.status !== 'SUCCEEDED') return `⛔ ${String(c.error).slice(0, 120)}`;
  const txt = (c.result?.rows ?? []).map((f: any[]) => String(f[0])).join('\n');
  const i = txt.indexOf('== Parsed Logical Plan ==');
  if (i < 0) return txt.slice(0, 120);
  const resto = txt.slice(i + 25);
  const j = resto.indexOf('== ');
  return (j < 0 ? resto : resto.slice(0, j)).trim().split('\n')[0]!.replace(/#\d+/g, '#N');
}

/** `peligro` = C3 midió que ESTA forma borra las filas con NULL. */
const CASOS: Array<{ n: string; pred: string; peligro: boolean }> = [
  { n: "s <> 'a'", pred: "s <> 'a'", peligro: true },
  { n: "s != 'a'", pred: "s != 'a'", peligro: true },
  { n: "NOT (s = 'a')", pred: "NOT (s = 'a')", peligro: true },
  { n: "s <> 'a' AND s IS NOT NULL", pred: "s <> 'a' AND s IS NOT NULL", peligro: false },
  { n: "s > 'a'", pred: "s > 'a'", peligro: false },
  { n: "s = 'a'", pred: "s = 'a'", peligro: false },
  { n: "s IS NULL", pred: 's IS NULL', peligro: false },
  { n: "s NOT IN ('a')", pred: "s NOT IN ('a')", peligro: false },
  { n: "id <> 1 AND s = 'b'", pred: "id <> 1 AND s = 'b'", peligro: true },
  { n: "NOT (s <> 'a')", pred: "NOT (s <> 'a')", peligro: false },
  { n: "s <=> 'a'", pred: "s <=> 'a'", peligro: false },
  { n: "NOT (s > 'a')", pred: "NOT (s > 'a')", peligro: false },
];

async function main() {
  if (!SECRETO) { console.error('Falta BRIDGE_JWT_SECRET'); process.exit(2); }
  console.log('\n⭐⭐ P·6·0 · la forma del predicado en el plan\n');
  console.log(`   ${'predicado escrito'.padEnd(30)} ${'¿borra NULLs? (C3)'.padEnd(20)} raíz del plan`);
  console.log(`   ${'─'.repeat(30)} ${'─'.repeat(20)} ${'─'.repeat(50)}`);
  for (const c of CASOS) {
    const p = await parsed(`DELETE FROM ${T} WHERE ${c.pred}`);
    console.log(`   ${c.n.padEnd(30)} ${(c.peligro ? '⛔ SÍ' : '✅ no').padEnd(20)} ${p.slice(0, 70)}`);
  }
  console.log('');
}
main();
