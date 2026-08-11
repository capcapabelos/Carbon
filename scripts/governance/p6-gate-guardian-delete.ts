/**
 * ⭐⭐⭐ P·6 · GATE — ¿impide la puerta el borrado silencioso de filas con NULL?
 *
 *   kubectl port-forward -n spark svc/spark-bridge 18080:80
 *   npx dotenv -e .env.local -- npx tsx scripts/governance/p6-gate-guardian-delete.ts
 *
 * ── ESTO ES EL PAGO DE TODO EL APPROACH ──────────────────────────────────────
 *
 * C3 midió que `DELETE … WHERE col <> valor` **borra también las filas donde `col` es
 * NULL**: sin error, commiteando, y destruyendo filas que el usuario no pidió borrar.
 * Todo lo demás —el lector, el diferencial, el auditor— existía para poder llegar aquí
 * con la información necesaria para pararlo.
 *
 * ── LAS TRES SONDAS, Y LA TERCERA ES LA QUE DA VALOR A LAS OTRAS DOS ────────
 *
 *   ① con el guardián · el DELETE peligroso  → RECHAZADO, y **el dato intacto**
 *   ② con el guardián · el DELETE del rodeo  → PASA, y borra **sólo lo que debía**
 *   ③ ⭐ SIN el guardián · el peligroso      → pasa **y DESTRUYE la fila NULL**
 *
 * Sin ③ no habría gate: demostraría que la puerta rechaza algo, no que **rechaza algo
 * que de verdad hace daño**. Es la diferencia entre probar el mecanismo y probar el
 * problema.
 *
 * ⚠️ MUTA `main.default.c3_corpus_txt` (la tabla del corpus). Se resiembra siempre.
 */
import { createHmac } from 'node:crypto';
import supabaseAdmin from '../../lib/db/client';
import { runQuery, QueryRejectedError } from '../../lib/compute/junction';

const TABLA = 'c3_corpus_txt';

// ── La siembra va POR DEBAJO de la puerta, y es correcto ─────────────────────
//
// `INSERT` está FUERA de los verbos del contrato v1 (`VERBOS_FUERA`), así que la puerta
// lo rechaza — bien rechazado. Lo que este gate prueba es el camino del **DELETE por la
// puerta**; preparar el escenario es otra cosa y va por el puente, como el corpus de C3.
const BRIDGE = process.env.BRIDGE_URL ?? 'http://127.0.0.1:18080';
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function tokenPuente(ws: string): string {
  const s = process.env.BRIDGE_JWT_SECRET ?? '';
  const a = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub: 'p6-gate', workspaceId: ws, aud: 'carbon-bridge', iat: a, exp: a + 900 });
  return `${h}.${b}.${createHmac('sha256', s).update(`${h}.${b}`).digest('base64url')}`;
}
async function porElPuente(sql: string, ws: string): Promise<void> {
  const r = await fetch(`${BRIDGE}/v1/statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenPuente(ws)}` },
    body: JSON.stringify({ statement: sql, wait_timeout_s: 45 }),
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`puente HTTP ${r.status}: ${t.slice(0, 120)}`);
  const c: any = JSON.parse(t);
  if (c.status !== 'SUCCEEDED') throw new Error(`puente: ${String(c.error).slice(0, 140)}`);
}
let fallos = 0;
const ok = (m: string) => console.log(`   ✅ ${m}`);
const mal = (m: string) => { console.log(`   ⛔ ${m}`); fallos++; };

