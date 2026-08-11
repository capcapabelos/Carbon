// scripts/bridge/c3-diag-nulos.ts — diagnóstico puntual del corruptor `nulo-distinto-preserva`.
// No es un gate: aísla el paso a paso para ver si el fallo es de Spark o del arnés.
import { createHmac } from 'node:crypto';

const BASE = 'http://127.0.0.1:18080';
const SECRETO = process.env.BRIDGE_JWT_SECRET ?? '';
const WS = process.env.WORKSPACE_ID ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const T = 'main.default.`c3_corpus_txt`';
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function tok() {
  const a = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub: 'c3-diag', workspaceId: WS, aud: 'carbon-bridge', iat: a, exp: a + 900 });
  return `${h}.${b}.${createHmac('sha256', SECRETO).update(`${h}.${b}`).digest('base64url')}`;
}
async function ej(sql: string) {
  const r = await fetch(`${BASE}/v1/statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tok()}` },
    body: JSON.stringify({ statement: sql, wait_timeout_s: 45 }),
  });
  const t = await r.text();
  if (!r.ok) return `HTTP ${r.status} ${t.slice(0, 120)}`;
  const c: any = JSON.parse(t);
  return c.status === 'SUCCEEDED' ? JSON.stringify(c.result?.rows) : `⛔ ${String(c.error).slice(0, 140)}`;
}

async function main() {
  console.log('\n⭐ diagnóstico · ¿borra Spark la fila NULL con `s <> \'a\'`?\n');
  await ej(`DELETE FROM ${T}`);
  await ej(`INSERT INTO ${T} VALUES (1, 'a'), (2, 'b'), (3, NULL)`);
  console.log('  siembra            ', await ej(`SELECT id, s FROM ${T} ORDER BY id`));
  console.log('  ¿cuántas hay?      ', await ej(`SELECT count(*) FROM ${T}`));
  console.log('  ¿s IS NULL?        ', await ej(`SELECT count(*) FROM ${T} WHERE s IS NULL`));
  // El predicado, EVALUADO como lectura antes de borrarlo con nada.
  console.log('  filas con s<>\'a\'   ', await ej(`SELECT id FROM ${T} WHERE s <> 'a' ORDER BY id`));
  console.log('  el valor del pred. ', await ej(`SELECT id, (s <> 'a') AS p FROM ${T} ORDER BY id`));
  console.log('  → ahora el DELETE  ', await ej(`DELETE FROM ${T} WHERE s <> 'a'`));
  console.log('  lo que queda       ', await ej(`SELECT id, s FROM ${T} ORDER BY id`));
  // ── ¿es del `<>` (UNKNOWN) o de CUALQUIER delete? ─────────────────────────
  console.log('\n  ── aislar: un predicado que NO produce UNKNOWN ─────────────────');
  await ej(`DELETE FROM ${T}`);
  await ej(`INSERT INTO ${T} VALUES (1, 'a'), (2, 'b'), (3, NULL)`);
  await ej(`DELETE FROM ${T} WHERE s = 'b'`);
  console.log("  tras DELETE … s = 'b' ", await ej(`SELECT id, s FROM ${T} ORDER BY id`));

  console.log('\n  ── ¿le pasa lo mismo a UPDATE? ─────────────────────────────────');
  await ej(`DELETE FROM ${T}`);
  await ej(`INSERT INTO ${T} VALUES (1, 'a'), (2, 'b'), (3, NULL)`);
  await ej(`UPDATE ${T} SET s = 'X' WHERE s <> 'a'`);
  console.log("  tras UPDATE … s <> 'a'", await ej(`SELECT id, s FROM ${T} ORDER BY id`));

  console.log('\n  ── y la forma explícita, que es el arreglo del usuario ─────────');
  await ej(`DELETE FROM ${T}`);
  await ej(`INSERT INTO ${T} VALUES (1, 'a'), (2, 'b'), (3, NULL)`);
  await ej(`DELETE FROM ${T} WHERE s <> 'a' AND s IS NOT NULL`);
  console.log('  tras … AND s IS NOT NULL', await ej(`SELECT id, s FROM ${T} ORDER BY id`));

  // reponer
  await ej(`DELETE FROM ${T}`);
  await ej(`INSERT INTO ${T} VALUES (1, 'a'), (2, 'b'), (3, NULL)`);
  console.log('');
}
main();
