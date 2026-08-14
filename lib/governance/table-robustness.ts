// ═══════════════════════════════════════════════════════════════════
// lib/governance/table-robustness.ts
//
// ⭐⭐⭐ S·5·② · LA ROBUSTEZ DE ESCRITURA, DECLARADA EN LA TABLA.
//
// ── DE DÓNDE SALE ───────────────────────────────────────────────────
// `escrituras-sustrato-debilidades.md` §4·2 decía que **no hay reintento** ante conflicto
// de commit, y §4·3 que **no se elige nivel de aislamiento**: se hereda el del motor sin
// saberlo. Lo primero resultó ser medio falso y lo segundo entero cierto:
//
//   · El reintento **existe**: quien commitea es Spark, y el cliente Iceberg reintenta
//     ante `CommitFailedException`. La cara reenvía el 409 íntegro, así que llega vivo.
//     Medido (S·5·①): 12 escritores concurrentes, **34 conflictos reales**, 12/12 acaban
//     y ni una fila perdida.
//   · Pero **nada de eso estaba declarado**: los cuatro parámetros del reintento y los
//     tres del aislamiento venían del defecto del motor. Medido: las tablas no tenían
//     ninguna de las siete.
//
// ── POR QUÉ EN LA TABLA, Y NO EN LA CONFIGURACIÓN DEL MOTOR ─────────
// ⭐ Es la misma tesis que ordenó S·3: **lo que vive en el catálogo lo hereda cualquier
// motor; lo que vive en la configuración de un motor hay que volver a pagarlo en el
// siguiente.** Son propiedades de tabla del estándar Iceberg, así que declararlas aquí
// vale para Spark hoy y para el motor del cliente mañana, sin que nadie configure nada.
//
// ── ⚠️ LO QUE NO SE PUEDE AFIRMAR ───────────────────────────────────
// **No está medido que subir los reintentos arregle nada.** Con 8 escritores el sustrato
// va al límite y el resultado es intermitente —8/8, 7/8, 8/8—, y una de esas caídas fue
// CON las propiedades ya puestas. Lo que sí es cierto es que antes la insistencia era un
// defecto heredado y ahora es una decisión escrita. La mejora, si la hay, está sin probar.
//
// ⚠️ Y el aislamiento va al valor que YA rige (`serializable`): declarar lo que ya pasa no
// cambia el comportamiento, lo hace visible. **Relajarlo a `snapshot` es otra decisión** —
// reduce conflictos y debilita la garantía— y se toma aparte, con su medición.
// ═══════════════════════════════════════════════════════════════════

/**
 * Las siete, con el porqué de cada número al lado.
 *
 * ⚠️ Este mapa es la **fuente única**: lo usan el nacimiento de la tabla (la cara) y el
 * barrido de las existentes (`s5c-propiedades-de-robustez.ts`). Duplicarlo sería tener dos
 * verdades sobre lo mismo, y acabaría ganando la equivocada.
 */
export const ROBUSTEZ_DE_TABLA: Readonly<Record<string, string>> = Object.freeze({
  // Iceberg trae 4. Medido: con 8 escritores concurrentes se agotan y **el error llega al
  // usuario**. 20 deja margen para el orden de magnitud que traen los agentes sin ser
  // infinito — un reintento eterno esconde una contención que hay que ver.
  'commit.retry.num-retries': '20',
  'commit.retry.min-wait-ms': '100',
  'commit.retry.max-wait-ms': '10000',
  // ⚠️ El total manda sobre el número de intentos: sin él, 20 reintentos con backoff
  // podrían tardar más que la paciencia de quien escribe.
  'commit.retry.total-timeout-ms': '120000',
  // §4·3 · el defecto que ya regía, ahora DECLARADO. No cambia el comportamiento.
  'write.merge.isolation-level': 'serializable',
  'write.update.isolation-level': 'serializable',
  'write.delete.isolation-level': 'serializable',
});

/**
 * ⭐ Las propiedades de una tabla nueva, con la robustez rellenada.
 *
 * ⚠️ **Rellena, no pisa.** Si quien crea la tabla declaró una de las siete, gana la suya:
 * la cara pone un defecto sensato, no una imposición. Pisar la elección de quien escribe
 * el DDL sería cambiarle la semántica a su espalda — y quien pone
 * `write.merge.isolation-level` a mano sabe lo que hace.
 */
export function conRobustez(
  propiedades: Record<string, unknown> | undefined | null,
): Record<string, unknown> {
  const salida: Record<string, unknown> = { ...(propiedades ?? {}) };
  for (const [k, v] of Object.entries(ROBUSTEZ_DE_TABLA)) {
    if (salida[k] === undefined) salida[k] = v;
  }
  return salida;
}

/** Las que le faltan a una tabla ya existente. Vacío = no hay nada que declarar. */
export function robustezPendiente(
  propiedades: Record<string, string> | undefined | null,
): Record<string, string> {
  const faltan: Record<string, string> = {};
  for (const [k, v] of Object.entries(ROBUSTEZ_DE_TABLA)) {
    if (propiedades?.[k] !== v) faltan[k] = v;
  }
  return faltan;
}
