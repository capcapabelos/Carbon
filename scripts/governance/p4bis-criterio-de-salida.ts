/**
 * ⭐⭐ P·4·bis · ¿SE PUEDE YA RETIRAR EL SEGUNDO PARSER?
 *
 *   npx dotenv -e .env.local -- npx tsx scripts/governance/p4bis-criterio-de-salida.ts
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────
 *
 * P·4 escribió `CRITERIO_DE_SALIDA` en el código —bien— pero no el instrumento para
 * comprobarlo. Un criterio que no se puede evaluar no gobierna nada: el modo sombra se
 * queda permanente por omisión, que es **el fallo clásico del patrón**.
 *
 * ── ⚠️⚠️ Y LA PRIMERA VERSIÓN DE ESTE INSTRUMENTO NO LO CERRÓ ──────────────
 *
 * Anclaba la ventana en el **primer evento del auditor**, y el auditor **sólo escribía
 * cuando discrepaba**. ⇒ con la sombra funcionando perfecto —cero discrepancias— la
 * ventana no arrancaba nunca y **el criterio era insatisfacible justo en el caso que se
 * quería alcanzar**. Corrido el 2026-08-11 daba, literalmente:
 *
 *     primer evento del auditor ....... — NUNCA HA ESCRITO —
 *     ② ventana de 14 días ......... NO ⏳ (llevan 0.0)
 *
 * …y ese «0.0» no iba a moverse jamás. Tres defectos, no uno:
 *
 *   ⓪ un auditor `off` y uno `shadow` de acuerdo con todo daban **la misma salida**;
 *   ② la ventana no podía arrancar sin un fallo;
 *   ③ la exposición se medía con el tráfico **del sistema** —que no dice nada sobre si
 *      el auditor miró algo— y los **500 queries** del criterio declarado **no los
 *      evaluaba nadie**: estaban escritos y nunca se leían.
 *
 * ── CÓMO SE MIDE AHORA ───────────────────────────────────────────────────────
 *
 * Con el **latido** (`plan-auditor.ts`): un evento barato y periódico que dice «estoy
 * mirando, y llevo N veredictos» — con **deltas**, de modo que la suma de las filas es
 * el total exacto. Así:
 *
 *   ⓪ **¿está midiendo?**  hay latidos ⇒ la sombra está encendida de verdad.
 *   ①  cero discrepancias `no-vista` **SIN EXPLICAR** — el registro está en
 *      `p4bis-discrepancias.ts`, en código, para que lo lea el gate y no una persona.
 *   ②  **cobertura**: las formas del corpus pasadas por la puerta (`p4bis-arnes-corpus`).
 *      Sustituye a los 14 días de calendario, que medían cobertura por un proxy malo.
 *   ③  **queries de USUARIO con veredicto**. ⚠️ Los latidos del arnés van marcados
 *      (`origen=arnes`) y **no cuentan**: si contaran, correr el arnés diez veces
 *      aprobaría «300 queries de usuario» sin un solo usuario.
 *
 * ⚠️ `ilegible` y `no-medido` se cuentan aparte y **no suman** a ③: un auditor roto en
 * silencio produciría 500 «mediciones» sin haber medido nada, y aprobar por volumen sin
 * mirar la calidad del volumen es la misma trampa un nivel más abajo.
 */
import supabaseAdmin from '../../lib/db/client';
import { CRITERIO_DE_SALIDA, modoDelAuditor, leerLatido, leerCobertura } from '../../lib/compute/plan-auditor';
import { estaExplicada } from '../../lib/compute/p4bis-discrepancias';

const DIA_MS = 86_400_000;

