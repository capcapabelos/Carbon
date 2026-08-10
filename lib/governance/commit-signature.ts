// ═══════════════════════════════════════════════════════════════════
// lib/governance/commit-signature.ts
//
// ⭐⭐ W2 · LA FIRMA DEL COMMIT — `carbon.operation-id` en el summary del snapshot.
// Approach: docs/architecture/w-write-path-approach.md §D6
//
// ── POR QUÉ FIRMA LA CARA Y NO EL MOTOR ──────────────────────────────────────
//
// S5·1 demostró que un commit PUEDE llevar su procedencia dentro: las opciones
// `snapshot-property.*` de Iceberg viajan en el mismo commit que los datos, así que
// **el dato y su marca no se pueden desincronizar**. Lo hizo con `DataFrameWriterV2`:
//
//     df.writeTo(fqn).option("snapshot-property.carbon.operation-id", op).append()
//
// Pero el SQL Editor manda **SQL**, y el puente hace `spark.sql(...)`. No hay
// `.option()`. Se midieron tres vías el 2026-08-10 y **ninguna firma**:
// `SET spark.sql.catalog.<cat>.snapshot-property.…`, su variante con `.write.`, y
// `SET spark.wap.id` — las tres devuelven `SUCCEEDED` y **el summary sale limpio**.
// (La API que sí serviría, `CommitMetadata.withCommitProperties`, es Java/Scala y el
// puente es Python sobre Spark Connect, que no expone la JVM.)
//
// ⇒ Pero **el commit PASA POR LA CARA**: `updateTable` es una operación gobernada.
// Así que la firma se pone aquí. Y sale mejor que en el motor:
//
//   1. ⭐ vale para **cualquier motor** —DuckDB, Karma, PyIceberg— sin tocarlos;
//   2. ⭐ la cara es **el único sitio que sabe quién pregunta** (ya lo usa para
//      `access_events` y para acuñar la credencial);
//   3. **sigue siendo el MISMO commit**: no se añade uno segundo, se modifica el que
//      ya viaja. La propiedad de S5·1 se conserva entera.
//
// ── ⚠️ LO QUE ESTE MÓDULO NO HACE ───────────────────────────────────────────
//
// **No parsea ni serializa.** Recibe el objeto ya parseado y lo devuelve mutado, para
// que el llamante use `parseLossless` / `JSON.stringify` — que es la única
// combinación que conserva los `snapshot-id` de 64 bits. Si este módulo hiciera el
// round-trip con `JSON.parse`, reintroduciría el bug que costó un bloqueante de
// escritura entero: `…768 → …700` en silencio, y `CatalogCommitConflicts` sin que
// exista concurrencia alguna. Ver `lossless-json.ts`.
// ═══════════════════════════════════════════════════════════════════

/** La clave con la que se firma. Es la MISMA que S5·1 dejó en el snapshot y la que
 *  `ratify.ts` busca para dar por atribuible una transacción — cambiarla aquí
 *  rompería la verificación sin que nada falle. */
export const CLAVE_FIRMA = 'carbon.operation-id';

/** Y la del principal: «qué operación» no responde «quién», y la auditoría necesita
 *  las dos. Va en el mismo commit por la misma razón que la primera. */
export const CLAVE_PRINCIPAL = 'carbon.principal';

interface Update { action?: string; snapshot?: { summary?: Record<string, unknown> } }

export interface Firma {
  /** Cuántos snapshots se firmaron. 0 = este commit no añadía ninguno (p.ej. sólo
   *  cambia propiedades), y NO es un error: hay `updateTable` sin snapshot. */
  firmados: number;
}

/**
 * Añade la firma al `summary` de cada `add-snapshot` del cuerpo de un `updateTable`.
 *
 * **Muta el objeto recibido** — a propósito: el llamante lo obtuvo con
 * `parseLossless`, y clonarlo con `structuredClone` o un round-trip de JSON
 * destruiría los enteros grandes que ese parseo se molestó en conservar.
 *
 * ⚠️ **No sobrescribe una firma existente.** Si el motor ya la puso —`warehouse-writer`
 * y el camino de S5·1 la ponen— la suya manda: es más específica que la que la cara
 * puede deducir, y pisarla convertiría una atribución exacta en una genérica.
 */
export function firmarCommit(cuerpo: unknown, operationId: string, principalId?: string): Firma {
  if (!cuerpo || typeof cuerpo !== 'object') return { firmados: 0 };
  const updates = (cuerpo as { updates?: unknown }).updates;
  if (!Array.isArray(updates)) return { firmados: 0 };

  let firmados = 0;
  for (const u of updates as Update[]) {
    if (!u || u.action !== 'add-snapshot' || !u.snapshot) continue;
    // El `summary` es obligatorio en la spec, pero un cliente puede omitirlo; se crea
    // en vez de saltar el snapshot — un commit sin firmar es justo lo que esto evita.
    const summary = (u.snapshot.summary ??= {});
    if (typeof summary[CLAVE_FIRMA] === 'string' && summary[CLAVE_FIRMA]) continue; // ya firmado
    summary[CLAVE_FIRMA] = operationId;
    if (principalId) summary[CLAVE_PRINCIPAL] = principalId;
    firmados++;
  }
  return { firmados };
}

/**
 * ¿Este cuerpo de `updateTable` añade algún snapshot?
 *
 * Sirve para distinguir «no se firmó porque no había nada que firmar» de «no se firmó
 * y debería»: sin esta diferencia, un fallo de firma pasaría por un commit de
 * metadata, que es el tipo de silencio que este repo no acepta.
 */
export function añadeSnapshot(cuerpo: unknown): boolean {
  const updates = (cuerpo as { updates?: unknown } | null)?.updates;
  return Array.isArray(updates) && (updates as Update[]).some((u) => u?.action === 'add-snapshot');
}
