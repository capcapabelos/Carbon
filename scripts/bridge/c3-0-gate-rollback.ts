// scripts/bridge/c3-0-gate-rollback.ts
//
// ⭐ C3·0 · GATE PREVIO — ¿puede el corpus de escritura REVERTIRSE por snapshot?
//
//   kubectl port-forward -n spark svc/spark-bridge 18080:80
//   BRIDGE_JWT_SECRET=… npx tsx scripts/bridge/c3-0-gate-rollback.ts
//
// ── POR QUÉ ESTE GATE VA ANTES DE ESCRIBIR UNA SOLA SONDA ────────────────────
//
// Una sonda de escritura MUTA. Y `lakekeeper-spark-editor` **no tiene `TABLE_DROP`**,
// a propósito (sustrato §5): el editor puede crear y escribir, no soltar. Los gates de
// W4 ya dejan una tabla huérfana por corrida y hay 67 censadas — un corpus con decenas
// de sondas fabricaría deriva a escala.
//
// El approach (§5·6) propone salir por donde el FORMATO ya resuelve: en Iceberg una
// escritura **es un snapshot**, así que la sonda se deshace revirtiendo, no soltando.
// Eso convierte una pregunta de diseño en una pregunta de PRIVILEGIO, y hay que
// contestarla con el motor delante:
//
//     ¿puede este principal revertir un snapshot SIN poder soltar la tabla?
//
// Si no puede, C3 se replantea **antes** de escribirse, no a mitad.
//
// ── EL NEGATIVO ES LA MITAD DEL GATE ─────────────────────────────────────────
//
// Que el rollback funcione no prueba nada por sí solo: podría ser que el principal lo
// pudiera todo. La sonda 6 intenta un `DROP TABLE` y **tiene que fallar**. Sólo con las
// dos juntas se sostiene la frase «revierte sin poder soltar».
//
// ⚠️ MUTA: crea una tabla `carbon_corpus_rollback_probe` (idempotente, reutilizable) y
// escribe en ella. No toca ninguna tabla de usuario.

import { createHmac } from 'node:crypto';

const BASE = process.env.BRIDGE_URL ?? 'http://127.0.0.1:18080';
const SECRETO = process.env.BRIDGE_JWT_SECRET ?? '';
const AUD = process.env.BRIDGE_JWT_AUDIENCE ?? 'carbon-bridge';
const WS = process.env.WORKSPACE_ID ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const NS = process.env.C3_NS ?? 'main.default';
const TABLA = process.env.C3_TABLA ?? 'carbon_corpus_rollback_probe';
const FQN = `${NS}.\`${TABLA}\``;

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function tok(): string {
  const a = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub: 'c3-0-gate-rollback', workspaceId: WS, aud: AUD, iat: a, exp: a + 900 });
  return `${h}.${b}.${createHmac('sha256', SECRETO).update(`${h}.${b}`).digest('base64url')}`;
}

type R = { ok: true; rows: unknown[][] } | { ok: false; err: string };

async function ej(sql: string): Promise<R> {
  const r = await fetch(`${BASE}/v1/statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tok()}` },
    // ⚠️ El puente topa este campo en **50** (422 si te pasas). Medido al chocar: la
    // 1ª versión mandaba 90 y el gate moría con `undefined` en la primera sonda.
    body: JSON.stringify({ statement: sql, wait_timeout_s: 45 }),
    signal: AbortSignal.timeout(150_000),
  });
  // ⚠️ El estado HTTP se comprueba ANTES de mirar el cuerpo. La 1ª versión no lo hacía
  // y un rechazo del puente salía por pantalla como `undefined` — un diagnóstico que
  // no nombra su causa cuesta una vuelta entera. Y el cuerpo crudo se conserva cuando
  // no hay campo `error`: «no sé por qué falló» es un dato, `undefined` no.
  const crudo = await r.text();
  if (!r.ok) return { ok: false, err: `HTTP ${r.status} · ${crudo.slice(0, 220)}` };
  let c: any;
  try { c = JSON.parse(crudo); } catch { return { ok: false, err: `cuerpo no-JSON · ${crudo.slice(0, 220)}` }; }
  if (c.status !== 'SUCCEEDED') {
    return { ok: false, err: String(c.error ?? c.message ?? `status=${c.status} · ${crudo.slice(0, 200)}`).slice(0, 260) };
  }
  return { ok: true, rows: c.result?.rows ?? [] };
}

