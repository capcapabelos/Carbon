// lib/compute/planning-session.ts
// ============================================================================
// ⭐⭐⭐ P·3 · LA SESIÓN DE PLANIFICACIÓN — lo mínimo para PREGUNTAR, nada para HACER.
// ============================================================================
//
// ── El problema que resuelve ─────────────────────────────────────────────────
//
// `runQueryInner` va en este orden:
//
//     destino de escritura  →  entries del catálogo  →  plan  →  **session**
//
// y para preguntarle el destino al motor (`hechosDelPlan`) hace falta una sesión.
// Circular: la sesión se construye a partir de cosas que dependen del destino.
//
// ── Por qué se puede romper con una sesión MÍNIMA ────────────────────────────
//
// Porque lo que se lee es el **Parsed Logical Plan**, y eso ya está medido dos veces:
//
//   · P·1 · el corpus del lector funciona con tablas que NO EXISTEN — el plan parsed
//     es anterior a resolver nombres, así que no necesita catálogo montado.
//   · P·0 · una sesión CRUDA sólo ve `spark_catalog`. Y da igual: no resolvemos nada.
//
// ⇒ Para planificar basta con **quién pregunta**. Ni catálogos del inquilino, ni
// namespace de resolución, ni credencial de almacenamiento.
//
// ── ⚠️⚠️ DÓNDE VIVE LA SEGURIDAD, QUE NO ES DONDE PARECE ────────────────────
//
// La tentación es «que el TIPO impida ejecutar con ella». **No funciona**: TypeScript
// es estructural y `GovernanceContext` tiene todo opcional menos `principal`, así que
// cualquier objeto con un `principal` le encaja. Una marca no lo evita — las
// propiedades de más sólo dan error en literales frescos.
//
// ⇒ La garantía real es que **no lleva nada con lo que se pueda escribir**:
//
//     sin `credential`  → el motor no tiene credencial acotada que presentar
//     sin `writeTarget` → la cara no tiene destino autorizado que aceptar
//
// Aunque se colara en un camino de ejecución, la escritura moriría en la cara por
// falta de las dos cosas que la autorizan. La marca y el guardián de abajo son para
// que el error se vea y se nombre, no para sostener la propiedad.

import type { Principal } from './contract';

/** Marca nominal. No protege por tipo (ver la cabecera): sirve para RECONOCERLA. */
const ES_PLANIFICACION = Symbol.for('carbon.sesion-de-planificacion');

export interface SesionDePlanificacion {
  readonly [ES_PLANIFICACION]: true;
  /** Lo único que el adaptador del motor lee para abrir sesión: quién pregunta. */
  readonly principal: { readonly workspaceId: string | null; readonly userId: string | null };
}

/**
 * Construye la sesión mínima para PREGUNTARLE un plan al motor.
 *
 * ⚠️ Deliberadamente NO acepta credencial ni destino: si algún día alguien los
 * necesita aquí, es señal de que está intentando ejecutar con ella y hay que pararse
 * a mirar por qué, no ampliar la firma.
 */
export function sesionDePlanificacion(
  principal: Pick<Principal, 'workspaceId' | 'userId'>,
): SesionDePlanificacion {
  return {
    [ES_PLANIFICACION]: true,
    principal: {
      workspaceId: principal.workspaceId ?? null,
      userId: principal.userId ?? null,
    },
  };
}

/** ¿Es una sesión de planificación? Para que un camino de ejecución pueda NEGARSE
 *  en voz alta en vez de fallar más tarde y en otro sitio. */
export function esSesionDePlanificacion(s: unknown): s is SesionDePlanificacion {
  return typeof s === 'object' && s !== null && (s as Record<symbol, unknown>)[ES_PLANIFICACION] === true;
}
