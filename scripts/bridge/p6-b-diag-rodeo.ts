/**
 * P·6·b — ¿por qué el rodeo funciona por el PUENTE y falla por la PUERTA?
 *
 * El gate P·6 midió:
 *   · por el puente  `DELETE … WHERE s <> 'a' AND s IS NOT NULL`  → funciona (C3)
 *   · por la puerta  la misma sentencia                            → AnalysisException
 *
 * La puerta no manda el SQL del usuario: manda `plan.sql`, que lleva **un prólogo de
 * CTEs** (el alias al FQN lógico). La hipótesis es que ESO es lo que lo rompe — y si lo
 * es, el arreglo no es del guardián: es de la reescritura, o sea **P·5**.
 */
import { createHmac } from 'node:crypto';

const BASE = 'http://127.0.0.1:18080';
const S = process.env.BRIDGE_JWT_SECRET ?? '';
const WS = process.env.WORKSPACE_ID ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const T = 'main.default.`c3_corpus_txt`';
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function tok() {
  const a = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub: 'p6b', workspaceId: WS, aud: 'carbon-bridge', iat: a, exp: a + 900 });
  return `${h}.${b}.${createHmac('sha256', S).update(`${h}.${b}`).digest('base64url')}`;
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
  return c.status === 'SUCCEEDED' ? 'OK' : `⛔ ${String(c.error).replace(/\s+/g, ' ').slice(0, 130)}`;
}
const sembrar = async () => {
  await ej(`DELETE FROM ${T}`);
  await ej(`INSERT INTO ${T} VALUES (1, 'a'), (2, 'b'), (3, NULL)`);
};

const CASOS: Array<[string, string]> = [
  ['pelado, sin prólogo', `DELETE FROM ${T} WHERE s <> 'a' AND s IS NOT NULL`],
  ['CON prólogo de CTE (lo que manda la puerta)',
    'WITH `c3_corpus_txt` AS (SELECT * FROM main.default.`c3_corpus_txt`)\n'
    + `DELETE FROM ${T} WHERE s <> 'a' AND s IS NOT NULL`],
  ['pelado · sólo la desigualdad (el peligroso)', `DELETE FROM ${T} WHERE s <> 'a'`],
  ['CON prólogo · sólo la desigualdad',
    'WITH `c3_corpus_txt` AS (SELECT * FROM main.default.`c3_corpus_txt`)\n'
    + `DELETE FROM ${T} WHERE s <> 'a'`],
  ['pelado · el rodeo al revés', `DELETE FROM ${T} WHERE s IS NOT NULL AND s <> 'a'`],
  // ── ⭐⭐ LO QUE MANDA LA PUERTA DE VERDAD: destino PELADO + CTE HOMÓNIMA ────
  //
  // El prólogo define una CTE con **el mismo nombre que el destino**, y el destino va
  // sin coordenada. Es exactamente la forma del bug silencioso de la semana — y la
  // puerta la produce en CADA escritura.
  ['⭐ destino PELADO + CTE homónima · con rodeo',
    'WITH `c3_corpus_txt` AS (SELECT * FROM main.default.`c3_corpus_txt`)\n'
    + `DELETE FROM c3_corpus_txt WHERE s <> 'a' AND s IS NOT NULL`],
  ['⭐ destino PELADO + CTE homónima · sin rodeo',
    'WITH `c3_corpus_txt` AS (SELECT * FROM main.default.`c3_corpus_txt`)\n'
    + `DELETE FROM c3_corpus_txt WHERE s <> 'a'`],
  ['destino PELADO, SIN prólogo · con rodeo',
    `DELETE FROM c3_corpus_txt WHERE s <> 'a' AND s IS NOT NULL`],
];

async function main() {
  console.log('\n⭐ P·6·b · ¿es el PRÓLOGO lo que rompe el rodeo?\n');
  for (const [n, sql] of CASOS) {
    await sembrar();
    const r = await ej(sql);
    console.log(`  ${r === 'OK' ? '✅' : '⛔'} ${n.padEnd(44)} ${r}`);
  }
  await sembrar();
  console.log('');
}
main();