const di = (n: string, r: R) =>
  console.log(r.ok
    ? `  ✅ ${n}\n     ${JSON.stringify(r.rows).slice(0, 150)}`
    : `  ⛔ ${n}\n     ${r.err.replace(/\s+/g, ' ').slice(0, 220)}`);

/**
 * El snapshot actual, leído de la tabla de metadata de Iceberg.
 *
 * ⚠️⚠️ **`CAST(... AS STRING)` NO ES COSMÉTICO, Y ESTA TRAMPA YA ESTABA DOCUMENTADA.**
 * Un `snapshot_id` de Iceberg es un entero de **64 bits**; `JSON.parse` lo mete en un
 * `number` de JavaScript y **pierde precisión por encima de 2^53**. La 1ª versión de
 * este gate leía el id como número y pedía revertir a `2797089430430489600` —fíjese en
 * la cola de ceros, que es la firma del redondeo— con el resultado:
 *
 *     ValidationException: Cannot roll back to unknown snapshot id
 *
 * Que **NO es un error de privilegio**, y por poco hace concluir que el principal no
 * podía revertir. Es la misma causa que ya rompió el camino de escritura una vez
 * (memoria: *«JSON.parse destruyendo los snapshot-id de 64 bits»*).
 *
 * ⇒ El id se pide como TEXTO al motor y no toca nunca un `number`.
 *
 * ⚠️ **Y se lee de `.refs`, NO del snapshot más reciente de `.snapshots`.** Revertir en
 * Iceberg **mueve el puntero de la rama; no borra snapshots**. La 1ª versión pedía el
 * `max(committed_at)` y después de una reversión correcta seguía enseñando S1 —o sea,
 * el instrumento decía «no revirtió» mientras el dato SÍ había vuelto—. El estado
 * actual de una tabla es su rama `main`, y es lo único que hay que preguntar.
 */
async function snapshotActual(): Promise<string | null> {
  const r = await ej(
    `SELECT CAST(snapshot_id AS STRING) AS sid FROM ${NS}.\`${TABLA}\`.refs WHERE name = 'main'`,
  );
  if (!r.ok || !r.rows[0]) return null;
  return String((r.rows[0] as unknown[])[0]);
}
async function filas(): Promise<string> {
  const r = await ej(`SELECT count(*) AS n, coalesce(sum(v),0) AS s FROM ${FQN}`);
  return r.ok && r.rows[0] ? JSON.stringify(r.rows[0]) : `⛔ ${(r as any).err ?? ''}`;
}

