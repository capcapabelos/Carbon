// lib/compute/plan-auditor.ts
// ============================================================================
// ⭐⭐ P·4 · EL AUDITOR DEL PLAN — ¿va el motor a leer algo que la puerta no vio?
// ============================================================================
//
// Approach: `docs/architecture/parser-plan-motor-approach.md` §6·quinquies.
//
// ── QUÉ PROBLEMA RESUELVE, CON EL NOMBRE QUE LE DA LA INDUSTRIA ──────────────
//
// Hoy la puerta decide sobre la lista de tablas que produce un **escáner de texto**
// (`scanTableRefs`) mientras el motor ejecuta lo que produce **su propio parser**. Dos
// parsers distintos decidiendo sobre la misma entrada es una clase de vulnerabilidad
// catalogada: **parser differential**. No es una analogía nuestra —es el mecanismo de
// los 1.207 bypasses de WAF de WAFFLED (2026) y de CVE-2026-52747 en ModSecurity—, y
// P·3 ya midió que en nuestro caso los dos parsers **discrepan en 7 sitios**.
//
// ── DÓNDE AUTORIZA LA INDUSTRIA, Y POR QUÉ SE PREGUNTA POR EL SQL EJECUTADO ──
//
// En el ANALIZADOR, sobre nombres **resueltos**, y **después de expandir las vistas**:
// PostgreSQL comprueba privilegios tras la reescritura (*«debido a la reescritura se
// acceden otras tablas que las de la consulta original»*), y Trino invoca
// `checkCanSelectFromColumns` durante el análisis con catálogo/esquema/tabla ya
// resueltos.
//
// ⇒ Por eso se audita **el SQL QUE SE EJECUTA**, no el que tecleó el usuario. Medido en
// P·4·0: sobre el del usuario, `SELECT * FROM una_vista` da `referencias=[la_vista]` y
// **las tablas de dentro quedarían sin gobernar**.
//
// ── ⭐ POR QUÉ AUDITA Y NO SUSTITUYE (TODAVÍA) ──────────────────────────────
//
// Un control de autorización no se cambia a ciegas: Envoy tiene *shadow rules*, Istio
// *dry-run*, OPA `dry-run`, los WAF *monitor mode*. Es la práctica estándar, y ésta es
// su etapa 1.
//
// ⚠️ **Con una diferencia a nuestro favor**: ellos ponen en sombra la DECISIÓN
// (permitir/denegar). Aquí se pone en sombra **la ENTRADA de la decisión** — qué
// objetos se tocan. No se prueba si la política acierta: se prueba si **estamos
// mirando los objetos correctos**.
//
// ⛔ **Y el destino NO es quedarse aquí.** Un modo sombra sin criterio de salida se
// queda de sombra para siempre, y eso sería institucionalizar el parser differential.
// El criterio está escrito abajo, y es parte del contrato de este módulo.

import { createHash } from 'node:crypto';
import type { SqlEngineAdapter } from './engine-adapter';
import { leerPlan } from '../warehouse/query/plan-reader';
import type { HechosDelPlan } from '../warehouse/query/plan-facts';

