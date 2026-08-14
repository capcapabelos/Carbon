// ═══════════════════════════════════════════════════════════════════
// lib/governance/scan-policy.ts
//
// ⭐⭐⭐ S·3 · LA POLÍTICA, INYECTADA EN EL PLAN — el punto donde deja de depender
// del motor.
//
// `policy-applier.ts` decide **qué restringe a quién** (filtros y máscaras). Esto traduce
// esa decisión al vocabulario del `PlanTableScanRequest`: un `filter` que el catálogo
// evalúa y devuelve al motor como `residual-filter`.
//
// ── LO QUE SE MIDIÓ ANTES DE CONSTRUIRLO (`s3a-premisa-filtro.ts`) ──
//   ✅ `cliente_id < 0`  → el catálogo **podó** el fichero: 1 tarea → 0
//   ✅ `cliente_id = 1`  → volvió como **`residual-filter`**, que el motor aplica al leer
//   ⛔ `select: [una columna]` → devolvió **las 7**: el `select` NO recorta el esquema
//
// ⇒ **El filtro de fila se puede aplicar aquí. La máscara de columna NO.**
//
// ── LA REGLA QUE GOBIERNA ESTE MÓDULO ───────────────────────────────
// Una política que no se puede aplicar **no se ignora: DENIEGA**. Servir el plan sin
// filtrar dejaría al usuario ver lo que la política prohíbe, y sin un solo error: el
// control existiría en la base de datos y no en el camino. Es la misma disciplina que
// `policy-applier` (fallar cerrado) llevada al punto de aplicación.
//
// Por eso hay exactamente dos motivos de denegación, y los dos son «no sé aplicarla»:
//   ①  un `row_filter` **sin `expression`** — sólo trae SQL, que aquí no sirve;
//   ②  cualquier `column_mask` — medido: el plan no puede enmascarar ni ocultar.
// ═══════════════════════════════════════════════════════════════════

import {
  aplicarPoliticaDeCelda,
  type ObjetoResuelto,
  type PrincipalContexto,
  type Procedencia,
} from './policy-applier';
import { effectivePoliciesOfType, type EffectivePolicy } from './policy';

export interface PlanGobernado {
  /** La expresión Iceberg a poner en `filter`, o `null` si no hay nada que filtrar. */
  filter: Record<string, unknown> | null;
  /** Si es `true`, **no se sirve el plan**: hay política que no se sabe aplicar aquí. */
  denegar: boolean;
  /** Por qué se deniega — va al usuario, así que dice qué falta, no «no». */
  motivo?: string;
  /** Qué políticas intervinieron. Para el evento de acceso. */
  procedencia: Procedencia[];
}

// ── ⭐⭐⭐ S·4 · LA CONMUTACIÓN DEL VENDING ─────────────────────────
//
// F·1 lo dejó escrito citando a Unity Catalog: *«tables with row filters or column masks
// are NOT supported when using credential vending»*. La razón es evidente en cuanto se ve:
// una credencial de almacenamiento acotada a la tabla deja **leer los Parquet enteros**, y
// entonces da igual lo que filtre el plan.
//
// ⚠️ **Pero cortarlo sin más rompe la lectura**, y eso también se midió: Spark pide
// `loadTable` **con credencial ANTES** de pedir el plan. Sin credencial no puede leer ni
// siquiera los ficheros que la poda SÍ autorizó.
//
// ⇒ La regla precisa no es «no vender», es **no vender a quien no pasa por el plan**:
//
//   Con política de celda, sólo se vende credencial cuando
//     ① quien pide es un MOTOR que planifica por la puerta, y
//     ② el scan planning está ACTIVO para ese inquilino.
//   En cualquier otro caso —un cliente con su propio Spark, o el canary apagado—, no.
//
// ⚠️ ② no es burocracia: **con el canary apagado nuestro propio motor planifica en cliente**
// y no aplica ninguna política. Confiar en él entonces sería confiar en algo que hoy no
// hace. La confianza se deriva de una condición medible, no de un nombre en una lista.

/** ¿Esta tabla tiene política de CELDA (la que el vending podría esquivar)? */
export function tienePoliticaDeCelda(politicas: readonly EffectivePolicy[]): boolean {
  return effectivePoliciesOfType(politicas, 'row_filter').length > 0
    || effectivePoliciesOfType(politicas, 'column_mask').length > 0;
}

export interface DecisionVending {
  /** `false` = no se acuña credencial para esta tabla y este principal. */
  permitir: boolean;
  /** Por qué no, cuando no. Va al motor, así que dice qué hacer. */
  motivo?: string;
}

/**
 * ⭐ ¿Se puede vender credencial de esta tabla a este principal?
 *
 * Pura. `esMotorDePuerta` lo decide el llamante (la cara sabe quién pregunta) y
 * `planActivo` sale de `scanPlanningEnabled` — las dos condiciones de arriba.
 */
