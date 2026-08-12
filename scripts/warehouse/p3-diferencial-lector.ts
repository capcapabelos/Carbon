/**
 * ⭐⭐⭐ P·3 · EL DIFERENCIAL — el lector del plan contra los escáneres de texto.
 *
 *   npx tsx scripts/warehouse/p3-diferencial-lector.ts
 *   … --trinquete   sale 1 si aparece una discrepancia NUEVA
 *
 * **Corre EN FRÍO**: fixtures (P·1) + `sql-parse.ts`. Sin red, sin motor.
 *
 * ── POR QUÉ ESTA FASE ES EL CORAZÓN ──────────────────────────────────────────
 *
 * Tiene una propiedad que casi nunca se tiene: **las dos implementaciones existen a la
 * vez**. Se pueden comparar ANTES de cambiar nada, sobre las mismas sentencias, y ver
 * exactamente dónde difieren.
 *
 * ⚠️ Y la regla que la hace útil: **donde discrepen, se investiga cuál miente.** No se
 * asume que gana el nuevo. Un diferencial que da por buena la implementación nueva no
 * mide: bendice.
 *
 * ── EL PIPELINE VIEJO SE REPRODUCE TAL Y COMO LO COMPONE PRODUCCIÓN ──────────
 *
 * No como me venga bien — eso es §12·19, la regla que ya costó una regresión en
 * producción («un gate que mide con lo que le venía bien no mide el sistema»).
 * Verificado en el código:
 *
 *   route.ts:210  internalQuery = stripSqlComments(query).trim()
 *   route.ts:352  extractDmlTarget(stripSqlComments(internalQuery))
 *   duck-plan:207 collapsed = rewriteDottedFromRefs(fragment, dialect)
 *   duck-plan:208 extractCteNames(collapsed) → se filtran de scanTableRefs(collapsed)
 *
 * ── LA NORMALIZACIÓN, Y LO QUE ESCONDE ───────────────────────────────────────
 *
 * El camino viejo COLAPSA `main.default.diets` a `diets` (`rewriteDottedFromRefs`), así
 * que para comparar hay que quedarse con el último segmento del lector. **Eso empata
 * artificialmente un caso en el que el viejo pierde la coordenada**, y por eso se
 * reporta aparte como `pierde-coordenada` en vez de contarlo como acuerdo.
 */
import { readFileSync } from 'node:fs';
import { PLAN_CORPUS } from '../../lib/warehouse/query/plan-corpus';
import { leerPlan } from '../../lib/warehouse/query/plan-reader';
import {
  scanTableRefs, extractCteNames, extractDmlTarget, rewriteDottedFromRefs,
} from '../../lib/warehouse/query/sql-parse';
import { quitarComentarios } from '../../lib/warehouse/catalog-sql/tokens';

const TRINQUETE = process.argv.includes('--trinquete');

interface Fixture { sql: string; ok: boolean; parsed?: string; error?: string }
const FIXTURES: { casos: Record<string, Fixture> } =
  JSON.parse(readFileSync('lib/warehouse/query/plan-fixtures.json', 'utf8'));

/** El camino VIEJO, compuesto como en producción. */
function viejo(sql: string) {
  const internal = quitarComentarios(sql).trim();
  const destino = extractDmlTarget(internal);
  const collapsed = rewriteDottedFromRefs(internal, 'spark');
  const ctes = extractCteNames(collapsed);
  const scan = scanTableRefs(collapsed);
  return {
    tokens: scan.names.filter((t) => !ctes.has(t.toLowerCase())),
    funciones: scan.functions,
    destino,
  };
}

const ult = (r: string[]) => r[r.length - 1] ?? '';
const conj = (a: string[]) => [...new Set(a.map((s) => s.toLowerCase()))].sort();

/**
 * ⚠️ **La 1ª versión de este comparador MENTÍA, y en contra del lector nuevo.**
 *
 * Normalizaba el lado nuevo al ÚLTIMO SEGMENTO siempre, así que `information_schema.
 * tables` (que el viejo conserva entero, a propósito, desde M5·N5) salía como
 * discrepancia — cuando el lector tenía la respuesta **más completa**, no otra. Igual
 * con el destino `main.default.diets`.
 *
 * ⇒ Un token viejo casa con una referencia nueva si coincide con **cualquiera** de sus
 * dos formas legítimas: la coordenada entera (`a.b.c`) o el último segmento (`c`) —
 * porque `rewriteDottedFromRefs` colapsa unas y conserva otras. Comparar sólo contra
 * una de las dos es medir el instrumento.
 */
