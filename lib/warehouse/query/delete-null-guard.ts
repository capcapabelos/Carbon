// lib/warehouse/query/delete-null-guard.ts
// ============================================================================
// ⭐⭐⭐ P·6 · EL GUARDIÁN DEL `DELETE` — la razón de todo este approach.
// ============================================================================
//
// Approach: `docs/architecture/parser-plan-motor-approach.md` §6·septies.
//
// ── EL DEFECTO, MEDIDO ───────────────────────────────────────────────────────
//
// C3 encontró que **`DELETE … WHERE col <> valor` borra también las filas donde `col`
// es NULL**. No da error, commitea, y **destruye filas que el usuario no pidió
// borrar**. El estándar SQL es inequívoco: un `DELETE` elimina sólo las filas cuyo
// predicado es **TRUE**; `FALSE` y `UNKNOWN` se conservan.
//
// `c3-diag-nulos2.ts` lo caracterizó hasta la causa única — **no es «los NULL», ni
// «cuando el DELETE reescribe»: es la NEGACIÓN DE UNA IGUALDAD**:
//
//   ⛔ `s <> 'a'` · `s != 'a'` · `NOT (s = 'a')`   borran la fila NULL
//   ✅ `s > 'a'` · `s NOT IN (…)` · `s <=> 'a'`    se comportan bien
//   ✅ `s <> 'a' AND s IS NOT NULL`                el rodeo, y preserva la semántica
//
// ── ⭐ POR QUÉ ESTO SÓLO ES POSIBLE CON EL PLAN ─────────────────────────────
//
// Las tres formas peligrosas se escriben distinto y **el motor las normaliza a UNA**
// (`p6-0-formas-del-predicado.ts`):
//
//   s <> 'a'        →  NOT ('s = a)
//   s != 'a'        →  NOT ('s = a)
//   NOT (s = 'a')   →  NOT ('s = a)
//
// Detectarlo sobre el SQL del usuario habría exigido reconocer tres sintaxis, con sus
// espacios, comentarios y literales — o sea, la séptima repetición del fallo de la
// semana. Sobre el plan **es una sola forma**, y la escribe una máquina.
//
// ── LA ASIMETRÍA QUE MANDA EL DISEÑO ────────────────────────────────────────
//
//   · **falso NEGATIVO** (no detectar) ⇒ el usuario **pierde filas en silencio**.
//   · **falso POSITIVO** (marcar de más) ⇒ un error con el arreglo exacto escrito.
//
// ⇒ **Ante la duda, detecta.** Es la misma regla que `dialect-divergence.ts` ya se
// impuso, y aquí el desequilibrio es todavía mayor porque lo que está en juego es
// dato borrado.

import type { HechosDelPlan } from './plan-facts';

/** `off` no mira · `warn` avisa y deja pasar · `reject` NO deja borrar. */
export type ModoGuardian = 'off' | 'warn' | 'reject';

/**
 * ⭐ El valor por defecto es **`reject`**, y es una decisión, no un descuido.
 *
 * El defecto **destruye datos hoy, en silencio, cada vez que alguien escribe un
 * `DELETE … <> …` sobre una columna con NULLs**. Un modo por defecto permisivo
 * significaría saberlo y dejar que siga pasando.
 *
 * El coste del rechazo está acotado y es reversible: un mensaje con el arreglo exacto
 * (`AND col IS NOT NULL`), que además **es lo que el estándar dice que la sentencia ya
 * significaba**. El coste de no rechazar no es reversible.
 */
export function modoDelGuardian(): ModoGuardian {
  const v = (process.env.DELETE_NULL_GUARD ?? 'reject').toLowerCase();
  return v === 'off' || v === 'warn' ? v : 'reject';
}