export function decidirVending(
  politicas: readonly EffectivePolicy[],
  opts: { esMotorDePuerta: boolean; planActivo: boolean },
): DecisionVending {
  if (!tienePoliticaDeCelda(politicas)) return { permitir: true };

  if (!opts.esMotorDePuerta) {
    return {
      permitir: false,
      motivo:
        'esta tabla tiene política de celda: no se entrega credencial de almacenamiento a un ' +
        'cliente que leería los ficheros directamente. Su lectura debe pasar por el motor gobernado.',
    };
  }
  if (!opts.planActivo) {
    return {
      permitir: false,
      motivo:
        'esta tabla tiene política de celda y la planificación por el catálogo no está activa ' +
        'para este inquilino, así que el motor leería sin aplicarla.',
    };
  }
  return { permitir: true };
}

/** `a AND b AND c` en el vocabulario de expresiones de la spec. */
function conjuncion(exprs: Record<string, unknown>[]): Record<string, unknown> | null {
  if (exprs.length === 0) return null;
  return exprs.reduce((izq, der) => ({ type: 'and', left: izq, right: der }));
}

/**
 * ⭐ Traduce las políticas efectivas de una tabla al `filter` de su plan.
 *
 * Función **pura**, como todo lo de este camino: recibe las políticas ya resueltas y el
 * principal ya con sus roles, y devuelve qué mandarle al catálogo.
 */
export function gobernarPlan(
  principal: PrincipalContexto,
  datasetId: string,
  referencia: string,
  politicas: readonly EffectivePolicy[],
): PlanGobernado {
  // ── ② la máscara de columna NO se puede aplicar en el plan ──────────────────
  //
  // Medido: el catálogo devuelve el esquema completo aunque se recorte el `select`. Así
  // que una tabla con máscara **no se sirve por esta vía**; su lectura tiene que ir por el
  // motor. Es exactamente la conmutación que UC hace al revés con el vending.
  const mascaras = effectivePoliciesOfType(politicas, 'column_mask');
  if (mascaras.length > 0) {
    return {
      filter: null,
      denegar: true,
      motivo:
        'esta tabla tiene una máscara de columna, y el plan del catálogo no puede aplicarla ' +
        '(se midió que el `select` no recorta el esquema). Su lectura debe pasar por el motor.',
      procedencia: [],
    };
  }

  const filtros = effectivePoliciesOfType(politicas, 'row_filter');
  if (filtros.length === 0) {
    return { filter: null, denegar: false, procedencia: [] };
  }

  // ── el aplicador decide QUIÉN sufre qué (exenciones por rol, fallar cerrado) ─
  //
  // No se reimplementa aquí: se le pregunta. Si mañana cambia la semántica de las
  // exenciones, cambia en un sitio.
  const objeto: ObjetoResuelto = { datasetId, referencia, politicas };
  const aplicacion = aplicarPoliticaDeCelda(principal, [objeto]);
  const restriccion = aplicacion.restricciones[0]!;

  // Si el aplicador tuvo que cerrar (predicado inseguro), aquí eso es denegar: no hay
  // expresión Iceberg equivalente a «1 = 0» que merezca la pena inventar, y servir el
  // plan sin filtro sería justo lo contrario de lo que pedía la política.
  if (aplicacion.huboFalloCerrado) {
    return {
      filter: null,
      denegar: true,
      motivo: 'una política de fila de esta tabla no se pudo evaluar; el plan no se sirve.',
      procedencia: restriccion.procedencia,
    };
  }

  // Sólo las que el aplicador NO descartó (las descartadas son exenciones por rol).
  const vigentes = restriccion.procedencia.filter((p) => p.tipo === 'row_filter' && !p.descartada);
  const vigentesIds = new Set(vigentes.map((p) => p.policyId));

  const exprs: Record<string, unknown>[] = [];
  for (const ef of filtros) {
    if (!vigentesIds.has(ef.policy.id)) continue; // exento por rol
    const c = (ef.policy.content ?? {}) as { expression?: unknown };
    // ① sin `expression` no se sabe aplicar aquí ⇒ DENIEGA.
    if (!c.expression || typeof c.expression !== 'object') {
      return {
        filter: null,
        denegar: true,
        motivo:
          `la política «${ef.policy.name}» no declara \`expression\` (la forma Iceberg del ` +
          'predicado), así que no se puede aplicar en el plan. El plan no se sirve sin ella.',
        procedencia: restriccion.procedencia,
      };
    }
    exprs.push(c.expression as Record<string, unknown>);
  }

  return { filter: conjuncion(exprs), denegar: false, procedencia: restriccion.procedencia };
}