const formas = (r: string[]) => [r.join('.').toLowerCase(), ult(r).toLowerCase()];

function igualRefs(viejos: string[], nuevos: string[][]): boolean {
  const v = conj(viejos);
  const pendientes = [...nuevos];
  for (const t of v) {
    const i = pendientes.findIndex((r) => formas(r).includes(t));
    if (i < 0) return false;
    pendientes.splice(i, 1);
  }
  return pendientes.length === 0;
}
const igual = (a: string[], b: string[]) => JSON.stringify(conj(a)) === JSON.stringify(conj(b));

/**
 * ⛔ Discrepancias YA ESTUDIADAS, con el veredicto de quién miente.
 *
 * Es la línea base: lo que está aquí no vuelve a poner rojo el gate, pero **cualquier
 * discrepancia nueva sí**. Sin esta raya, un diferencial con 10 diferencias conocidas
 * deja de leerse a la semana.
 */
const ESTUDIADAS: Record<string, string> = {
  // ── ⭐ LA FAMILIA GRANDE: el destino de un DML no era una «referencia» ──────
  //
  // `scanTableRefs` sólo mira tras `FROM`/`JOIN`. Un `UPDATE x` no tiene `FROM`, así
  // que el camino viejo **no ve ninguna tabla** y el destino viaja por otro carril
  // (`extractDmlTarget`). El lector unifica: el destino ES una referencia, y encima
  // anotada con su privilegio.
  //
  // ⭐⭐ Y midiendo salió lo que lo convierte en hallazgo y no en matiz:
  // `delete-simple` SÍ empata. ¿Por qué? Porque `DELETE **FROM** x` lleva la palabra
  // `FROM` y el escáner la pilla de rebote. ⇒ **La cobertura del destino dentro de
  // `baseTables` dependía de si el verbo usa la palabra FROM.** Eso es un accidente,
  // no un diseño — y es la lección de M6 otra vez: *el verbo no es el eje*.
  //
  // Veredicto: **no miente ninguno; el viejo se DESCOMPONE por accidente.** Gana el
  // nuevo, y con una consecuencia para P·4 anotada abajo.
  'update-pelado:tablas': 'descomposición: el destino no pasaba por scanTableRefs. Gana el nuevo.',
  'update-cualificado:tablas': 'ídem, y además el viejo perdía la coordenada.',
  'cte-antes-de-dml:tablas': 'ídem, con prólogo WITH — que al viejo encima le tapaba el ancla `^`.',
  'merge:tablas': 'ídem: el viejo no veía NI destino NI origen del MERGE.',
  'insert-values:tablas': 'ídem.',
  'insert-select:tablas': 'ídem: el viejo veía sólo la FUENTE.',
  'insert-overwrite:tablas': 'ídem: el viejo veía sólo la FUENTE.',
  'merge-con-insert:tablas': 'ídem: el viejo no veía NI destino NI origen del MERGE.',

  // ── ⭐⭐⭐ P·3 · Y UNA SUBFAMILIA NUEVA: el verbo que no está en la lista ────
  //
  // `insert-overwrite:destino` no es «el viejo se descompone»: es que el viejo
  // **no reconoce la sentencia en absoluto**. `locateDmlCommand` busca `INSERT\s+INTO`,
  // y un `INSERT OVERWRITE` no lleva `INTO` ⇒ `extractDmlTarget` devuelve `null`.
  //
  // ⇒ Es EXACTAMENTE el mismo accidente que bloquea `ALTER TABLE … ADD COLUMN`:
  // `classifyForRouting` dice «esto escribe», la lista de verbos no sabe leer su
  // destino, y la ruta responde «no declara un destino reconocible» culpando al SQL del
  // usuario. Otro verbo perdido por una regex, no por una decisión.
  //
  // Veredicto: **gana el nuevo, y de calle.** El motor no sólo nombra el destino: lo
  // anota con `INSERT,DELETE`, que además dice que ese verbo BORRA.
  'insert-overwrite:destino': 'el viejo NO reconoce el verbo (busca `INSERT INTO`, y un OVERWRITE no lleva INTO). Gana el nuevo.',

  // ── ⭐⭐⭐ P·5 · EL DDL DE ESQUEMA — el verbo que el editor RECHAZABA ───────
  //
  // El viejo no ve NADA en un `ALTER TABLE`: ni tabla ni destino. No es que se
  // descomponga —como en los DML, donde el destino viajaba por otro carril— es que
  // `ALTER` no está en su lista de cinco verbos, así que `extractDmlTarget` devuelve
  // `null` y la ruta contestaba «tu sentencia no declara un destino reconocible».
  //
  // ⚠️ Y las `tablas` en `[]` son lo grave, no el destino: una lista vacía **no
  // significa «no toca nada»**. Si algún día alguien enrutara un ALTER por el camino
  // viejo, la puerta autorizaría **cero tablas** y lo dejaría pasar creyendo que es
  // inofensivo. Fail-open de manual.
  //
  // Veredicto: gana el nuevo en los seis. El plan nombra la tabla (`UnresolvedTable`)
  // y el lector la pone en LAS DOS: `referencias` —para que la puerta la autorice— y
  // `destino` —para que haya qué autorizar—.
  'alter-add-column:tablas': 'el viejo no ve NINGUNA tabla en un ALTER. Gana el nuevo.',
  'alter-add-column:destino': 'ALTER no está en la lista de cinco verbos ⇒ destino `null`. Gana el nuevo.',
  'alter-drop-column:tablas': 'ídem.',
  'alter-drop-column:destino': 'ídem.',
  'alter-rename-column:tablas': 'ídem.',
  'alter-rename-column:destino': 'ídem.',

  // ── ⭐⭐ La que decide de verdad ───────────────────────────────────────────
  //
  // El viejo extrae `destino=diets` y **habría seguido adelante** con una sentencia que
  // Spark no sabe planificar (`INTERNAL_ERROR`): abriría la transacción del ledger y
  // fallaría en el motor. El lector la rechaza antes de tocar nada.
  //
  // Veredicto: **miente el viejo.** Gana el nuevo, y es el caso que justifica la
  // guardia fail-closed de §5·2.
  'cte-homonima-del-destino:rechazo':
    'el viejo daba por buena una sentencia que el motor no puede planificar. Gana el nuevo.',
};