async function main() {
  const { data } = await supabaseAdmin
    .from('datasets').select('created_by, workspace_id, name')
    .eq('name', TABLA).limit(1).single();
  if (!data?.workspace_id) {
    console.error(`⛔ no encuentro el dataset "${TABLA}" en Index. ¿Corriste el corpus de C3?`);
    process.exit(2);
  }
  const principal = { userId: data.created_by!, workspaceId: data.workspace_id };
  const destino = `main.default.${TABLA}`;

  const fisico = `main.default.\`${TABLA}\``;
  const sembrar = async () => {
    await porElPuente(`DELETE FROM ${fisico}`, data.workspace_id!);
    await porElPuente(`INSERT INTO ${fisico} VALUES (1, 'a'), (2, 'b'), (3, NULL)`, data.workspace_id!);
  };
  const censo = async () => {
    const r = await runQuery(`SELECT count(*) AS n FROM ${destino}`, principal);
    return Number((r.rows?.[0] as Record<string, unknown> | undefined)?.n ?? -1);
  };

  console.log('\n⭐⭐⭐ P·6 · ¿impide la puerta el borrado silencioso?\n');

  // ── ① el peligroso, CON guardián ──────────────────────────────────────────
  process.env.DELETE_NULL_GUARD = 'reject';
  await sembrar();
  const antes = await censo();
  console.log(`  ── ① el DELETE peligroso, con el guardián en 'reject'  (filas=${antes})`);
  try {
    await runQuery(`DELETE FROM ${destino} WHERE s <> 'a'`, principal, { writeTarget: destino });
    mal('NO lo rechazó — el guardián no está actuando');
  } catch (e) {
    if (e instanceof QueryRejectedError) {
      ok(`rechazado: ${String(e.message).slice(0, 110)}`);
      const traen = String(e.message).includes('IS NOT NULL');
      traen ? ok('el mensaje trae el ARREGLO exacto') : mal('el mensaje no dice cómo arreglarlo');
    } else { mal(`falló por otra cosa: ${(e as Error).message.slice(0, 100)}`); }
  }
  const tras1 = await censo();
  tras1 === antes ? ok(`el dato quedó INTACTO (${tras1} filas)`) : mal(`el dato cambió: ${antes} → ${tras1}`);

  // ── ② el rodeo, CON guardián ──────────────────────────────────────────────
  //
  // ⚠️⚠️ Y AQUÍ SALTÓ LO QUE BLOQUEA LA PUESTA EN PRODUCCIÓN DEL GUARDIÁN.
  //
  // El rodeo que el guardián recomienda **funciona por el puente y falla por la
  // puerta**. Aislado en `p6-b-diag-rodeo.ts` — sólo falla UNA combinación, y es
  // exactamente la que la puerta produce en cada escritura:
  //
  //   destino CUALIFICADO + CTE homónima + rodeo .......... ✅
  //   destino PELADO, sin prólogo, + rodeo ................ ✅
  //   ⛔ destino PELADO + CTE homónima + rodeo ............ FALLA   ← la puerta
  //   destino PELADO + CTE homónima, SIN rodeo ............ ✅ y BORRA el NULL
  //
  // ⇒ **La reescritura de la puerta hace imposible la forma segura y posible la
  // peligrosa.** No es un fallo del guardián: es el prólogo de CTEs, que es justo lo
  // que **P·5** retira (con el `USE` por sesión que B9 dejó probado).
  let bloqueadoPorP5 = false;
  console.log(`\n  ── ② el DELETE con \`AND s IS NOT NULL\`, mismo guardián`);
  try {
    await runQuery(
      `DELETE FROM ${destino} WHERE s <> 'a' AND s IS NOT NULL`,
      principal, { writeTarget: destino },
    );
    const tras2 = await censo();
    tras2 === 2
      ? ok(`pasa y borra SÓLO la fila que debía (quedan ${tras2}: la 'a' y la NULL)`)
      : mal(`pasó pero el resultado es ${tras2}, esperaba 2`);
  } catch (e) {
    const m = (e as Error).message;
    if (/Cannot delete from table/.test(m)) {
      bloqueadoPorP5 = true;
      console.log(`   🟡 BLOQUEADO POR P·5 — el rodeo es correcto, y la REESCRITURA de la`);
      console.log(`      puerta lo rompe (destino pelado + CTE homónima). Ver p6-b-diag-rodeo.ts.`);
      console.log(`      ${m.replace(/\s+/g, ' ').slice(0, 110)}`);
    } else {
      mal(`lo rechazó por otra cosa: ${m.slice(0, 110)}`);
    }
  }

  // ── ③ ⭐ el CONTROL: sin guardián, el peligroso DESTRUYE ──────────────────
  console.log(`\n  ── ③ CONTROL · el mismo DELETE peligroso, con el guardián en 'off'`);
  process.env.DELETE_NULL_GUARD = 'off';
  await sembrar();
  const antes3 = await censo();
  try {
    await runQuery(`DELETE FROM ${destino} WHERE s <> 'a'`, principal, { writeTarget: destino });
    const tras3 = await censo();
    // Sembradas 3: 'a', 'b', NULL. Sólo 'b' debía irse ⇒ deberían quedar 2.
    if (tras3 === 1) {
      ok(`el defecto es REAL: quedan ${tras3} de ${antes3} — la fila NULL se perdió`);
      ok('⇒ ① no rechazaba por rechazar: rechazaba una pérdida de datos de verdad');
    } else if (tras3 === 2) {
      mal(`quedan 2: el motor ya NO tiene el defecto ⇒ revisar si el guardián sigue haciendo falta`);
    } else {
      mal(`resultado inesperado: ${tras3}`);
    }
  } catch (e) {
    mal(`falló sin guardián: ${(e as Error).message.slice(0, 100)}`);
  }

  process.env.DELETE_NULL_GUARD = 'reject';
  await sembrar();

  console.log(`\n${'─'.repeat(74)}`);
  if (fallos > 0) {
    console.log(`  ⛔ GATE P·6 ROJO — ${fallos} fallo(s).\n`);
    process.exit(1);
  }
  if (bloqueadoPorP5) {
    // Verde a medias NO es verde. El guardián hace su trabajo —está demostrado por ①
    // y ③— pero **no se puede activar en producción** mientras el rodeo que recomienda
    // sea imposible: sería dejar al usuario sin salida. Se dice, y se sale 1.
    console.log('  🟡 GATE P·6 — el guardián FUNCIONA (① y ③ lo demuestran) pero NO SE PUEDE');
    console.log('     ACTIVAR todavía: el rodeo que recomienda lo rompe la reescritura de la');
    console.log('     puerta. ⇒ **P·5 es prerrequisito de P·6**, y ahora está medido por qué.\n');
    process.exit(1);
  }
  console.log('  🏁 GATE P·6 VERDE — la puerta impide el borrado silencioso, y el defecto que\n     impide está demostrado que existe.\n');
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(2); });
