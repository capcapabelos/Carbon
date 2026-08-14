#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ S·5·① · GATE — ¿sobreviven las escrituras concurrentes al conflicto?
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/s5-gate-reintento-occ.ts
//
// ── LO QUE ESTE GATE DEFIENDE, Y NO ES LO QUE PARECÍA ───────────────────────
// `escrituras-sustrato-debilidades.md` §4·2 decía: *«no hay ningún bucle de reintento en
// nuestro camino de escritura ⇒ dos escrituras concurrentes: una falla y se la come el
// usuario»*. La primera mitad es cierta —no hay bucle NUESTRO—; la segunda es **falsa**, y
// S·5·0 lo midió: quien commitea es Spark, y **el cliente Iceberg ya reintenta** ante un
// `CommitFailedException`. La cara reenvía el 409 íntegro, así que el mecanismo del
// estándar llega vivo hasta el motor.
//
// ⇒ **Este gate no prueba un bucle propio: ATA el heredado.** Es el mismo criterio que
// mandó en el scan planning y en el `ORDER BY`: antes de construir al lado de un mecanismo
// que ya existe, medir si funciona. Lo que hay que impedir es que un cambio en la cara lo
// rompa **en silencio** — porque el síntoma no sería un error, sería una escritura perdida.
//
// ── ⚠️ LA TRAMPA QUE HACE INÚTIL AL 90 % DE LOS GATES DE CONCURRENCIA ───────
// «Lanzo dos escrituras y las dos acaban» sale **verde también cuando no se solapan**, y
// entonces no ha probado absolutamente nada. Es la peor clase de gate: da confianza sin
// dar evidencia, y el día que el reintento se rompa seguirá verde.
//
// ⇒ Por eso este gate **cuenta los conflictos del catálogo** (`CommitFailedException` en el
// log de Gravitino) antes y después. Si el contador NO sube, no hubo carrera, y el
// veredicto es **NO CONCLUYENTE** — nunca verde. Un gate que sabe cuándo no ha medido nada
// vale más que uno que siempre aprueba.
//
// ── Y EL CONTROL DE CORRECCIÓN ──────────────────────────────────────────────
// «Las dos acaban» tampoco basta: un reintento mal hecho **acaba y pierde datos**. Así que
// se cuentan las filas: tienen que estar TODAS las que se escribieron.
//
// ⚠️ **ESCRIBE**: inserta `ESCRITORES` filas marcadas en `p0_part_clientes` (la tabla de
// pruebas de la fase P). No borra nada.
// ⚠️ Necesita `kubectl` para leer el contador de conflictos. Sin él, el gate lo dice y se
// declara NO CONCLUYENTE en vez de aprobar a ciegas.
// ═══════════════════════════════════════════════════════════════════

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { runQuery } from '../../lib/compute/junction';

const ejecutar = promisify(execFile);

const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const USER = process.env.E3_USER ?? '00000000-0000-0000-0000-000000000000';
const TABLA = process.env.S5_TABLA ?? 'p0_part_clientes';
/** Cuántos escritores compiten. Con 4 la carrera es fiable sin castigar al cluster. */
const ESCRITORES = Number(process.env.S5_ESCRITORES ?? 4);

// ⛔⛔ EL PRIMER `cliente_id` DE LA TANDA SE DERIVA DEL RELOJ, Y ESTO NO ES COSMÉTICO.
//
// Estaba fijo en 100, y la segunda ejecución del gate **acusó al sistema de perder datos**:
// con 8 escritores faltaban 5 filas, y sólo 2 escrituras habían fallado. Pintaba a lo peor
// que puede pasar —commits que dicen ÉXITO y no dejan la fila—, y era mentira.
//
// La causa: los ids 100-103 ya existían de la tanda anterior, así que su
// `WHEN NOT MATCHED THEN INSERT` **no tenía nada que insertar**. El MERGE hacía exactamente
// lo pedido, y el gate lo leía como pérdida. Lo delató el catálogo: había `append` con
// `total-records` sin subir — commits que entraron sin datos.
//
// ⭐ La lección, que vale más que el arreglo: **un control mal diseñado no sólo aprueba de
// más — también FABRICA un fallo grave que no existe**, y manda a arreglar lo que funciona.
// Por eso ⑤ ya no se fía sólo de los nombres: compara el TOTAL de la tabla.
const BASE_ID = 1_000_000 + (Date.now() % 900_000) * 10;

let fallos = 0;
let noConcluyente = false;
function check(que: string, ok: boolean, detalle = ''): void {
  console.log(`   ${ok ? '✅' : '⛔'} ${que}${detalle ? ` · ${detalle}` : ''}`);
  if (!ok) fallos++;
}