/**
 * ⚠️⚠️ CONSECUENCIA PARA P·4, que sale de la familia grande y hay que tener delante:
 *
 * Al unificar, **el destino de escritura pasará a aparecer en `referencias`**. Si la
 * puerta valida cada referencia como «tiene que ser LEGIBLE», una tabla en la que un
 * principal puede ESCRIBIR pero no leer empezaría a fallar donde antes pasaba.
 *
 * ⇒ P·4 tiene que distinguir los dos permisos usando `privilegioRequerido`, que es
 * justo el dato que el plan regala. No es un problema del lector: es el trabajo que el
 * lector acaba de hacer posible.
 */

interface Dif { id: string; campo: string; viejo: string; nuevo: string }

function main() {
  console.log(`\n⭐⭐⭐ P·3 · DIFERENCIAL — lector del plan  vs  escáneres de texto`);
  console.log(`   ${PLAN_CORPUS.length} sentencias · en frío\n`);

  const difs: Dif[] = [];
  const pierdenCoordenada: string[] = [];
  let comparados = 0;

  for (const caso of PLAN_CORPUS) {
    const fx = FIXTURES.casos[caso.id];
    if (!fx) continue;
    const r = leerPlan(fx.ok ? (fx.parsed ?? '') : (fx.error ?? ''));
    const v = viejo(caso.sql);

    // Si el lector RECHAZA, no hay hechos que comparar — pero sí hay algo que decir:
    // ¿qué hacía el viejo con esa misma sentencia? Si el viejo sacaba tablas de un SQL
    // que el motor no sabe planificar, eso es exactamente el fail-open que P·1 destapó.
    if (!r.ok) {
      const viejoVeAlgo = v.tokens.length > 0 || v.destino !== null;
      console.log(`  ⚪ ${caso.id.padEnd(28)} lector RECHAZA (${r.motivo})`
        + `${viejoVeAlgo ? `  ⚠️ el viejo SÍ veía: tablas=[${v.tokens}] destino=${v.destino}` : '  · el viejo tampoco veía nada'}`);
      if (viejoVeAlgo) {
        difs.push({ id: caso.id, campo: 'rechazo', viejo: `tablas=[${v.tokens}] destino=${v.destino}`, nuevo: `RECHAZA (${r.motivo})` });
      }
      continue;
    }
    comparados++;

    const nuevoTokens = r.hechos.referencias.map((x) => x.join('.'));
    const okTablas = igualRefs(v.tokens, r.hechos.referencias);
    const okFunc = igual(v.funciones, r.hechos.funcionesDeTabla);
    const okDestino = r.hechos.destino === null
      ? v.destino === null
      : formas(r.hechos.destino).includes((v.destino ?? '').toLowerCase());

    if (!okTablas) difs.push({ id: caso.id, campo: 'tablas', viejo: `[${conj(v.tokens)}]`, nuevo: `[${conj(nuevoTokens)}]` });
    if (!okFunc) difs.push({ id: caso.id, campo: 'funciones', viejo: `[${conj(v.funciones)}]`, nuevo: `[${conj(r.hechos.funcionesDeTabla)}]` });
    if (!okDestino) difs.push({ id: caso.id, campo: 'destino', viejo: String(v.destino), nuevo: r.hechos.destino ? r.hechos.destino.join('.') : 'null' });

    // ⭐ El empate que esconde una PÉRDIDA: coinciden, pero el viejo se quedó con el
    // último segmento y el lector conserva la coordenada entera.
    const perdio = okTablas && r.hechos.referencias.some(
      (x) => x.length > 1 && v.tokens.some((t) => t.toLowerCase() === ult(x).toLowerCase()),
    );
    if (perdio) pierdenCoordenada.push(caso.id);

    const todo = okTablas && okFunc && okDestino;
    console.log(`  ${todo ? '✅' : '⛔'} ${caso.id.padEnd(28)} tablas=[${conj(nuevoTokens)}]`
      + `${r.hechos.destino ? ` destino=${r.hechos.destino.join('.')}` : ''}`
      + `${r.hechos.funcionesDeTabla.length ? ` fn=[${r.hechos.funcionesDeTabla}]` : ''}`);
  }

  // ── el reparto ────────────────────────────────────────────────────────────
  const nuevas = difs.filter((d) => !ESTUDIADAS[`${d.id}:${d.campo}`]);

  console.log(`\n${'═'.repeat(78)}`);
  console.log(`  comparados ${comparados}  ·  discrepancias ${difs.length} (nuevas ${nuevas.length})`
    + `  ·  empates que PIERDEN coordenada ${pierdenCoordenada.length}`);
  console.log(`${'═'.repeat(78)}`);

  if (difs.length) {
    console.log('\n  ⛔ DISCREPANCIAS — hay que decidir cuál miente en cada una:\n');
    for (const d of difs) {
      const caso = PLAN_CORPUS.find((c) => c.id === d.id)!;
      console.log(`   · ${d.id} [${d.campo}]`);
      console.log(`       viejo: ${d.viejo}`);
      console.log(`       nuevo: ${d.nuevo}`);
      console.log(`       sql:   ${caso.sql.replace(/\s+/g, ' ').slice(0, 96)}`);
      if (ESTUDIADAS[`${d.id}:${d.campo}`]) console.log(`       🔒 ${ESTUDIADAS[`${d.id}:${d.campo}`]}`);
      console.log('');
    }
  }

  if (pierdenCoordenada.length) {
    console.log('  ⚠️ EMPATAN, pero sólo porque se compara el ÚLTIMO SEGMENTO.');
    console.log('     En estos el camino viejo TIRA la coordenada y el lector la conserva:');
    console.log(`     ${pierdenCoordenada.join(' · ')}\n`);
  }

  if (TRINQUETE && nuevas.length) {
    console.error(`⛔ ${nuevas.length} discrepancia(s) NUEVA(s). Estudiarlas y anotarlas en ESTUDIADAS.\n`);
    process.exit(1);
  }
  console.log(TRINQUETE ? '✅ sin discrepancias nuevas.\n' : '');
}

main();