async function main() {
  console.log('\n⭐⭐ P·4·bis · ¿se puede retirar el segundo parser?\n');
  console.log(`   modo del auditor en ESTE entorno: ${modoDelAuditor()}`);
  console.log('   ⚠️ el que decide es el de PRODUCCIÓN, y eso lo dicen los latidos, no esta variable.');
  console.log(`   criterio declarado: ${CRITERIO_DE_SALIDA.formasDelCorpus} formas del corpus · `
    + `${CRITERIO_DE_SALIDA.formasDistintasEnProduccion} formas distintas de usuario · `
    + `${CRITERIO_DE_SALIDA.discrepanciasSinExplicar} sin explicar`);
  console.log('   ⚠️ ya NO hay ventana de calendario: medía cobertura por proxy, y mal (ver el módulo).\n');

  // La ventana de LECTURA (30 d) NO es un criterio: es hasta dónde se mira atrás.
  const desde = new Date(Date.now() - 30 * DIA_MS).toISOString();

  // Todo lo que el auditor ha escrito en la ventana: latidos y discrepancias juntos.
  // Una sola lectura — se separan aquí, que es donde vive la forma.
  const { data: eventos, error } = await supabaseAdmin
    .from('access_events')
    .select('occurred_at, outcome, denied_reason, query_hash')
    .eq('surface', 'plan-auditor')
    .gte('occurred_at', desde)
    .order('occurred_at', { ascending: false });
  if (error) { console.error(`⛔ no se pudo leer access_events: ${error.message}`); process.exit(2); }

  const filas = eventos ?? [];
  const latidos = filas.map((f: any) => leerLatido(f.denied_reason)).filter(Boolean) as NonNullable<ReturnType<typeof leerLatido>>[];
  const coberturas = filas.map((f: any) => leerCobertura(f.denied_reason)).filter(Boolean) as NonNullable<ReturnType<typeof leerCobertura>>[];
  // ⚠️ `forma:` tampoco es una discrepancia — es el censo de diversidad. Contarla como
  // tal inflaba «discrepancias» a 13 cuando había 1. Un gate que clasifica mal alarma
  // sobre lo que él mismo escribió.
  const discrepancias = filas.filter((f: any) => !leerLatido(f.denied_reason)
    && !leerCobertura(f.denied_reason)
    && !String(f.denied_reason ?? '').startsWith('forma:'));
  const noVistaTodas = discrepancias.filter((d: any) => String(d.denied_reason ?? '').includes('no-vista'));
  // ⭐ El criterio no pide «cero jamás»: pide que las que haya estén EXPLICADAS por
  // escrito. Sin un registro que el gate pueda leer, esa cláusula no se podía evaluar
  // — el mismo fallo que P·4·bis·1 arregló en la ventana.
  const noVista = noVistaTodas.filter((d: any) => !estaExplicada(String(d.denied_reason ?? ''), String(d.occurred_at)));
  const explicadas = noVistaTodas.length - noVista.length;

  // ⭐ De la cobertura manda la MEJOR corrida, no la suma: pasar el corpus dos veces no
  // es más cobertura, es la misma dos veces. Sumar convertiría repetir en progreso.
  const mejorCobertura = coberturas.reduce(
    (a, c) => (c.noVista === 0 && c.formas > a.formas ? c : a),
    { formas: 0, noVista: 0 },
  );

  // ⭐ La suma es exacta PORQUE el latido lleva deltas. Con acumulados habría que
  // saber qué runtime escribió cada fila para tomar el máximo — un dato que no está
  // ahí. La aritmética se eligió para que este lector no tenga que ser listo.
  // ⭐⭐ ③ mide EXPOSICIÓN REAL, así que los latidos del ARNÉS no cuentan. Si contaran,
  // correr el arnés diez veces satisfaría «300 queries de usuario» SIN UN SOLO USUARIO:
  // el criterio se aprobaría a sí mismo. Se separa por el marcador `origen=`.
  const deUsuario = latidos.filter((l) => !l.origen);
  const delArnes = latidos.filter((l) => l.origen);
  const conVeredicto = deUsuario.reduce((a, l) => a + l.veredictos, 0);
  // ⭐⭐ ③ cuenta FORMAS DISTINTAS, no repeticiones. El auditor cachea por hash, así
  // que N ejecuciones de la misma query son UNA medición repetida N veces — y el
  // criterio se cumpliría sin haber visto una forma nueva. Se deduplica AQUÍ porque
  // cada runtime serverless vuelve a ver todas las formas como nuevas.
  // ⚠️ Sólo `forma:usuario` cuenta — es decir, la que NO lleva marca de origen. Filtrar
  // «todo menos arnes» dejaba colar cualquier otro origen (una validación mía, por
  // ejemplo) como si fuera tráfico de usuario. La regla correcta es la estricta: se
  // marca lo artificial, y **lo marcado nunca cuenta**, venga de donde venga.
  const formasUsuario = new Set(
    filas.filter((f: any) => String(f.denied_reason ?? '').trim() === 'forma:usuario')
      .map((f: any) => String(f.query_hash ?? '')).filter(Boolean),
  );
  const formasMarcadas = new Set(
    filas.filter((f: any) => String(f.denied_reason ?? '').startsWith('forma:')
      && String(f.denied_reason).trim() !== 'forma:usuario')
      .map((f: any) => String(f.query_hash ?? '')).filter(Boolean),
  );
  const conVeredictoArnes = delArnes.reduce((a, l) => a + l.veredictos, 0);
  const sinVeredicto = deUsuario.reduce((a, l) => a + l.sinVeredicto, 0);
  const modosVistos = [...new Set(latidos.map((l) => l.modo))];

  console.log('  ── lo escrito por el auditor (últimos 30 días) ──────────────────');
  console.log(`   latidos ......................... ${latidos.length}${modosVistos.length ? `   (modo en prod: ${modosVistos.join(', ')})` : ''}`);
  console.log(`   formas DISTINTAS de usuario ..... ${formasUsuario.size}   (+${formasMarcadas.size} marcadas, que NO cuentan)
   veredictos totales (usuario) .... ${conVeredicto}   (repeticiones incluidas)`);
  console.log(`   sin veredicto (ilegible/no-med) . ${sinVeredicto}${sinVeredicto > conVeredicto ? '   ⚠️ más ceguera que medición' : ''}`);
  console.log(`   discrepancias ................... ${discrepancias.length}   (⛔ no-vista SIN explicar ${noVista.length} · explicadas ${explicadas} · otras ${discrepancias.length - noVistaTodas.length})`);
  console.log(`   corridas del arnés del corpus ... ${coberturas.length}   (mejor: ${mejorCobertura.formas}/${CRITERIO_DE_SALIDA.formasDelCorpus} formas)`);

  if (noVista.length) {
    console.log('\n  ⛔ NO-VISTA — el motor iba a leer algo que la puerta no miró:\n');
    for (const d of noVista.slice(0, 10)) {
      console.log(`   · ${String((d as any).occurred_at).slice(0, 19)}  ${(d as any).denied_reason}`);
    }
  }

  // ── el veredicto ──────────────────────────────────────────────────────────
  //
  // ⚠️ Las condiciones se evalúan por SEPARADO y se dice cuál falta. Un «todavía no»
  // sin decir qué falta es lo que hace que una fase se quede parada sin que nadie sepa
  // qué la desbloquea.
  const cMidiendo = latidos.length > 0;
  const cLimpio = noVista.length === CRITERIO_DE_SALIDA.discrepanciasSinExplicar;
  const cCobertura = mejorCobertura.formas >= CRITERIO_DE_SALIDA.formasDelCorpus;
  const cVolumen = formasUsuario.size >= CRITERIO_DE_SALIDA.formasDistintasEnProduccion;

  console.log(`\n${'─'.repeat(72)}`);
  console.log(`  ⓪ el auditor ESTÁ midiendo ... ${cMidiendo ? 'SÍ ✅' : 'NO ⛔ (sin latidos: la sombra está apagada, o no se ha desplegado)'}`);
  console.log(`  ① sin no-vista ............... ${cLimpio ? 'SÍ ✅' : `NO ⛔ (${noVista.length})`}`);
  console.log(`  ② ${String(CRITERIO_DE_SALIDA.formasDelCorpus).padStart(2)} formas del corpus ...... ${cCobertura ? 'SÍ ✅' : `NO ⏳ (${mejorCobertura.formas}) — falta correr el arnés`}`);
  console.log(`  ③ ${String(CRITERIO_DE_SALIDA.formasDistintasEnProduccion).padStart(2)} formas DISTINTAS de usuario ${cVolumen ? 'SÍ ✅' : `NO ⏳ (${formasUsuario.size})`}`);
  console.log(`${'─'.repeat(72)}`);

  // ⭐ ① pasa VACUAMENTE cuando no hay mediciones —cero discrepancias porque cero
  // miradas—, y por eso ⓪ existe y va primero: sin él, el silencio se lee como salud.
  // §12·30, que este mismo fichero llegó a incumplir.
  const listo = cMidiendo && cLimpio && cCobertura && cVolumen;
  console.log(listo
    ? '  🏁 CRITERIO CUMPLIDO — P·4·bis puede retirar el segundo parser.\n'
    : `  ⏳ TODAVÍA NO.${cMidiendo ? ' Arriba está QUÉ falta.' : ' Y lo primero que falta es ENCENDER la sombra en producción.'}\n`);
  process.exit(listo ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(2); });