/**
 * Cuántos conflictos de commit lleva registrados el catálogo.
 *
 * ⚠️ Es la **evidencia de que hubo carrera**, no un adorno: sin ella este gate no
 * distingue «el reintento funcionó» de «no hizo falta reintentar».
 */
async function conflictos(): Promise<number | null> {
  try {
    const { stdout } = await ejecutar('kubectl', [
      'exec', 'deploy/gravitino-server', '-n', 'catalog', '-c', 'gravitino-server', '--',
      'sh', '-c', 'grep -c "CommitFailedException" /root/gravitino/logs/gravitino-server.log || true',
    ], { timeout: 60_000 });
    const n = Number(stdout.trim().split(/\s+/).pop());
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

async function nombresDe(marca: string): Promise<string[]> {
  const r = await runQuery(
    `SELECT nombre FROM ${TABLA} WHERE nombre LIKE 's5_${marca}_%'`,
    { userId: USER, workspaceId: WS }, { maxRows: 200 },
  );
  return ((r as { rows?: Array<Record<string, unknown>> }).rows ?? [])
    .map((f) => String(f.nombre ?? ''));
}

/** El total de la tabla — el control que no depende del predicado ni de los nombres. */
async function totalFilas(): Promise<number> {
  const r = await runQuery(`SELECT COUNT(*) AS n FROM ${TABLA}`, { userId: USER, workspaceId: WS }, { maxRows: 5 });
  return Number(((r as { rows?: Array<Record<string, unknown>> }).rows ?? [])[0]?.n ?? -1);
}

async function main(): Promise<void> {
  const marca = Date.now().toString(36);
  console.log(`\n⭐⭐⭐ S·5·① · ${ESCRITORES} escritores a la vez sobre \`${TABLA}\`\n`);

  // ── ① la evidencia, ANTES ──────────────────────────────────────────────────
  const antes = await conflictos();
  const filasAntes = await totalFilas();
  console.log('── ① el contador de conflictos del catálogo, antes');
  console.log(`   · la tabla tiene ${filasAntes} filas`);
  if (antes === null) {
    console.log('   🟡 no se pudo leer (¿kubectl?) — el gate no podrá probar que hubo carrera');
    noConcluyente = true;
  } else {
    console.log(`   · ${antes} conflicto(s) registrados`);
  }

  // ── ② todos a la vez, sobre la MISMA tabla ─────────────────────────────────
  //
  // Cada uno escribe SU fila: si el reintento reconstruye mal, la suya desaparece y ⑤ lo
  // caza. Todos parten del mismo snapshot, así que sólo uno puede ganar el primer commit.
  console.log(`\n── ② ⭐ ${ESCRITORES} escrituras concurrentes (todas parten del mismo snapshot)`);
  const t0 = Date.now();
  const traza: string[] = [];
  /** Los fallos, con su excepción entera: es lo que dice CUÁL de los dos remedios toca. */
  const errores: string[] = [];
  const escribe = async (i: number): Promise<boolean> => {
    const ini = Date.now() - t0;
    try {
      await runQuery(
        `MERGE INTO ${TABLA} t USING (` +
        `SELECT ${BASE_ID + i}L AS cliente_id, 's5_${marca}_${i}' AS nombre, 1.0 AS importe` +
        `) s ON t.cliente_id = s.cliente_id WHEN NOT MATCHED THEN INSERT *`,
        { userId: USER, workspaceId: WS }, { maxRows: 5 },
      );
      traza.push(`   #${i}  ${String(ini).padStart(5)}ms → ${String(Date.now() - t0).padStart(6)}ms  ✅`);
      return true;
    } catch (e) {
      // ⭐⭐⭐ EL TIPO DE EXCEPCIÓN NO ES UN DETALLE: ES EL DIAGNÓSTICO.
      //
      // Dos fallos que se parecen y piden remedios OPUESTOS:
      //   · `CommitFailedException` — carrera de metadata. Es REINTENTABLE, y se cura
      //     subiendo `commit.retry.num-retries`.
      //   · `ValidationException`   — conflicto de AISLAMIENTO: con `serializable`, otro
      //     commit metió ficheros que casan con el filtro de esta operación. **No se
      //     reintenta**, porque no es una carrera: es la garantía haciendo su trabajo.
      //     Subir reintentos aquí no arregla nada; la palanca es el nivel de aislamiento.
      //
      // Truncar el mensaje a 80 caracteres los hacía indistinguibles — y llevó a creer
      // que declarar 20 reintentos había arreglado algo que quizá ni tocaba.
      const msg = (e as Error).message.replace(/\s+/g, ' ');
      const tipo = /ValidationException/.test(msg) ? 'ValidationException (AISLAMIENTO)'
        : /CommitFailedException/.test(msg) ? 'CommitFailedException (carrera)'
        : 'otro';
      errores.push(`   ⛔ #${i} · ${tipo}\n        ${msg.slice(0, 300)}`);
      traza.push(`   #${i}  ${String(ini).padStart(5)}ms → ${String(Date.now() - t0).padStart(6)}ms  ⛔ ${tipo}`);
      return false;
    }
  };
  const resultados = await Promise.all(
    Array.from({ length: ESCRITORES }, (_, i) => escribe(i)),
  );
  traza.sort().forEach((l) => console.log(l));
  if (errores.length > 0) {
    console.log('\n   ── el porqué de cada fallo (el TIPO decide el remedio)');
    errores.forEach((l) => console.log(l));
  }
  const acabaron = resultados.filter(Boolean).length;
  check(`⭐ ACABAN LAS ${ESCRITORES}`, acabaron === ESCRITORES,
    `${acabaron}/${ESCRITORES}` + (acabaron < ESCRITORES ? ' — al perdedor se lo come el usuario' : ''));

  // ── ③ ⭐⭐⭐ ¿HUBO carrera? — lo que separa este gate de uno decorativo ────
  console.log('\n── ③ ⭐⭐⭐ ¿hubo conflicto DE VERDAD?');
  const despues = await conflictos();
  const nuevos = antes !== null && despues !== null ? despues - antes : null;
  if (nuevos === null) {
    console.log('   🟡 sin contador no se puede afirmar que hubiera carrera');
    noConcluyente = true;
  } else if (nuevos === 0) {
    console.log('   🟡 CERO conflictos nuevos: las escrituras NO se solaparon.');
    console.log('      ⇒ que acabaran las ' + ESCRITORES + ' no prueba nada. Sube `S5_ESCRITORES`');
    console.log('        o repite con el cluster más cargado.');
    noConcluyente = true;
  } else {
    console.log(`   ✅ ⭐⭐⭐ ${nuevos} conflicto(s) nuevos en el catálogo (${antes} → ${despues})`);
    console.log('      ⇒ hubo carrera REAL, y aun así acabaron todas: el reintento del');
    console.log('        cliente Iceberg funciona a través de la cara.');
  }

  // ── ④ ⭐⭐ y NO SE PERDIÓ NADA ─────────────────────────────────────────────
  //
  // El control de corrección. Un reintento que reconstruye mal su commit acaba sin error
  // y deja la fila fuera — el fallo silencioso que este repositorio persigue.
  console.log('\n── ④ ⭐⭐ ¿están TODAS las filas? (un reintento malo acaba y pierde datos)');
  const nombres = await nombresDe(marca);
  const faltan = Array.from({ length: ESCRITORES }, (_, i) => `s5_${marca}_${i}`)
    .filter((n) => !nombres.includes(n));
  check('ninguna escritura se perdió', faltan.length === 0,
    faltan.length === 0 ? `${nombres.length}/${ESCRITORES} presentes` : `⛔ faltan: ${faltan.join(', ')}`);

  // ⭐ El control que no depende de los nombres ni del `LIKE`: el TOTAL tiene que subir
  // en exactamente lo que se escribió. Es lo que habría desmentido en el sitio la falsa
  // alarma de «pérdida de datos» — el total no bajaba, sólo no subía.
  const filasDespues = await totalFilas();
  check('⭐ el TOTAL sube en exactamente las escrituras que acabaron',
    filasDespues - filasAntes === acabaron,
    `${filasAntes} → ${filasDespues} (+${filasDespues - filasAntes}, acabaron ${acabaron})`);

  console.log('\n── VEREDICTO');
  if (fallos === 0 && !noConcluyente) {
    console.log('\n⭐⭐⭐ S·5·① VERDE, y con evidencia: hubo conflicto real y las escrituras');
    console.log('   sobrevivieron todas, sin perder una fila. El reintento OCC funciona');
    console.log('   HEREDADO del cliente Iceberg — y este gate impide romperlo en silencio.');
  } else if (fallos === 0) {
    console.log('\n🟡 NO CONCLUYENTE: acabaron todas y no se perdió nada, pero **no se pudo');
    console.log('   probar que hubiera carrera**. No cuenta como verde: sin conflicto, este');
    console.log('   gate no distingue un reintento que funciona de uno que nunca se usó.');
  } else {
    console.log(`\n⛔ S·5·①: ${fallos} comprobación(es).`);
  }
  console.log(`\n⚠️ Quedan ${ESCRITORES} filas \`s5_${marca}_*\` en \`${TABLA}\`.\n`);
  process.exit(fallos === 0 && !noConcluyente ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