// ── ⚠️⚠️ POR QUÉ YA NO HAY «14 DÍAS» ────────────────────────────────────────
//
// P·4 pedía **14 días de tráfico**, con este motivo escrito: *«para que entren formas
// que un día suelto no trae — vistas, information_schema, multi-namespace, escrituras»*.
//
// ⇒ Los 14 días **nunca fueron el objetivo: eran un sustituto barato de COBERTURA**. Y
// como sustituto son malos **en nuestro caso concreto**, medido:
//
//   · hay **un solo inquilino con datos** (84 de 114 datasets en `main.default`);
//   · el tráfico son **3.961 eventos en 14 días**, y eso es TODAS las superficies;
//   · ⇒ dos semanas de este tráfico no traen más formas raras que una tarde de sondas
//     deliberadas. Estaríamos esperando a que alguien teclee por casualidad lo que
//     podemos inyectar a propósito — mientras el *parser differential* sigue vivo.
//
// ⇒ El calendario se sustituye por **cobertura demostrada**: las formas que estresan al
// lector, pasadas POR LA PUERTA, sin una sola `no-vista`.
//
// ── ⚠️⚠️ Y CUÁL ES EL CORPUS BUENO, QUE NO ES EL QUE PARECÍA ────────────────
//
// La primera versión de esta nota apuntaba a **C2 (114 sondas)**. **Es el corpus
// equivocado, y por su mayor virtud**: sus sondas son AUTÓNOMAS a propósito —`SELECT 1`,
// `SELECT CAST(…)`, `SELECT "hola"`, su cabecera dice *«no tocan el Warehouse»*—. Por la
// puerta darían **cero referencias** y el auditor estaría de acuerdo en las 114:
// **un aprobado vacío a escala**, que es justo el fallo (§12·30) que esto viene a cerrar.
//
// ⭐ El corpus bueno es **`lib/warehouse/query/plan-corpus.ts`** (31 sentencias), que es
// el que P·1/P·2/P·3 ya usan y el que SÍ tiene las formas que separan al lector de los
// escáneres viejos: referencias cualificadas y con backticks, joins, listas con coma,
// subconsultas, CTEs homónimas del destino, destinos de DML, TVFs y multi-namespace.
//
// ⚠️ Con un obstáculo declarado: esas formas nombran tablas (`diets`, `ventas`,
// `clientes`, `t1`…) que **en su mayoría no existen** en el inquilino, y la puerta las
// rechaza al resolver **antes** de que el auditor llegue a mirar. ⇒ El arnés tiene que
// materializar fixtures como ya hace C3 (`c3_corpus_num`), o reescribir las formas
// contra datasets reales. Eso es el trabajo, y decirlo es más útil que un número bonito.
export const CRITERIO_DE_SALIDA = {
  /**
   * ⭐⭐ EXPOSICIÓN REAL — y mide DIVERSIDAD, no volumen.
   *
   * ⚠️ Antes decía `queriesConVeredicto: 300`, y ese número **estaba puesto a ojo**
   * (heredado de un 500 igual de arbitrario). Peor: medía lo que no es. El auditor
   * **cachea por hash del SQL**, así que 300 repeticiones de la misma query son UNA
   * medición repetida 300 veces — y el criterio se habría cumplido sin haber visto
   * una sola forma nueva.
   *
   * Lo que ③ quiere garantizar es que **los usuarios escriben formas que el arnés no
   * anticipó**. Eso es diversidad. ⇒ se cuentan **formas DISTINTAS** (hashes de SQL
   * únicos) vistas en producción.
   *
   * ⭐ Y el número se DERIVA de lo MEDIDO: **12**, que es la diversidad que el arnés
   * demuestra de verdad. ⚠️ Corre 17 formas pero producen **12 SQL distintos**, porque
   * tras la reescritura varias colapsan en el mismo `planSql` (`select-pelado` y
   * `select-cualificado`, por ejemplo, acaban siendo la misma sentencia).
   *
   * Pedir 17 sería exigirle a la realidad **más diversidad de la que nuestro propio
   * banco de pruebas produce** — un criterio imposible disfrazado de exigente. Y elegir
   * el número por el recuento de formas en vez de por el de hashes es justo el error de
   * medir la intención en lugar del resultado.
   */
  formasDistintasEnProduccion: 12,
  /**
   * ⭐ Lo que sustituye a los 14 días: las formas del corpus pasadas POR LA PUERTA.
   *
   * ⚠️ **17, no 31, y el porqué es parte del criterio.** El arnés corre 21 de las 31
   * formas de `plan-corpus.ts` —omite `sintaxis-rota` (el motor la rechaza antes de
   * que haya nada que auditar), `tvf-prohibida` (la mide el corpus de lectura) y
   * `create-table`/`ctas` (dejarían una huérfana por corrida)—, y de esas 21 la puerta
   * rechaza 4 **por política suya, no por el auditor**:
   *
   *   · `tvf-permitida`      — exige al menos una tabla del Warehouse
   *   · `nombre-inexistente` — correcto: no existe
   *   · `insert-values` · `insert-select` — el editor no admite `INSERT` (B3, abierto)
   *
   * ⇒ 17 es **lo auditable hoy**, y el día que `INSERT` entre subirá a 19. Poner 31
   * sería un criterio que nadie puede cumplir; poner un número sin explicar de dónde
   * sale sería peor. La lista de exclusiones vive con el número, no en otro sitio.
   */
  formasDelCorpus: 17,
  discrepanciasSinExplicar: 0,
} as const;

