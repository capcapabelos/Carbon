// scripts/bridge/c0-pinneo.ts
//
// ⭐ C0 · EL PINNEO — y desde C5, el DETECTOR DE DERIVA del contrato.
//
//   kubectl port-forward -n spark svc/spark-bridge 18080:80
//   BRIDGE_JWT_SECRET=… npx tsx scripts/bridge/c0-pinneo.ts
//
// ── DE CENSO A GATE, Y POR QUÉ ES LA PIEZA DE C5 ─────────────────────────────
//
// Nació como censo: «¿de qué está hecho Carbon SQL?». Con el contrato ya declarado
// como datos (`lib/warehouse/carbon-sql-contract.ts`), la pregunta cambia y se vuelve
// mucho más útil:
//
//     ¿sigue el MOTOR teniendo los valores que el contrato PUBLICA?
//
// ⭐ Porque una deriva entre lo declarado y lo medido **es, por definición, un cambio
// de comportamiento no anunciado** — la misma sentencia puede significar otra cosa sin
// que nadie lo haya decidido. Eso es exactamente lo que la política de bundles
// (approach §4·4, al estilo Snowflake) existe para impedir, y no hace falta un
// mecanismo nuevo para detectarlo: hace falta que el contrato exista.
//
// ⚠️ Sólo los valores marcados SEMÁNTICOS ponen rojo el gate. Los demás se reportan.

import { createHmac } from 'node:crypto';
import { MOTOR, INTERRUPTORES, BUNDLE, VERSION } from '../../lib/warehouse/carbon-sql-contract';

const BASE = process.env.BRIDGE_URL ?? 'http://127.0.0.1:18080';
const SECRETO = process.env.BRIDGE_JWT_SECRET ?? '';
const AUD = process.env.BRIDGE_JWT_AUDIENCE ?? 'carbon-bridge';
const WS = process.env.WORKSPACE_ID ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(): string {
  const ahora = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub: 'c0-pinneo', workspaceId: WS, aud: AUD, iat: ahora, exp: ahora + 900 });
  return `${h}.${b}.${createHmac('sha256', SECRETO).update(`${h}.${b}`).digest('base64url')}`;
}

async function ejecutar(sql: string): Promise<{ ok: boolean; rows: unknown[][]; err?: string }> {
  const res = await fetch(`${BASE}/v1/statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token()}` },
    body: JSON.stringify({ statement: sql, wait_timeout_s: 45 }),
    signal: AbortSignal.timeout(120_000),
  });
  const crudo = await res.text();
  if (!res.ok) return { ok: false, rows: [], err: `HTTP ${res.status} · ${crudo.slice(0, 160)}` };
  let c: any;
  try { c = JSON.parse(crudo); } catch { return { ok: false, rows: [], err: 'cuerpo no-JSON' }; }
  if (c.status !== 'SUCCEEDED') return { ok: false, rows: [], err: String(c.error ?? c.status).slice(0, 200) };
  return { ok: true, rows: c.result?.rows ?? [] };
}

