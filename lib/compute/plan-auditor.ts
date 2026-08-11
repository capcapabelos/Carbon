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

/**
 * ⭐ EL CRITERIO DE SALIDA — cuándo el auditor deja de auditar y pasa a decidir.
 *
 * Escrito aquí, en el código, y no sólo en un documento: es lo que impide que la etapa
 * de sombra se vuelva permanente por comodidad.
 *
 *   ① CERO discrepancias de clase `no-vista` en **500 queries reales** consecutivas.
 *      (`no-vista` = el motor iba a leer algo que la puerta no miró. Es la única clase
 *       que representa un agujero; las demás son ruido de forma.)
 *   ② Al menos **dos semanas** de tráfico, para que entren formas que un día suelto no
 *      trae (vistas, `information_schema`, multi-namespace, escrituras).
 *   ③ Las discrepancias que queden, **todas explicadas por escrito** — como las 7 de
 *      P·3. Una sin explicar bloquea el paso: no se promueve lo que no se entiende.
 *
 * Cumplidos los tres ⇒ `enforce`, y después **P·4·bis retira el segundo parser**. Que
 * es el destino declarado, no una posibilidad.
 */
export const CRITERIO_DE_SALIDA = {
  queriesSinDiscrepancia: 500,
  diasDeTrafico: 14,
  discrepanciasSinExplicar: 0,
} as const;

/** `off` no mide · `shadow` mide y NO decide · `enforce` rechaza (el destino). */
export type ModoAuditor = 'off' | 'shadow' | 'enforce';

export function modoDelAuditor(): ModoAuditor {
  const v = (process.env.PLAN_AUDITOR ?? 'off').toLowerCase();
  return v === 'shadow' || v === 'enforce' ? v : 'off';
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
  }

  const vistos = new Set(e.vioLaPuerta.map(norm));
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
 * ⚠️ Con una concesión declarada: `outcome` tiene un CHECK que sólo admite
 * `ok | denied` (probado). En **shadow** no se deniega nada, así que se escribe `ok`
 * —que es la verdad de lo que le pasó a la petición— y el hallazgo va en
 * `denied_reason` con el prefijo del modo. Un tercer valor (`divergence`) sería más
 * limpio y exige migración; se anota en vez de forzarlo.
 */
async function registrarDiscrepancia(
  v: Veredicto,
  modo: ModoAuditor,
  workspaceId: string | null,
  sqlEjecutado: string,
): Promise<void> {
  if (v.estado === 'acuerdo' || !workspaceId) return;
  try {
    const { default: supabaseAdmin } = await import('../db/client');
    await supabaseAdmin.from('access_events').insert({
      workspace_id: workspaceId,
      actor_kind: 'service',
      actor_id: 'plan-auditor',
      securable_kind: 'workspace',
      securable_id: workspaceId,
      operation: 'resolve',
      surface: 'plan-auditor',
      engine: 'spark',
      outcome: modo === 'enforce' && v.estado === 'no-vista' ? 'denied' : 'ok',
      denied_reason: `${modo}:${v.estado}${v.estado === 'no-vista' ? ` faltan=[${v.faltan.join(',')}]` : ''}`.slice(0, 300),
      query_hash: createHash('sha256').update(sqlEjecutado).digest('hex').slice(0, 64),
    });
  } catch {
    // ⚠️ Registrar NUNCA puede tumbar una query. Un instrumento que se convierte en
    // modo de fallo deja de ser un instrumento — la misma regla que hace que el
    // auditor no espere en sombra.
  }
}

/** La línea que sale al log. Un veredicto que no se lee no mide nada. */
export function anotarVeredicto(
  v: Veredicto,
  modo: ModoAuditor,
  workspaceId: string | null,
  sqlEjecutado: string,
): void {
  console.log(lineaDeAuditoria(v, modo));
  void registrarDiscrepancia(v, modo, workspaceId, sqlEjecutado);
}

export function lineaDeAuditoria(v: Veredicto, modo: ModoAuditor): string {
  switch (v.estado) {
    case 'acuerdo': return `[auditor:${modo}] acuerdo · refs=${v.referencias.length}`;
    case 'no-vista': return `[auditor:${modo}] ⛔ NO-VISTA faltan=[${v.faltan.join(', ')}] refs=[${v.referencias.join(', ')}]`;
    case 'ilegible': return `[auditor:${modo}] ilegible · ${v.motivo}`;
    case 'no-medido': return `[auditor:${modo}] no-medido · ${v.motivo}`;
  }
}
