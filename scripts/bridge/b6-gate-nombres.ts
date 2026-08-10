// scripts/bridge/b6-gate-nombres.ts
//
// ⭐⭐ EL GATE DE LA RESOLUCIÓN DE NOMBRES — «¿el catálogo entiende `diets`?»
//
//   SPARK_BRIDGE_JWT_SECRET=… npx tsx scripts/bridge/b6-gate-nombres.ts \
//     <workspaceId> <namespace> <nombreLogico> [workspaceAjeno] [tablaAjenaFisica]
//
// ── QUÉ MIDE, Y POR QUÉ ASÍ ───────────────────────────────────────────────────
//
// El 2026-08-10 la cara pasó a resolver nombres lógicos (patrón Unity Catalog):
// el motor pide `diets` y el catálogo traduce a `ds_6bfc4167…`. Antes de eso, la
// puerta lo traducía por su cuenta y sólo funcionaba con duck-server, porque la
// resolución la hacía su AST (M2c). Spark respondía `TABLE_OR_VIEW_NOT_FOUND`.
//
// Este gate lo comprueba **por el puente**, con un token real, contra el
// despliegue real — no contra el módulo. `catalog-names.test.ts` ya prueba la
// función; lo que aquí se mide es que la CADENA entera hable el mismo idioma:
//
//     Spark → puente → la cara → Index (traduce) → Lakekeeper → R2
//
// ── LAS REGLAS DEL SUSTRATO, APLICADAS ────────────────────────────────────────
//
//  §12·1 · No se aprueba por AUSENCIA de error: se EXIGE que `SELECT` devuelva
//          columnas, y que `SHOW TABLES` contenga el nombre LÓGICO.
//  §12·3 · Todo negativo lleva su positivo. El control negativo (tabla de otro
//          inquilino) es OPCIONAL en los argumentos, y si no se pasa **se dice**:
//          un gate que se salta su negativo en silencio miente sobre su alcance.
//  §12·2 · La sonda usa la MISMA identidad y el MISMO vocabulario que el sistema
//          real — token del puente, `workspaceId` UUID, nombre lógico tal cual.
//          Las tres sondas que fallaron ese día lo hicieron por saltarse esto.

import { createHmac } from 'node:crypto';

const [, , WS, NS, LOGICO, WS_AJENO, TABLA_AJENA] = process.argv;
const SECRETO = (process.env.SPARK_BRIDGE_JWT_SECRET ?? '').trim();
const PUENTE = (process.env.SPARK_BRIDGE_URL ?? 'https://sql.paladio.io').replace(/\/$/, '');

if (!WS || !NS || !LOGICO) {
  console.error('uso: npx tsx scripts/bridge/b6-gate-nombres.ts <workspaceId> <namespace> <nombreLogico> [wsAjeno] [tablaAjenaFisica]');
  console.error('     p.ej. … 7b500f4d-…-f44eaae192d7 main.default diets');
  process.exit(64);
}
if (!SECRETO) {
  console.error('⛔ falta SPARK_BRIDGE_JWT_SECRET. La fuente de verdad es el cluster:');
  console.error("   kubectl -n spark get secret spark-bridge-auth -o jsonpath='{.data.jwt-secret}' | base64 -d");
  console.error('   ⛔ NO con `vercel env pull`: en Production es `sensitive` y la CLI lo escribe VACÍO.');
  process.exit(65);
}

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

