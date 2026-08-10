// scripts/bridge/b6-adaptador-real.ts
//
// ⭐ B6 · EL ADAPTADOR DE VERDAD, CONTRA EL PUENTE PÚBLICO.
//
//   SPARK_BRIDGE_URL=https://sql.paladio.io \
//   SPARK_BRIDGE_JWT_SECRET=<el de k8s> npx tsx scripts/bridge/b6-adaptador-real.ts
//
// ── QUÉ PRUEBA ESTO QUE NO PROBABA EL GATE DE B2 ────────────────────────────
//
// `b2-gate.ts` habla HTTP con el puente **imitando** lo que hará el adaptador:
// acuña su propio token, monta su propio cuerpo. Eso prueba el PUENTE.
//
// Esto ejecuta **`sparkEngine.runQuery` de verdad** — el mismo código que llamará
// `junction.ts` en producción. Cubre lo que la imitación no puede:
//
//   · que `firmarToken` produzca un token que el puente acepte;
//   · que el prefijo se derive bien del `workspaceId` del `GovernanceContext`;
//   · que las filas se conviertan de ARRAY posicional a `Record<string, unknown>`
//     (lo cazó `tsc`, pero nadie lo había ejecutado contra datos reales);
//   · que `blockingForSpark` corte las divergencias ANTES del round-trip;
//   · que `elegirMotorDeLectura` elija Spark con estas variables.
//
// ⚠️ Lo que sigue SIN probar: el runtime de Vercel. La sesión del editor es de
// usuario (Clerk) y no se puede acuñar desde aquí — esa última milla es manual.

import { sparkEngine } from '../../lib/compute/engines/spark';
import { elegirMotorDeLectura } from '../../lib/compute/junction';
import type { QueryRequest } from '../../lib/compute/contract';

const WS = process.env.WORKSPACE_ID ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const TABLA = 'carbon.main.test.`ds_bc8cb76a57af453ea0123ef236d39ce6`';

type V = 'OK' | 'NO' | 'NO_MEDIDO';
const res: { s: string; v: V; d: string }[] = [];
const anota = (s: string, v: V, d: string) => {
  res.push({ s, v, d });
  console.log(`${v === 'OK' ? '[OK]' : v === 'NO' ? '[NO]' : '[??]'} ${s.padEnd(32)} ${d}`);
};

const peticion = (sql: string): QueryRequest =>
  ({
    sql,
    catalog: { entries: [], substrate: 'iceberg' },
    session: { principal: { workspaceId: WS, userId: 'b6-adaptador' }, credential: { kind: 'proxied' } },
    op: 'read',
  }) as unknown as QueryRequest;

async function main() {
  console.log('='.repeat(78));
  console.log(`B6 · sparkEngine.runQuery contra ${process.env.SPARK_BRIDGE_URL}`);
  console.log('='.repeat(78));

  // ① ¿El adaptador se declara disponible con estas variables?
  const caps = sparkEngine.capabilities();
  anota(
    'P0 capabilities',
    caps.available && caps.sql ? 'OK' : 'NO',
    `available=${caps.available} sql=${caps.sql} write=${caps.write} dialect=${caps.dialect} features=${caps.features.length}`,
  );

  // ② ⭐ ¿Y la PUERTA lo elige? Es la línea que decidió el destino de Trino.
  try {
    const lectura = elegirMotorDeLectura(false).engine;
    const escritura = elegirMotorDeLectura(true).engine;
    anota(
      'P1 elegirMotorDeLectura',
      lectura === 'spark' && escritura === 'duckdb' ? 'OK' : 'NO',
      `lectura=${lectura} escritura=${escritura} (se espera spark/duckdb)`,
    );
  } catch (e) {
    anota('P1 elegirMotorDeLectura', 'NO_MEDIDO', (e as Error).message);
  }

  // ③ El camino completo, con el RESULTADO comprobado — no sólo «no lanzó».
  try {
    const t0 = Date.now();
    const r = await sparkEngine.runQuery(peticion(`SELECT count(*) AS n FROM ${TABLA}`));
    const n = r.rows[0]?.n;
    anota(
      'P2 SELECT real',
      r.engine === 'spark' && typeof n === 'number' ? 'OK' : 'NO',
      `n=${n} engine=${r.engine} cols=${JSON.stringify(r.columns.map((c) => c.name))} ${Date.now() - t0}ms`,
    );
  } catch (e) {
    anota('P2 SELECT real', 'NO_MEDIDO', (e as Error).message.slice(0, 160));
  }

  // ④ ⭐ La conversión de filas: ARRAY posicional → objeto con claves. Sin esto la
  //    UI recibe filas «vacías» y el fallo se lee como «la query no devuelve datos».
  try {
    const r = await sparkEngine.runQuery(peticion(`SELECT * FROM ${TABLA} ORDER BY 1 NULLS LAST LIMIT 3`));
    const primera = r.rows[0] ?? {};
    const claves = Object.keys(primera);
    const casan = claves.length > 0 && claves.every((k) => r.columns.some((c) => c.name === k));
    anota('P3 filas como OBJETO', casan ? 'OK' : 'NO', `claves=${JSON.stringify(claves)} filas=${r.rows.length}`);
  } catch (e) {
    anota('P3 filas como OBJETO', 'NO_MEDIDO', (e as Error).message.slice(0, 160));
  }

  // ⑤ ⛔ Las divergencias silenciosas se cortan ANTES del round-trip.
  for (const [etiqueta, sql, esperado] of [
    ['P4 corta resta de fechas', `SELECT DATE '2026-01-02' - DATE '2026-01-01' AS d`, /datediff/],
    ['P5 corta ORDER BY sin NULLS', `SELECT * FROM ${TABLA} ORDER BY 1`, /NULLS LAST/],
  ] as [string, string, RegExp][]) {
    try {
      await sparkEngine.runQuery(peticion(sql));
      anota(etiqueta, 'NO', '⛔ NO cortó — la divergencia silenciosa llegó al motor');
    } catch (e) {
      const m = (e as Error).message;
      anota(etiqueta, esperado.test(m) ? 'OK' : 'NO', m.slice(0, 110));
    }
  }

  console.log('\n' + '='.repeat(78));
  const sinMedir = res.filter((r) => r.v === 'NO_MEDIDO');
  const fallos = res.filter((r) => r.v === 'NO');
  if (sinMedir.length) {
    console.log(`VEREDICTO: NO_MEDIDO — ${sinMedir.map((r) => r.s).join(', ')}`);
    process.exit(3);
  }
  if (fallos.length) {
    console.log(`VEREDICTO: ROJO — ${fallos.map((r) => r.s).join(', ')}`);
    process.exit(1);
  }
  console.log(`VEREDICTO: VERDE — ${res.length}/${res.length}. El adaptador sirve por el puente público.`);
  console.log('   ⚠️ NO prueba el runtime de Vercel: la sesión del editor es de usuario.');
  process.exit(0);
}

main().catch((e) => {
  console.log(`\n[??] reventó: ${(e as Error).message}\nVEREDICTO: NO_MEDIDO`);
  process.exit(3);
});
