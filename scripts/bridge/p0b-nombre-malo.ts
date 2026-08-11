// scripts/bridge/p0b-nombre-malo.ts
//
// P·0·b — ¿es ④ un bloqueante de verdad?
//
// El gate P·0 marcó rojo porque `EXPLAIN` de una tabla inexistente NO falla. Pero la
// pregunta que importa no es «¿valida Spark el nombre?» — **eso lo hace Index, y debe
// hacerlo Index**: es NUESTRO catálogo el que decide qué existe y de quién es.
//
// La pregunta correcta es: **¿el plan sigue NOMBRANDO lo que la query referencia?**
// Si sí, C funciona igual: Spark dice QUÉ se toca, Index dice SI se puede.
// Y hay una segunda: ¿qué pasa con SQL sintácticamente roto?

import { createHmac } from 'node:crypto';

const BASE = 'http://127.0.0.1:18080';
const SECRETO = process.env.BRIDGE_JWT_SECRET ?? '';
const WS = process.env.WORKSPACE_ID ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function tok() {
  const a = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub: 'p0b', workspaceId: WS, aud: 'carbon-bridge', iat: a, exp: a + 900 });
  return `${h}.${b}.${createHmac('sha256', SECRETO).update(`${h}.${b}`).digest('base64url')}`;
}
async function ej(sql: string) {
  const r = await fetch(`${BASE}/v1/statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tok()}` },
    body: JSON.stringify({ statement: sql, wait_timeout_s: 45 }),
  });
  const t = await r.text();
  if (!r.ok) return { ok: false, txt: `HTTP ${r.status}` };
  const c: any = JSON.parse(t);
  if (c.status !== 'SUCCEEDED') return { ok: false, txt: String(c.error).slice(0, 200) };
  return { ok: true, txt: (c.result?.rows ?? []).map((f: any[]) => String(f[0])).join('\n') };
}

const CASOS: Array<{ n: string; sql: string; busca: string }> = [
  { n: 'tabla inexistente (SELECT)', sql: 'EXPLAIN EXTENDED SELECT * FROM main.default.`no_existe_jamas`', busca: 'no_existe_jamas' },
  { n: 'tabla inexistente (DELETE)', sql: 'EXPLAIN EXTENDED DELETE FROM main.default.`no_existe_jamas` WHERE 1=1', busca: 'no_existe_jamas' },
  { n: 'columna inexistente', sql: 'EXPLAIN EXTENDED SELECT columna_fantasma FROM main.default.`c3_corpus_num`', busca: 'columna_fantasma' },
  { n: 'SQL SINTÁCTICAMENTE ROTO', sql: 'EXPLAIN EXTENDED SELEC * FRM x', busca: '' },
  { n: 'función de tabla prohibida', sql: "EXPLAIN EXTENDED SELECT * FROM read_parquet('s3://x/y')", busca: 'read_parquet' },
];

async function main() {
  console.log('\n⭐ P·0·b · ¿sigue el plan NOMBRANDO lo que la query referencia?\n');
  for (const c of CASOS) {
    const r = await ej(c.sql);
    const nombra = c.busca ? r.txt.includes(c.busca) : false;
    console.log(`  ── ${c.n}`);
    console.log(`     ${r.ok ? 'EXPLAIN devolvió plan' : 'EXPLAIN FALLÓ'} · ${c.busca ? (nombra ? '✅ NOMBRA lo referenciado' : '⛔ NO lo nombra') : ''}`);
    console.log(`     │ ${r.txt.split('\n').slice(0, 3).join(' ⏎ ').slice(0, 180)}`);
    console.log('');
  }
}
main();