// ── ⭐⭐⭐ EL LATIDO — lo que hace que el criterio se pueda CUMPLIR ───────────
//
// P·4·bis·0 persistió los desacuerdos y dio el hueco por cerrado. **No lo cerró**, y
// al correr el gate se vio por qué:
//
//   · `registrarDiscrepancia` sale antes de escribir cuando el veredicto es `acuerdo`
//     —correcto, un acuerdo no es información—, así que **un auditor que funciona no
//     escribe NUNCA**;
//   · y el gate anclaba su ventana en el PRIMER evento del auditor.
//
// ⇒ Si la sombra funciona **perfecto**, la ventana no arranca jamás y el criterio es
// **INSATISFACIBLE justo en el caso que se quería alcanzar**. El instrumento escrito
// para que la sombra no fuera eterna la hacía eterna.
//
// Y había un segundo agujero del mismo tamaño: sin ninguna escritura, un auditor
// `off` y un auditor `shadow` de acuerdo con todo producen **la misma salida exacta**.
// La exposición se medía con el tráfico **del sistema**, que no dice nada sobre si el
// auditor llegó a mirar algo. Es §12·30 —*cero discrepancias con cero tráfico no es
// evidencia, es silencio*— reintroducida un nivel más arriba, por el propio
// instrumento que existía para cerrarla.
//
// ── QUÉ ES ───────────────────────────────────────────────────────────────────
//
// Un evento **barato y periódico** que dice *«el auditor está mirando, y lleva N
// veredictos»*. Con él la ventana arranca **cuando se enciende la sombra**, no cuando
// algo falla; y la exposición se cuenta en **queries auditadas**, que es lo que el
// criterio siempre quiso decir con sus 500 — un número que hasta hoy estaba declarado
// y **no lo evaluaba nadie**.
//
// ⚠️ Barato de verdad: **NO una fila por query**. Un contador en proceso, una fila al
// primer veredicto de cada runtime —que en serverless es la señal de que ese runtime
// existe— y otra cada `LATIDO_CADA`. Coste ≈ 1/50 de contar acuerdos de uno en uno.
//
// ⭐ Y cuenta APARTE los veredictos que no lo son (`ilegible`/`no-medido`): un auditor
// roto en silencio produciría 500 «mediciones» sin haber medido nada, y el gate tiene
// que poder verlo. Aprobar por volumen sin mirar la calidad del volumen es la misma
// trampa otra vez.
export const LATIDO_CADA = 50;

/** El prefijo que distingue un latido de una discrepancia dentro de `access_events`. */
export const LATIDO_PREFIJO = 'latido:';

/**
 * La forma del latido, en UN solo sitio.
 *
 * Escribirla aquí y leerla aquí es la lección de `ident.ts` (C1): el día que el emisor
 * y el lector la escriben cada uno por su lado, divergen — y el que se entera es el
 * gate, dando un verde que no significa nada.
 */
export function formatearLatido(
  modo: ModoAuditor,
  veredictos: number,
  sinVeredicto: number,
  origen = origenDelAuditor(),
): string {
  const suf = origen ? ` origen=${origen}` : '';
  return `${LATIDO_PREFIJO}${modo} veredictos=${veredictos} sinVeredicto=${sinVeredicto}${suf}`;
}

