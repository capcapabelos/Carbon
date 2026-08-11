// scripts/bridge/c3-diag-nulos2.ts
//
// Refinamiento del corruptor `nulo-distinto-preserva`. Hay una INCONSISTENCIA en los
// propios datos de C3 que hay que explicar antes de recomendar nada:
//
//   `DELETE … WHERE s <> 'a'`          → borró la fila NULL   ⛔
//   `DELETE … WHERE s NOT IN ('a',NULL)` → NO borró nada       ✅
//
// Las dos son UNKNOWN sobre la fila NULL. La diferencia candidata: en la 1ª hay
// **alguna fila con predicado TRUE** (y por tanto una reescritura real de ficheros);
// en la 2ª no hay ninguna, y el motor puede haber cortocircuitado a «no borres nada».
//
// Si la hipótesis es correcta, el fallo aparece **sólo cuando el DELETE reescribe**.
// Eso cambia la recomendación: no es «los NULL se pierden», es «los NULL se pierden
// cuando el borrado toca de verdad», que es el caso habitual.

import { createHmac } from 'node:crypto';

const BASE = 'http://127.0.0.1:18080';
const SECRETO = process.env.BRIDGE_JWT_SECRET ?? '';
const WS = process.env.WORKSPACE_ID ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const T = 'main.default.`c3_corpus_txt`';
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function tok() {
  const a = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub: 'c3-diag2', workspaceId: WS, aud: 'carbon-bridge', iat: a, exp: a + 900 });
  return `${h}.${b}.${createHmac('sha256', SECRETO).update(`${h}.${b}`).digest('base64url')}`;
}
async function ej(sql: string) {
  const r = await fetch(`${BASE}/v1/statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tok()}` },
    body: JSON.stringify({ statement: sql, wait_timeout_s: 45 }),
  });
  const t = await r.text();
  if (!r.ok) return `HTTP ${r.status}`;
  const c: any = JSON.parse(t);
  return c.status === 'SUCCEEDED' ? JSON.stringify(c.result?.rows) : `⛔ ${String(c.error).slice(0, 100)}`;
}
async function sembrar() {
  await ej(`DELETE FROM ${T}`);
  await ej(`INSERT INTO ${T} VALUES (1, 'a'), (2, 'b'), (3, NULL)`);
}

/** Cada caso dice cuántas filas tienen predicado TRUE y qué debe quedar. */
const CASOS: Array<{ n: string; pred: string; hayTrue: boolean; debeQuedar: string }> = [
  { n: "s <> 'a'          (1 TRUE)", pred: `s <> 'a'`, hayTrue: true, debeQuedar: '1 y 3' },
  { n: "s <> 'zzz'        (2 TRUE)", pred: `s <> 'zzz'`, hayTrue: true, debeQuedar: 'sólo 3' },
  { n: "s <> 'a' AND s <> 'b'  (0 TRUE)", pred: `s <> 'a' AND s <> 'b'`, hayTrue: false, debeQuedar: '1, 2 y 3' },
  { n: "s > 'a'           (1 TRUE)", pred: `s > 'a'`, hayTrue: true, debeQuedar: '1 y 3' },
  { n: "s NOT IN ('a',NULL) (0 TRUE)", pred: `s NOT IN ('a', NULL)`, hayTrue: false, debeQuedar: '1, 2 y 3' },
  // ── las dos que DECIDEN la mitigación ───────────────────────────────────────
  { n: "s != 'a'          (1 TRUE)", pred: `s != 'a'`, hayTrue: true, debeQuedar: '1 y 3' },
  { n: "NOT (s = 'a')     (1 TRUE)", pred: `NOT (s = 'a')`, hayTrue: true, debeQuedar: '1 y 3' },
  { n: "s <> 'a' AND s IS NOT NULL", pred: `s <> 'a' AND s IS NOT NULL`, hayTrue: true, debeQuedar: '1 y 3' },
  // ── P·6·0 · los que iba a dar por seguros SIN MEDIRLOS ───────────────────────
  // El detector de P·6 se construye sobre la forma `NOT ('col = val)`. Estas dos
  // deciden su alcance, y suponerlas sería el error que este approach existe para no
  // repetir.
  { n: "NOT (s > 'a')      ¿negación de OTRA cosa?", pred: `NOT (s > 'a')`, hayTrue: true, debeQuedar: '1 y 3' },
  { n: "NOT (s <> 'a')     ¿doble negación?", pred: `NOT (s <> 'a')`, hayTrue: true, debeQuedar: '2 y 3' },
  { n: "id <> 1 AND s = 'b'  ¿compuesto?", pred: `id <> 1 AND s = 'b'`, hayTrue: true, debeQuedar: '1 y 3' },
];

async function main() {
  console.log('\n⭐ ¿el fallo aparece SÓLO cuando el DELETE reescribe de verdad?\n');
  console.log('   siembra: (1,\'a\') (2,\'b\') (3,NULL) — la 3 debe SOBREVIVIR siempre\n');
  console.log(`   ${'predicado'.padEnd(36)} ${'¿alguna TRUE?'.padEnd(14)} ${'queda'.padEnd(22)} ¿sobrevive la 3?`);
  console.log(`   ${'─'.repeat(36)} ${'─'.repeat(14)} ${'─'.repeat(22)} ${'─'.repeat(16)}`);
  for (const c of CASOS) {
    await sembrar();
    await ej(`DELETE FROM ${T} WHERE ${c.pred}`);
    const q = await ej(`SELECT id FROM ${T} ORDER BY id`);
    const sobrevive = q.includes('3');
    console.log(`   ${c.n.padEnd(36)} ${(c.hayTrue ? 'sí' : 'no').padEnd(14)} ${q.padEnd(22)} ${sobrevive ? 'SÍ ✅' : 'NO ⛔'}   (esperado: ${c.debeQuedar})`);
  }
  await sembrar();
  console.log('');
}
main();