/**
 * ⚠️⚠️ **NO ACTIVAR EN PRODUCCIÓN TODAVÍA — P·5 ES PRERREQUISITO.**
 *
 * El gate `p6-gate-guardian-delete.ts` demostró que el guardián funciona (rechaza la
 * forma peligrosa; el control con el guardián apagado pierde la fila NULL). Pero
 * también destapó que **el rodeo que este guardián recomienda es imposible por la
 * puerta**, y no por culpa del guardián:
 *
 *   destino CUALIFICADO + CTE homónima + rodeo ........ ✅
 *   destino PELADO, sin prólogo, + rodeo .............. ✅
 *   ⛔ destino PELADO + CTE homónima + rodeo .......... FALLA   ← lo que manda la puerta
 *   destino PELADO + CTE homónima, SIN rodeo .......... ✅ y BORRA el NULL en silencio
 *
 * ⇒ **La reescritura de la puerta hace imposible la forma segura y posible la
 * peligrosa.** Activar el guardián ahora dejaría al usuario sin salida: le diríamos que
 * añada `AND col IS NOT NULL` y el sistema lo rechazaría.
 *
 * El arreglo es **P·5** —retirar el prólogo de CTEs con el `USE` por sesión que B9 dejó
 * probado—, y por eso el defecto por defecto es `reject` **en el código** pero la
 * variable no se pone en el entorno hasta entonces. Medido en `p6-b-diag-rodeo.ts`.
 */
export const BLOQUEADO_POR = 'P·5 · retirar el prólogo de CTEs de la reescritura' as const;

export interface Riesgo {
  /** Las columnas con una igualdad negada sin proteger. */
  columnas: string[];
  /** El predicado tal como lo normalizó el motor — para poder explicarlo. */
  predicado: string;
}

/**
 * ¿Este `DELETE` puede borrar filas con NULL sin que el usuario lo haya pedido?
 *
 * Devuelve `null` si no hay riesgo. Sólo mira `DELETE`: `UPDATE` con el mismo
 * predicado se comporta BIEN (medido), así que extenderlo sería marcar de más sin
 * ninguna razón.
 */
export function riesgoDeBorradoConNulos(hechos: HechosDelPlan): Riesgo | null {
  if (hechos.verbo !== 'DELETE') return null;
  const pred = hechos.argumentos;
  if (!pred) return null;

  const columnas: string[] = [];

  // La forma normalizada: `NOT ('col = …)`. El apóstrofo es la marca de atributo sin
  // resolver del plan parsed.
  for (const m of pred.matchAll(/NOT\s+\('([A-Za-z_][\w.]*)\s*=/g)) {
    const col = m[1]!;
    const antes = pred.slice(Math.max(0, m.index! - 5), m.index!);

    // ✅ MEDIDO: `NOT (s <> 'a')` sale como `NOT NOT ('s = a)`, y **conserva la fila
    // NULL**. La doble negación es segura y marcarla sería ruido puro.
    if (/NOT\s+$/.test(antes)) continue;

    // ✅ MEDIDO: `s <> 'a' AND s IS NOT NULL` sale como
    // `(NOT ('s = a) AND isnotnull('s))` y conserva la fila. Si el usuario YA se
    // protegió, no hay nada que decirle.
    const yaProtegida = new RegExp(`isnotnull\\('${col.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)`).test(pred);
    if (yaProtegida) continue;

    if (!columnas.includes(col)) columnas.push(col);
  }

  return columnas.length > 0 ? { columnas, predicado: pred } : null;
}

/**
 * El mensaje para el usuario. Dice **qué pasa, por qué y cómo arreglarlo** — porque un
 * rechazo sin el arreglo al lado convierte una protección en un obstáculo.
 */
export function explicarRiesgo(r: Riesgo): string {
  const cols = r.columnas;
  const arreglo = cols.map((c) => `${c} IS NOT NULL`).join(' AND ');
  return (
    `Este DELETE borraría también las filas donde ${cols.length > 1 ? 'alguna de estas columnas es' : `"${cols[0]}" es`} NULL` +
    `${cols.length > 1 ? ` (${cols.join(', ')})` : ''}, y el SQL estándar dice que NO debe hacerlo: ` +
    `un DELETE sólo elimina las filas cuyo predicado es TRUE. ` +
    `Es una divergencia medida del motor con la desigualdad (\`<>\`, \`!=\`, \`NOT (… = …)\`). ` +
    `⇒ Añade \`AND ${arreglo}\` al WHERE — eso es exactamente lo que tu sentencia ya significaba.`
  );
}