// ── ⭐⭐ DE DÓNDE VIENE EL VEREDICTO, Y POR QUÉ HAY QUE SABERLO ──────────────
//
// El criterio de salida tiene DOS condiciones que miden cosas distintas:
//   ② COBERTURA — las formas del corpus, que las produce un ARNÉS a propósito;
//   ③ EXPOSICIÓN — queries de USUARIO, que demuestran que el auditor vive en el
//      camino caliente.
//
// ⛔ Si los latidos del arnés fueran indistinguibles, correr el arnés diez veces
// satisfaría ③ **sin un solo usuario**: el criterio se aprobaría a sí mismo. Es la
// misma clase de trampa que §12·30 (silencio leído como salud), sólo que al revés —
// ruido propio leído como tráfico ajeno.
//
// ⇒ El arnés se DECLARA (`PLAN_AUDITOR_ORIGEN=arnes`) y el gate cuenta por separado.
// Un latido sin origen es tráfico real, que es el defecto correcto: lo que se marca
// es lo artificial, no lo genuino.
export function origenDelAuditor(): string {
  return (process.env.PLAN_AUDITOR_ORIGEN ?? '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
}

export interface Latido { modo: string; veredictos: number; sinVeredicto: number; origen: string | null }

// ── El sello de COBERTURA que deja el arnés del corpus ───────────────────────
//
// Se declara **aquí y ahora**, aunque el arnés todavía no exista, por la misma razón
// que el latido: el emisor y el lector tienen que compartir la forma. Definirla cuando
// se escriba el emisor garantiza que el gate la lea de otra manera — y entonces el gate
// aprueba o suspende por un desajuste de formato, no por el sistema.
export const COBERTURA_PREFIJO = 'cobertura:';

export function formatearCobertura(formas: number, noVista: number): string {
  return `${COBERTURA_PREFIJO}corpus formas=${formas} noVista=${noVista}`;
}

export interface Cobertura { formas: number; noVista: number }

export function leerCobertura(reason: string | null | undefined): Cobertura | null {
  if (!reason || !reason.startsWith(COBERTURA_PREFIJO)) return null;
  const m = /^cobertura:corpus formas=(\d+) noVista=(\d+)$/.exec(reason.trim());
  return m ? { formas: Number(m[1]), noVista: Number(m[2]) } : null;
}

/** Lee un latido. `null` si la línea no lo es —o si no se puede leer, que no es lo mismo
 *  que un cero: un latido ilegible se cuenta como ausencia, nunca como aprobado. */
export function leerLatido(reason: string | null | undefined): Latido | null {
  if (!reason || !reason.startsWith(LATIDO_PREFIJO)) return null;
  // El sufijo `origen=` es OPCIONAL: los latidos escritos antes de existir no lo
  // llevan, y tratarlos como ilegibles borraría medición ya hecha.
  const m = /^latido:(\w+) veredictos=(\d+) sinVeredicto=(\d+)(?: origen=([a-z0-9_-]+))?$/.exec(reason.trim());
  return m ? { modo: m[1]!, veredictos: Number(m[2]), sinVeredicto: Number(m[3]), origen: m[4] ?? null } : null;
}

/** `off` no mide · `shadow` mide y NO decide · `enforce` rechaza (el destino). */
export type ModoAuditor = 'off' | 'shadow' | 'enforce';

export function modoDelAuditor(): ModoAuditor {
  // ⚠️⚠️ `.trim()`, y no es cosmético: sin él, un valor con un salto de línea o un
  // espacio —lo que cualquier `printf`/copiar-pegar puede dejar— se convierte en `off`
  // **en silencio**. Medido el 08-11: el owner corrió 17 queries en producción y el
  // auditor no escribió NADA; hicieron falta veinte minutos de contar peticiones al
  // puente para saber si estaba apagado o si la escritura se perdía.
  const bruto = (process.env.PLAN_AUDITOR ?? '').trim();
  const v = bruto.toLowerCase();
  if (v === 'shadow' || v === 'enforce') return v;
  // ⭐ Y lo que de verdad faltaba: DISTINGUIR «no está puesto» de «está puesto a algo
  // que no reconozco». Los dos daban `off` sin dejar rastro, y un modo que se apaga
  // solo sin decirlo es exactamente lo que este módulo existe para no hacer.
  if (bruto) console.log(`[auditor] PLAN_AUDITOR=${JSON.stringify(bruto)} no se reconoce ⇒ off`);
  return 'off';
}

export type Veredicto =
  /** Todo lo que el motor va a leer, la puerta lo vio. */
  | { estado: 'acuerdo'; referencias: string[] }
  /** ⛔ El motor va a leer algo que la puerta NO miró. Es el agujero. */
  | { estado: 'no-vista'; faltan: string[]; referencias: string[] }
  /** El motor no supo planificar, o el lector no reconoció la forma. */
  | { estado: 'ilegible'; motivo: string }
  /** No se pudo preguntar (motor caído, timeout). **No es un veredicto**. */
  | { estado: 'no-medido'; motivo: string };

// ── La caché ─────────────────────────────────────────────────────────────────
//
// ⭐ Es GLOBAL, y es seguro: el plan **parsed** es función PURA del texto —no resuelve
// nombres ni depende del inquilino (§3 del approach)—, así que su única entrada es el
// SQL, que ya es de quien pregunta. Dos inquilinos con el mismo SQL merecen el mismo
// parseo, y compartirlo no filtra nada.
//
// Sin ella el auditor costaría ~500 ms POR QUERY; con ella, sólo la primera vez que se
// ve una sentencia — y un editor SQL reejecuta lo mismo constantemente.
const CACHE = new Map<string, HechosDelPlan>();
const CACHE_MAX = 500;

function cachear(clave: string, h: HechosDelPlan) {
  if (CACHE.size >= CACHE_MAX) CACHE.delete(CACHE.keys().next().value as string);
  CACHE.set(clave, h);
}

/** Sólo para tests. */
export function limpiarCacheAuditor() { CACHE.clear(); }

// ── La comparación ───────────────────────────────────────────────────────────

const norm = (s: string) => s.trim().toLowerCase();

/**
 * ¿Está esta referencia del plan cubierta por lo que la puerta miró?
 *
 * Se acepta por **cualquiera de las dos formas legítimas** —coordenada entera o último
 * segmento— porque la puerta guarda tokens tal y como los resolvió el catálogo, unos
 * cualificados y otros pelados. Comparar contra una sola forma mide el instrumento, no
 * el sistema (lección de P·3, donde el comparador mintió antes que el lector).
 */
function cubierta(ref: string[], vistos: Set<string>): boolean {
  const entera = norm(ref.join('.'));
  const ultima = norm(ref[ref.length - 1] ?? '');
  return vistos.has(entera) || vistos.has(ultima);
}

export interface EntradaAuditor {
  engine: SqlEngineAdapter;
  /** ⭐ El SQL que se va a EJECUTAR — con las vistas ya expandidas. Ver P·4·0. */
  sqlEjecutado: string;
  /** Todo lo que la puerta miró: las bases del plan **y** el destino de escritura. */
  vioLaPuerta: string[];
  /** Para poder anotar la forma. Sin él no se anota — nunca se inventa un inquilino. */
  workspaceId?: string | null;
  session: unknown;
  signal?: AbortSignal;
}

/**
 * Audita una sentencia. **Nunca lanza**: en sombra, un fallo del auditor no puede ser
 * un fallo de la query — sería convertir un instrumento de medida en un modo de fallo.
 */
export type ObtencionDeHechos =
  | { ok: true; hechos: HechosDelPlan }
  | { ok: false; estado: 'ilegible' | 'no-medido'; motivo: string };

/**
 * Los hechos del plan de una sentencia, cacheados.
 *
 * ⭐ Se exporta porque **P·6 los necesita igual que el auditor**, y pedirlos dos veces
 * sería pagar dos viajes por la misma pregunta. Un solo sitio que habla con el motor,
 * una sola caché.
 */
export async function hechosDelPlan(
  e: Pick<EntradaAuditor, 'engine' | 'sqlEjecutado' | 'session' | 'signal'>,
): Promise<ObtencionDeHechos> {
  const clave = createHash('sha256').update(e.sqlEjecutado).digest('hex');
  const enCache = CACHE.get(clave);
  if (enCache) return { ok: true, hechos: enCache };

  let texto: string;
  try {
    const r = await e.engine.runQuery(
      {
        sql: `EXPLAIN EXTENDED ${e.sqlEjecutado}`,
        catalog: { entries: [], substrate: 'iceberg' },
        session: e.session as never,
        op: 'read',
      } as never,
      { signal: e.signal },
    );
    texto = (r.rows ?? []).map((f) => Object.values(f as Record<string, unknown>)[0]).join('\n');
  } catch (err) {
    // El motor no contestó. NO es un veredicto: es la ausencia de uno, y se dice.
    return { ok: false, estado: 'no-medido', motivo: err instanceof Error ? err.message.slice(0, 120) : 'error' };
  }

  const i = texto.indexOf('== Parsed Logical Plan ==');
  const parsed = i < 0 ? texto : (() => {
    const resto = texto.slice(i + '== Parsed Logical Plan =='.length);
    const j = resto.indexOf('== ');
    return (j < 0 ? resto : resto.slice(0, j)).trim();
  })();

  const lectura = leerPlan(parsed);
  if (!lectura.ok) {
    return { ok: false, estado: 'ilegible', motivo: `${lectura.motivo}: ${lectura.detalle.slice(0, 120)}` };
  }
  cachear(clave, lectura.hechos);
  return { ok: true, hechos: lectura.hechos };
}

/**
 * ⭐⭐ Anota que se ha visto una FORMA nueva. Una fila por forma, no por query.
 *
 * El auditor ya cachea por `sha256(sql)`; un fallo de caché **es** «forma que este
 * runtime no había visto». Escribir ahí sale casi gratis —el volumen está acotado por
 * el número de formas distintas, no por el tráfico— y es lo único que permite medir
 * diversidad en vez de repetición.
 *
 * ⚠️ Un runtime nuevo vuelve a verlas todas como nuevas, así que puede haber filas
 * repetidas entre runtimes. **Se deduplica al LEER** (contando hashes distintos), no
 * al escribir: coordinar entre runtimes serverless costaría más que la propia medida.
 */
async function registrarForma(workspaceId: string | null, sqlEjecutado: string, origen: string): Promise<void> {
  if (!workspaceId) return;
  const hash = createHash('sha256').update(sqlEjecutado).digest('hex').slice(0, 64);
  await escribirEvento(workspaceId, 'ok', `forma:${origen || 'usuario'}`, hash);
}

export async function auditarPlan(e: EntradaAuditor): Promise<Veredicto> {
  const clave = createHash('sha256').update(e.sqlEjecutado).digest('hex');
  let hechos = CACHE.get(clave);

  if (!hechos) {
    let texto: string;
    try {
      const r = await e.engine.runQuery(
        {
          sql: `EXPLAIN EXTENDED ${e.sqlEjecutado}`,
          catalog: { entries: [], substrate: 'iceberg' },
          session: e.session as never,
          op: 'read',
        } as never,
        { signal: e.signal },
      );
      texto = (r.rows ?? []).map((f) => Object.values(f as Record<string, unknown>)[0]).join('\n');
    } catch (err) {
      // El motor no contestó. NO es un veredicto: es la ausencia de uno, y se dice.
      return { estado: 'no-medido', motivo: err instanceof Error ? err.message.slice(0, 120) : 'error' };
    }

    const i = texto.indexOf('== Parsed Logical Plan ==');
    const parsed = i < 0 ? texto : (() => {
      const resto = texto.slice(i + '== Parsed Logical Plan =='.length);
      const j = resto.indexOf('== ');
      return (j < 0 ? resto : resto.slice(0, j)).trim();
    })();

    const lectura = leerPlan(parsed);
    if (!lectura.ok) return { estado: 'ilegible', motivo: `${lectura.motivo}: ${lectura.detalle.slice(0, 120)}` };
    hechos = lectura.hechos;
    cachear(clave, hechos);
    // ⭐ Fallo de caché = forma nueva para este runtime. Es el único punto donde se
    // sabe, y anotarlo aquí es lo que convierte ③ en una medida de DIVERSIDAD.
    void registrarForma(e.workspaceId ?? null, e.sqlEjecutado, origenDelAuditor());
  }

  // ⭐⭐ LA COMPARACIÓN ES SIMÉTRICA, y N·3 es quien lo destapó.
  //
  // `cubierta()` ya probaba las dos formas legítimas **del lado del PLAN** (coordenada
  // entera o último segmento). Faltaba hacerlo del lado de LA PUERTA, y mientras el
  // namespace físico espejaba la taxonomía no se notaba: los dos lados escribían la
  // misma cadena.
  //
  // Con el namespace OPACO dejan de coincidir — medido por el arnés:
  //   la puerta anotó  `main.default.p4_fx_a`   (la coordenada LÓGICA)
  //   el plan devolvió `prod.w_<hex>.p4_fx_a`   (la FÍSICA)
  // …y el auditor cantó `no-vista` sobre una tabla que la puerta SÍ autorizó. Un
  // falso positivo en `enforce` habría rechazado la query de un usuario legítimo.
  //
  // ⇒ Cada token visto entra por su forma entera Y por su último segmento. Comparar
  // sólo una forma mide el instrumento, no el sistema — la lección de P·3, que aquí
  // faltaba aplicar en el otro sentido.
  const vistos = new Set<string>();
  for (const t of e.vioLaPuerta) {
    const n = norm(t);
    if (!n) continue;
    vistos.add(n);
    const ultimo = n.split('.').pop();
    if (ultimo) vistos.add(ultimo);
  }
  const referencias = hechos.referencias.map((r) => r.join('.'));
  const faltan = hechos.referencias.filter((r) => !cubierta(r, vistos)).map((r) => r.join('.'));

  return faltan.length === 0
    ? { estado: 'acuerdo', referencias }
    : { estado: 'no-vista', faltan, referencias };
}

/**
 * ⭐⭐ P·4·bis·0 · PERSISTIR LA DISCREPANCIA — porque si no, el criterio no se puede
 * evaluar y la sombra es para siempre.
 *
 * ── EL HUECO QUE ESTO CIERRA ─────────────────────────────────────────────────
 *
 * P·4 escribió el criterio de salida (`CRITERIO_DE_SALIDA`) pero **no el instrumento
 * para comprobarlo**: el veredicto iba a `console.log`, y en un runtime serverless eso
 * es efímero — no hay contador ni historial. Un criterio que no se puede evaluar no
 * gobierna nada, y el modo sombra se vuelve permanente por omisión. Es exactamente el
 * fallo clásico del patrón, cometido por quien lo había advertido.
 *
 * ── SÓLO SE PERSISTE EL DESACUERDO ──────────────────────────────────────────
 *
 * Un acuerdo no es información: son la inmensa mayoría y escribir una fila por query
 * costaría más que el propio auditor. **Una discrepancia sí es un evento**, y raro. El
 * criterio se evalúa por su AUSENCIA durante una ventana, que es la forma barata y
 * correcta de medir esto.
 *
 * ── POR QUÉ EN `access_events` Y NO EN UNA TABLA NUEVA ──────────────────────
 *
 * Porque **una discrepancia del auditor ES un evento de gobernanza**: dice que el motor
 * iba a leer algo que la puerta no miró. Va donde ya viven los demás, con
 * `surface='plan-auditor'`, y sin migración.
 *
 * ⚠️ Con una concesión declarada: se escribe `outcome='ok'` —que es la verdad de lo
 * que le pasó a la petición, porque en shadow no se deniega nada— y el hallazgo va en
 * `denied_reason` con el prefijo del modo.
 *
 * ⚠️⚠️ **CORRECCIÓN (2026-08-11, medida).** Aquí ponía que el CHECK «sólo admite
 * `ok | denied` (probado)». **Es falso**: la sonda contra la BD desplegada insertó los
 * tres valores de la migración 20261267 —`ok`, `denied` y **`error`**— sin error. La
 * decisión de escribir `ok` **no cambia** (una discrepancia en sombra no es un error
 * de la petición, y `error` significaría otra cosa), pero el MOTIVO que la justificaba
 * estaba mal medido, y un motivo falso envejece peor que una decisión discutible. Lo
 * que sí sigue siendo cierto es que **no hay un valor para «divergencia»** y añadirlo
 * exige migración.
 */
/**
 * El cliente, importado **una vez**.
 *
 * La importación es dinámica a propósito —no arrastrar el cliente de BD a todo bundle
 * que toque el auditor—, pero pedirla en cada escritura era gratuito sólo en apariencia.
 * ⚠️ Y el fallo se destapó midiendo: dos escrituras emitidas en el mismo tick dejaban
 * **una sola** fila, porque el segundo `import()` concurrente no llegaba a resolver.
 * En Node el registro de módulos lo habría deduplicado solo; aquí se hace explícito, que
 * es lo que además permite que un test pueda ver lo que de verdad pasa.
 *
 * Si la importación falla, **no se cachea el fallo**: se olvida y se reintenta la
 * próxima. Cachear un error transitorio lo volvería permanente — la misma regla que
 * hace que la idempotencia del editor sólo guarde los éxitos.
 */
let _cliente: Promise<{ from: (t: string) => { insert: (f: unknown) => Promise<unknown> } }> | null = null;
function cliente() {
  if (!_cliente) {
    _cliente = import('../db/client')
      .then((m) => m.default as never)
      .catch((e) => { _cliente = null; throw e; });
  }
  return _cliente;
}

async function escribirEvento(
  workspaceId: string,
  outcome: 'ok' | 'denied',
  denied_reason: string,
  query_hash?: string,
): Promise<void> {
  try {
    const supabaseAdmin = await cliente();
    await supabaseAdmin.from('access_events').insert({
      workspace_id: workspaceId,
      actor_kind: 'service',
      actor_id: 'plan-auditor',
      securable_kind: 'workspace',
      securable_id: workspaceId,
      operation: 'resolve',
      surface: 'plan-auditor',
      engine: 'spark',
      outcome,
      denied_reason: denied_reason.slice(0, 300),
      ...(query_hash ? { query_hash } : {}),
    });
  } catch {
    // ⚠️ Registrar NUNCA puede tumbar una query. Un instrumento que se convierte en
    // modo de fallo deja de ser un instrumento — la misma regla que hace que el
    // auditor no espere en sombra.
  }
}

async function registrarDiscrepancia(
  v: Veredicto,
  modo: ModoAuditor,
  workspaceId: string | null,
  sqlEjecutado: string,
): Promise<void> {
  if (v.estado === 'acuerdo' || !workspaceId) return;
  await escribirEvento(
    workspaceId,
    modo === 'enforce' && v.estado === 'no-vista' ? 'denied' : 'ok',
    `${modo}:${v.estado}${v.estado === 'no-vista' ? ` faltan=[${v.faltan.join(',')}]` : ''}`,
    createHash('sha256').update(sqlEjecutado).digest('hex').slice(0, 64),
  );
}

// ── Los contadores del latido ────────────────────────────────────────────────
//
// Viven en el proceso a propósito. En serverless eso significa «por runtime», y es
// justo lo que se quiere medir: cada runtime que arranca deja constancia de que el
// auditor está encendido **en él**. Sumar entre runtimes es trabajo del gate.
//
// ⭐⭐ Y el latido lleva un **DELTA**, no un acumulado. Con acumulados, el gate suma
// filas y cuenta de más —un runtime que emite `1`, `50`, `100` sumaría 151 por 100
// veredictos reales—, y corregirlo exigiría meter una identidad de runtime en la fila
// para poder tomar el máximo por cada una. Con deltas, **la suma de las filas ES el
// total**, exacta y sin identidad que transportar. La aritmética se elige para que el
// lector no tenga que ser listo.
let _veredictos = 0;
let _sinVeredicto = 0;
let _marcaV = 0;
let _marcaS = 0;
let _emitidos = 0;

/** Sólo para tests. */
export function reiniciarLatido() { _veredictos = 0; _sinVeredicto = 0; _marcaV = 0; _marcaS = 0; _emitidos = 0; }
export function estadoLatido() { return { veredictos: _veredictos, sinVeredicto: _sinVeredicto, emitidos: _emitidos }; }

/**
 * ¿Toca latir? Al **primer** veredicto de este runtime y cada `LATIDO_CADA` después.
 *
 * El primero no es un capricho: sin él, un runtime que sirve 3 queries y muere no
 * dejaría rastro, y el gate no podría distinguir «la sombra está encendida y hay poco
 * tráfico» de «la sombra está apagada». Son cosas distintas y tienen que verse
 * distintas.
 */
function tocaLatir(): boolean {
  const total = _veredictos + _sinVeredicto;
  return total === 1 || total % LATIDO_CADA === 0;
}

/**
 * ⭐⭐ CIERRA el latido emitiendo lo que quede pendiente.
 *
 * ⚠️ Sin esto, **todo proceso que sirva menos de `LATIDO_CADA` veredictos reporta 1**:
 * el latido salta al primero y luego cada 50, así que los 16 restantes de una corrida
 * de 17 se pierden al morir el proceso. Medido con el arnés: 17 formas → `veredictos=1`.
 *
 * ⛔ Y no es sólo cosa del arnés: en serverless **cada runtime es un proceso corto**,
 * así que la condición ③ del criterio (300 queries con veredicto) subcontaría del
 * orden de 50× y no llegaría nunca. Un contador que sólo publica en múltiplos de 50
 * mide bien la carga alta y miente en la baja, que es justo la que tenemos.
 *
 * ⚠️ Lo que este cierre NO resuelve: un runtime serverless que se congela sin avisar
 * tampoco lo llamará. Se declara en vez de fingir que está cubierto.
 */
export async function cerrarLatido(workspaceId: string | null, modo: ModoAuditor = modoDelAuditor()): Promise<void> {
  const dV = _veredictos - _marcaV;
  const dS = _sinVeredicto - _marcaS;
  if (!workspaceId || (dV === 0 && dS === 0)) return;
  _marcaV = _veredictos;
  _marcaS = _sinVeredicto;
  _emitidos++;
  await escribirEvento(workspaceId, 'ok', formatearLatido(modo, dV, dS));
}

/** La línea que sale al log. Un veredicto que no se lee no mide nada. */
export function anotarVeredicto(
  v: Veredicto,
  modo: ModoAuditor,
  workspaceId: string | null,
  sqlEjecutado: string,
): void {
  console.log(lineaDeAuditoria(v, modo));

  // ⭐ `ilegible` y `no-medido` NO son veredictos: son la ausencia de uno. Contarlos
  // aparte es lo que impide que un auditor roto en silencio apruebe por volumen.
  if (v.estado === 'acuerdo' || v.estado === 'no-vista') _veredictos++;
  else _sinVeredicto++;

  void registrarDiscrepancia(v, modo, workspaceId, sqlEjecutado);

  if (workspaceId && tocaLatir()) {
    const dV = _veredictos - _marcaV;
    const dS = _sinVeredicto - _marcaS;
    _marcaV = _veredictos;
    _marcaS = _sinVeredicto;
    _emitidos++;
    void escribirEvento(workspaceId, 'ok', formatearLatido(modo, dV, dS));
  }
}

export function lineaDeAuditoria(v: Veredicto, modo: ModoAuditor): string {
  switch (v.estado) {
    case 'acuerdo': return `[auditor:${modo}] acuerdo · refs=${v.referencias.length}`;
    case 'no-vista': return `[auditor:${modo}] ⛔ NO-VISTA faltan=[${v.faltan.join(', ')}] refs=[${v.referencias.join(', ')}]`;
    case 'ilegible': return `[auditor:${modo}] ilegible · ${v.motivo}`;
    case 'no-medido': return `[auditor:${modo}] no-medido · ${v.motivo}`;
  }
}