async function main() {
  if (!SECRETO) { console.error('Falta BRIDGE_JWT_SECRET'); process.exit(2); }

  console.log(`\n⭐ C0 · ¿sigue el motor casando con el contrato?   Carbon SQL ${VERSION} · bundle ${BUNDLE}\n`);

  // ── el motor ──────────────────────────────────────────────────────────────
  const v = await ejecutar('SELECT version() AS v');
  const versionViva = v.ok && v.rows[0] ? String((v.rows[0] as unknown[])[0]).trim() : '?';
  const motorOk = versionViva.startsWith(MOTOR.version);
  console.log(`  ${motorOk ? '✅' : '⛔'} motor  declarado ${MOTOR.version}  ·  vivo ${versionViva}`);
  console.log('');

  // ── los interruptores ─────────────────────────────────────────────────────
  console.log(`  ${' '.padEnd(2)}${'clave'.padEnd(46)} ${'declarado'.padEnd(12)} ${'vivo'.padEnd(12)}`);
  console.log(`  ${' '.padEnd(2)}${'─'.repeat(46)} ${'─'.repeat(12)} ${'─'.repeat(12)}`);
  const derivas: string[] = [];
  for (const i of INTERRUPTORES) {
    const r = await ejecutar(`SET ${i.clave}`);
    const vivo = r.ok && r.rows[0] ? String((r.rows[0] as unknown[])[1] ?? '') : `⛔ ${r.err ?? ''}`;
    const casa = vivo === i.valor;
    if (!casa && i.semantico) derivas.push(`${i.clave}: declarado \`${i.valor}\` · vivo \`${vivo}\``);
    const icono = casa ? '✅' : (i.semantico ? '⛔' : '⚠️');
    console.log(`  ${icono}${i.semantico ? '🔴' : '  '}${i.clave.padEnd(46)} ${i.valor.padEnd(12)} ${vivo.padEnd(12)}`);
  }

  // ── y lo que el motor HACE, no lo que dice ────────────────────────────────
  //
  // Leer la config dice lo que el motor CREE. Esto dice lo que hace, y es la regla de
  // la casa: no basta con que el comando no falle, hay que mirar el RESULTADO.
  console.log('\n  ── y lo que el motor HACE ─────────────────────────────────────────\n');
  const conductuales: Array<{ n: string; sql: string; debeLanzar: boolean; espera?: string }> = [
    { n: 'ANSI · cast inválido', sql: `SELECT CAST('abc' AS INT)`, debeLanzar: true },
    { n: 'ANSI · división por cero', sql: 'SELECT 1/0', debeLanzar: true },
    { n: 'ANSI · overflow', sql: 'SELECT CAST(2147483647 AS INT) + CAST(1 AS INT)', debeLanzar: true },
    { n: 'comilla doble = literal', sql: `SELECT "hola"`, debeLanzar: false, espera: '[["hola"]]' },
    { n: 'NULLs FIRST en ASC', sql: 'SELECT x FROM (VALUES (1),(NULL),(2)) t(x) ORDER BY x', debeLanzar: false, espera: '[[null],[1],[2]]' },
  ];
  let conductualesMal = 0;
  for (const c of conductuales) {
    const r = await ejecutar(c.sql);
    let ok: boolean;
    let dice: string;
    if (c.debeLanzar) {
      ok = !r.ok;
      dice = r.ok ? `NO lanzó → ${JSON.stringify(r.rows)}` : (r.err ?? '').match(/\[([A-Z0-9_.]+)\]/)?.[1] ?? 'lanzó';
    } else {
      dice = r.ok ? JSON.stringify(r.rows) : `⛔ ${r.err}`;
      ok = dice === c.espera;
    }
    if (!ok) conductualesMal++;
    console.log(`  ${ok ? '✅' : '⛔'} ${c.n.padEnd(28)} ${dice.slice(0, 44)}`);
  }

  // ── veredicto ─────────────────────────────────────────────────────────────
  const ok = motorOk && derivas.length === 0 && conductualesMal === 0;
  console.log(`\n${'─'.repeat(78)}`);
  console.log(`  versión del motor ............ ${motorOk ? 'casa ✅' : 'DERIVA ⛔'}`);
  console.log(`  interruptores semánticos ..... ${derivas.length === 0 ? 'casan ✅' : `${derivas.length} DERIVAN ⛔`}`);
  console.log(`  comportamiento ............... ${conductualesMal === 0 ? 'casa ✅' : `${conductualesMal} MAL ⛔`}`);
  console.log(`${'─'.repeat(78)}`);

  if (!ok) {
    console.log('\n  ⛔⛔ CAMBIO DE COMPORTAMIENTO NO ANUNCIADO.\n');
    for (const d of derivas) console.log(`   · ${d}`);
    console.log('\n  El motor ya no es el que el contrato publica. Esto NO se arregla');
    console.log('  editando el contrato para que case: se arregla decidiendo, y la decisión');
    console.log(`  entra con un BUNDLE nuevo (hoy \`${BUNDLE}\`) — approach §4·4.\n`);
  } else {
    console.log(`\n  🏁 el motor casa con Carbon SQL ${VERSION} · bundle ${BUNDLE}.\n`);
  }
  process.exit(ok ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(2); });