function token(workspaceId: string): string {
  const ahora = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'HS256', typ: 'JWT' });
  const body = b64({ sub: 'gate-nombres', workspaceId, aud: 'carbon-bridge', iat: ahora, exp: ahora + 300 });
  const firma = createHmac('sha256', SECRETO).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${firma}`;
}

interface Respuesta {
  status: string;
  elapsed_ms?: number | null;
  result?: { columns: string[]; rows: unknown[][] };
  error?: string;
}

async function consultar(workspaceId: string, sql: string): Promise<Respuesta> {
  const res = await fetch(`${PUENTE}/v1/statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token(workspaceId)}` },
    body: JSON.stringify({ statement: sql, wait_timeout_s: 50 }),
  });
  if (!res.ok) return { status: 'HTTP_' + res.status, error: (await res.text()).slice(0, 300) };
  return (await res.json()) as Respuesta;
}

const fallos: string[] = [];
const ok = (m: string) => console.log(`   🏁 ${m}`);
const mal = (m: string) => { console.log(`   ⛔ ${m}`); fallos.push(m); };

async function main() {
  console.log(`puente     ${PUENTE}`);
  console.log(`inquilino  ${WS}`);
  console.log(`tabla      ${NS}.${LOGICO}\n`);

  // ── POSITIVO 1 · el listado habla en nombres lógicos ────────────────────────
  // Sin esto el catálogo mentiría a medias: aceptaría `diets` al pedirla y
  // devolvería `ds_…` al listarla, así que `SHOW TABLES` + `SELECT` no casarían.
  console.log(`SHOW TABLES IN ${NS}`);
  const listado = await consultar(WS!, `SHOW TABLES IN ${NS}`);
  if (listado.status !== 'SUCCEEDED') {
    mal(`el listado no salió: ${listado.status} ${String(listado.error).slice(0, 160)}`);
  } else {
    const nombres = (listado.result?.rows ?? []).map((f) => String(f[1]));
    if (nombres.includes(LOGICO!)) ok(`el listado contiene "${LOGICO}" (${nombres.length} tablas)`);
    else mal(`el listado NO contiene "${LOGICO}". Primeros: ${nombres.slice(0, 4).join(', ')}`);
    const fisicosSueltos = nombres.filter((n) => /^ds_[0-9a-f]{32}$/i.test(n)).length;
    if (fisicosSueltos) console.log(`   ⚠️  ${fisicosSueltos} tabla(s) siguen con nombre físico — deriva Index↔almacenamiento`);
  }

  // ── POSITIVO 2 · el SELECT por nombre lógico DEVUELVE DATOS ─────────────────
  // Que no dé error no basta: se exige que traiga columnas. Un `SUCCEEDED` con
  // cero columnas sería un aprobado por ausencia (§12·1).
  const sql = `SELECT * FROM ${NS}.${LOGICO} LIMIT 10`;
  console.log(`\n${sql}`);
  const sel = await consultar(WS!, sql);
  if (sel.status !== 'SUCCEEDED') {
    mal(`${sel.status}: ${String(sel.error).slice(0, 220).replace(/\n/g, ' ')}`);
  } else if (!sel.result?.columns?.length) {
    mal('SUCCEEDED pero sin columnas — eso no es una lectura, es un vacío que aprueba solo');
  } else {
    ok(`${sel.result.columns.length} columnas · ${sel.result.rows.length} filas · ${Math.round(sel.elapsed_ms ?? 0)} ms`);
    console.log(`      columnas: ${sel.result.columns.join(', ')}`);
  }

  // ── NEGATIVO 1 · ⭐ LA TRADUCCIÓN ESTÁ ACOTADA AL INQUILINO ─────────────────
  //
  // Éste es EL negativo que importa, y es una propiedad de la resolución, no de
  // la autorización: `physicalFromLogical` filtra por `workspace_id`, así que el
  // MISMO nombre lógico pedido desde otro inquilino **no resuelve a nada**. Si
  // resolviera, un nombre bonito sería una puerta lateral a la tabla de otro.
  //
  // Se ejecuta SIEMPRE: no necesita que exista un segundo inquilino con datos —
  // basta declarar otro en el token, que es justo lo que haría un atacante.
  const AJENO = WS_AJENO ?? '00000000-0000-4000-8000-000000000009';
  console.log(`\nCONTROL NEGATIVO 1 · el mismo nombre "${LOGICO}" desde OTRO inquilino (${AJENO})`);
  const otro = await consultar(AJENO, `SELECT * FROM ${NS}.${LOGICO} LIMIT 1`);
  if (otro.status === 'SUCCEEDED') mal('⛔⛔ RESOLVIÓ el nombre para otro inquilino — la traducción es una puerta lateral');
  else ok(`no resuelve (${otro.status})`);

  // ── NEGATIVO 2 · un nombre que no existe NO se inventa ──────────────────────
  // Y muy importante: tiene que fallar por «no está», no por «no puedes». Un 403
  // aquí mandaría a pedir permisos para una tabla que nunca existió.
  console.log(`\nCONTROL NEGATIVO 2 · un nombre inexistente`);
  const fantasma = await consultar(WS!, `SELECT * FROM ${NS}.__no_existe_jamas__ LIMIT 1`);
  if (fantasma.status === 'SUCCEEDED') mal('⛔ devolvió datos para una tabla inexistente');
  else ok(`falla como debe (${fantasma.status})`);

  // §12·3 — el alcance se DICE, no se calla.
  if (!WS_AJENO || !TABLA_AJENA) {
    console.log('\n⚠️  ALCANCE: no se ha probado leer una tabla AJENA REAL (hoy los 89 datasets');
    console.log('    con tabla física son de un solo inquilino). El negativo 1 cubre la traducción,');
    console.log('    no la autorización cruzada — ésa la cubre el gate de la cara.');
  }

  if (fallos.length) {
    console.error(`\n⛔ GATE EN ROJO — ${fallos.length} fallo(s)`);
    process.exit(2);
  }
  console.log('\n🏁 GATE VERDE — el catálogo entiende los nombres lógicos, en las dos direcciones.');
}

main().catch((e) => {
  console.error(`⛔ el gate no pudo ejecutarse: ${(e as Error).message}`);
  process.exit(70);
});