async function main() {
  if (!SECRETO) { console.error('Falta BRIDGE_JWT_SECRET'); process.exit(2); }
  console.log(`\n⭐ C3·0 · ¿se revierte por SNAPSHOT sin poder soltar?   ${FQN}`);
  console.log(`   principal del puente: lakekeeper-spark-editor (sin TABLE_DROP)\n`);

  // ── 1 · la tabla del corpus (idempotente: se reutiliza entre corridas) ─────
  di('1 · CREATE TABLE IF NOT EXISTS', await ej(
    `CREATE TABLE IF NOT EXISTS ${FQN} (id INT, v INT) USING iceberg`,
  ));

  // ── 2 · línea base ────────────────────────────────────────────────────────
  await ej(`DELETE FROM ${FQN}`);
  di('2 · línea base (3 filas, suma 6)', await ej(`INSERT INTO ${FQN} VALUES (1,1),(2,2),(3,3)`));
  const base = await filas();
  const s0 = await snapshotActual();
  console.log(`     estado=${base}  snapshot S0=${s0}`);
  if (!s0) {
    console.error('\n⛔ Sin snapshot legible no hay gate: la reversión no se podría verificar.\n');
    process.exit(1);
  }

  // ── 3 · la mutación que una sonda del corpus haría ────────────────────────
  di('3 · la mutación (UPDATE)', await ej(`UPDATE ${FQN} SET v = 100 WHERE id = 1`));
  const mutado = await filas();
  const s1 = await snapshotActual();
  console.log(`     estado=${mutado}  snapshot S1=${s1}`);
  const mutoDeVerdad = mutado !== base && s1 !== s0;
  console.log(`     ¿mutó de verdad? ${mutoDeVerdad ? 'SÍ ✅' : 'NO ⚠️  (sin mutación, revertir no prueba nada)'}`);

  // ── 4 · LA PREGUNTA · dos sintaxis candidatas, porque no está decidido ─────
  //
  // En Spark+Iceberg la reversión es un PROCEDIMIENTO del catálogo (`CALL … system.
  // rollback_to_snapshot`), no un `ALTER TABLE`. Se prueban las dos y se reporta cuál
  // vale: suponerlo sería exactamente el tipo de cosa que este repo mide.
  console.log('\n  ── 4 · la reversión — dos formas candidatas ────────────────────────');
  const cat = NS.split('.')[0] === 'main' ? 'carbon' : NS.split('.')[0];
  const viaCall = await ej(`CALL ${cat}.system.rollback_to_snapshot(table => '${NS}.${TABLA}', snapshot_id => ${s0}L)`);
  di(`4·a · CALL ${cat}.system.rollback_to_snapshot`, viaCall);
  let viaAlter: R = { ok: false, err: 'no intentado (la anterior funcionó)' };
  if (!viaCall.ok) {
    viaAlter = await ej(`ALTER TABLE ${FQN} ROLLBACK TO SNAPSHOT ${s0}`);
    di('4·b · ALTER TABLE … ROLLBACK TO SNAPSHOT', viaAlter);
  }
  const revirtio = viaCall.ok || viaAlter.ok;

  // ── 5 · ¿volvió el DATO? — no basta con que el comando no falle ───────────
  const tras = await filas();
  const s2 = await snapshotActual();
  console.log(`\n  5 · estado tras revertir = ${tras}   (línea base = ${base})   snapshot=${s2}`);
  const datoVolvio = tras === base;
  console.log(`     ¿el dato volvió? ${datoVolvio ? 'SÍ ✅' : 'NO ⛔'}`);

  // ── 6 · CONTROL NEGATIVO · el mismo principal NO puede soltar ─────────────
  console.log('\n  ── 6 · CONTROL NEGATIVO — el mismo principal intenta SOLTAR ────────');
  const drop = await ej(`DROP TABLE ${FQN}`);
  di('6 · DROP TABLE (debe FALLAR)', drop);
  if (drop.ok) {
    console.log('  ⚠️⚠️ EL DROP FUNCIONÓ. El principal puede soltar, así que la premisa\n' +
                '        «revierte sin TABLE_DROP» no se sostiene — y hay un privilegio de más.');
  }

  // ── VEREDICTO ─────────────────────────────────────────────────────────────
  const ok = mutoDeVerdad && revirtio && datoVolvio && !drop.ok;
  console.log(`\n${'─'.repeat(74)}`);
  console.log(`  la sonda MUTA de verdad .......... ${mutoDeVerdad ? 'SÍ ✅' : 'NO ⚠️'}`);
  console.log(`  la reversión se ACEPTA ........... ${revirtio ? 'SÍ ✅' : 'NO ⛔'}`);
  console.log(`  el DATO vuelve a la línea base ... ${datoVolvio ? 'SÍ ✅' : 'NO ⛔'}`);
  console.log(`  el DROP sigue NEGADO ............. ${!drop.ok ? 'SÍ ✅' : 'NO ⚠️'}`);
  console.log(`${'─'.repeat(74)}`);
  console.log(ok
    ? '  🏁 C3·0 VERDE — el corpus puede deshacerse por snapshot. C3 se puede escribir.\n'
    : '  ⛔ C3·0 ROJO — C3 se REPLANTEA antes de escribirse (§5·6 del approach).\n');
  process.exit(ok ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(2); });
