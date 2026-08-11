/**
 * ⭐⭐ P·4·bis · ¿SE PUEDE YA RETIRAR EL SEGUNDO PARSER?
 *
 *   npx dotenv -e .env.local -- npx tsx scripts/governance/p4bis-criterio-de-salida.ts
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────
 *
 * P·4 escribió `CRITERIO_DE_SALIDA` en el código —bien— pero **no el instrumento para
 * comprobarlo**. Un criterio que no se puede evaluar no gobierna nada: el modo sombra
 * se queda permanente por omisión, que es **el fallo clásico del patrón** y el que este
 * approach había advertido. Esto lo cierra.
 *
 * ── QUÉ MIDE, Y POR QUÉ ASÍ ──────────────────────────────────────────────────
 *
 * El auditor persiste **sólo los desacuerdos** en `access_events` con
 * `surface='plan-auditor'`. Un acuerdo no es información —son la inmensa mayoría— y
 * escribir una fila por query costaría más que el propio auditor. ⇒ **el criterio se
 * evalúa por la AUSENCIA de discrepancias durante una ventana**, no contando éxitos.
 *
 * ⚠️ Y por eso hay una tercera condición que no se puede saltar: **exposición**. Cero
 * discrepancias con cero tráfico no es evidencia de nada, es silencio. Se mide con los
 * eventos que el resto del sistema ya escribe (`iceberg-rest`), que son la señal de que
 * el editor se está usando de verdad.
 */
import supabaseAdmin from '../../lib/db/client';
import { CRITERIO_DE_SALIDA, modoDelAuditor } from '../../lib/compute/plan-auditor';

const DIA_MS = 86_400_000;

async function main() {
  console.log('\n⭐⭐ P·4·bis · ¿se puede retirar el segundo parser?\n');
  console.log(`   modo del auditor en este entorno: ${modoDelAuditor()}`);
  console.log(`   criterio declarado: ${CRITERIO_DE_SALIDA.diasDeTrafico} días · `
    + `${CRITERIO_DE_SALIDA.queriesSinDiscrepancia} queries · `
    + `${CRITERIO_DE_SALIDA.discrepanciasSinExplicar} sin explicar\n`);

  const desde = new Date(Date.now() - CRITERIO_DE_SALIDA.diasDeTrafico * DIA_MS).toISOString();

  // ① las discrepancias del auditor en la ventana
  const { data: difs, error } = await supabaseAdmin
    .from('access_events')
    .select('occurred_at, outcome, denied_reason, query_hash')
    .eq('surface', 'plan-auditor')
    .gte('occurred_at', desde)
    .order('occurred_at', { ascending: false });
  if (error) { console.error(`⛔ no se pudo leer access_events: ${error.message}`); process.exit(2); }

  // ② desde cuándo hay auditor: su primer evento CUALQUIERA (o ninguno)
  const { data: primero } = await supabaseAdmin
    .from('access_events')
    .select('occurred_at')
    .eq('surface', 'plan-auditor')
    .order('occurred_at', { ascending: true })
    .limit(1);

  // ③ EXPOSICIÓN — ¿se ha usado el sistema en la ventana? Cero discrepancias con cero
  //    tráfico no es un aprobado: es silencio.
  const { count: trafico } = await supabaseAdmin
    .from('access_events')
    .select('*', { count: 'exact', head: true })
    .neq('surface', 'plan-auditor')
    .gte('occurred_at', desde);

  const n = (difs ?? []).length;
  const noVista = (difs ?? []).filter((d: any) => String(d.denied_reason ?? '').includes('no-vista'));
  const otras = n - noVista.length;

  console.log(`  ── la ventana (${CRITERIO_DE_SALIDA.diasDeTrafico} días) ─────────────────────────────────`);
  console.log(`   discrepancias del auditor ....... ${n}   (⛔ no-vista ${noVista.length} · otras ${otras})`);
  console.log(`   tráfico del sistema ............. ${trafico ?? 0} eventos`);
  console.log(`   primer evento del auditor ....... ${primero?.[0]?.occurred_at ?? '— NUNCA HA ESCRITO —'}`);

  if (noVista.length) {
    console.log('\n  ⛔ NO-VISTA — el motor iba a leer algo que la puerta no miró:\n');
    for (const d of noVista.slice(0, 10)) {
      console.log(`   · ${String((d as any).occurred_at).slice(0, 19)}  ${(d as any).denied_reason}`);
    }
  }

  // ── el veredicto ──────────────────────────────────────────────────────────
  //
  // ⚠️ Las tres condiciones se evalúan por SEPARADO y se dice cuál falta. Un «todavía
  // no» sin decir qué falta es lo que hace que una fase se quede parada sin que nadie
  // sepa qué la desbloquea.
  const hayAuditor = !!primero?.[0];
  const dias = hayAuditor
    ? (Date.now() - new Date(primero![0]!.occurred_at as string).getTime()) / DIA_MS
    : 0;
  const cExposicion = (trafico ?? 0) > 0;
  const cVentana = dias >= CRITERIO_DE_SALIDA.diasDeTrafico;
  const cLimpio = noVista.length === CRITERIO_DE_SALIDA.discrepanciasSinExplicar;

  console.log(`\n${'─'.repeat(72)}`);
  console.log(`  ① sin no-vista ............... ${cLimpio ? 'SÍ ✅' : `NO ⛔ (${noVista.length})`}`);
  console.log(`  ② ventana de ${String(CRITERIO_DE_SALIDA.diasDeTrafico).padStart(2)} días ......... ${cVentana ? 'SÍ ✅' : `NO ⏳ (llevan ${dias.toFixed(1)})`}`);
  console.log(`  ③ hay exposición real ........ ${cExposicion ? 'SÍ ✅' : 'NO ⚠️  (cero tráfico: el silencio no es evidencia)'}`);
  console.log(`${'─'.repeat(72)}`);

  const listo = cLimpio && cVentana && cExposicion;
  console.log(listo
    ? '  🏁 CRITERIO CUMPLIDO — P·4·bis puede retirar el segundo parser.\n'
    : '  ⏳ TODAVÍA NO. El auditor sigue en sombra, y arriba está QUÉ falta.\n');
  process.exit(listo ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(2); });
