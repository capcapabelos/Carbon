// ═══════════════════════════════════════════════════════════════════
// lib/governance/write-claim.ts
//
// ⭐⭐⭐ W3·c · LA OPERACIÓN EN VUELO — cómo la cara sabe con qué id firmar.
// Spec: docs/architecture/w3-ledger-idempotencia.md §D9
//
// ── EL PROBLEMA, EN UNA FRASE ───────────────────────────────────────────────
//
// `ratify` busca el snapshot cuyo `carbon.operation-id` sea **el id de la transacción
// del ledger**. La cara firma con un uuid propio. Nunca casan ⇒ las transacciones se
// quedan `open` para siempre, que es el estado medido (20 colgadas, la más vieja del
// 01-08). W2 cerró la atribución y dejó abierta la RECONCILIACIÓN.
//
// ── POR QUÉ NO SE PROPAGA, QUE ERA LO OBVIO ─────────────────────────────────
//
// Se midió, y no funciona: **Spark fija las cabeceras del catálogo al CREAR la
// sesión**, no por petición, y la sesión es caliente y compartida por inquilino
// (recrearla cuesta el 47× de sesión fría). Las otras tres vías —`snapshot-property`
// por catálogo, su variante `.write.`, y `spark.wap.id`— devuelven `SUCCEEDED`
// dejando el summary limpio. Y `CommitMetadata.withCommitProperties`, que sería la
// API correcta, es Java/Scala: Spark Connect no expone la JVM.
//
// ── ⭐⭐ LA SALIDA: EL CLAIM YA EXISTE, Y ES EL PROPIO LEDGER ───────────────
//
// El patrón del sector es **pre-declarar**, no observar:
//
//   · **Delta Lake** (`txnAppId` + `txnVersion`) los comprueba **ANTES de escribir**
//     contra el log de commits;
//   · **Unity Catalog** asigna un `statement_id` en el plano de control **antes de
//     ejecutar**, y con él se responde «qué query produjo qué versión de la tabla».
//
// Nosotros ya lo hacemos: `withDmlControlPlane` **abre la transacción del ledger
// ANTES de ejecutar**, es durable, y su `id` ES el identificador que `ratify` busca.
// ⇒ No hace falta una tabla de claims ni una migración: **la intención ya está
// escrita**. Lo único que faltaba era que la cara la leyera.
//
// ── ⚠️ QUÉ HACE QUE ESTO NO SEA UNA HEURÍSTICA FLOJA ────────────────────────
//
// 1. **La puerta DECLARA que espera firma** — `metadata.attributable = true`. La cara
//    busca exactamente ese campo, así que declarar y buscar son **el mismo dato**, no
//    dos convenciones que se puedan desincronizar. Un escritor que no pase por la
//    puerta (el `warehouse-writer`, el mantenimiento) no declara, y no se le consume
//    nada.
// 2. **La ventana es corta** y se compara contra un hecho medido: la ventana real
//    `created_at → committed_at` de un DML del editor por Spark es de ~6,5 s.
// 3. ⛔ **Ante DOS candidatas no se elige: se declina.** Dos escrituras concurrentes
//    del mismo dataset no se pueden desambiguar desde aquí, y firmar con una de las
//    dos produciría una **atribución FALSA** — que es peor que una anónima, porque una
//    firma equivocada se lee como prueba.
// 4. **La firma sigue viajando DENTRO del mismo commit.** Lo que se infiere es la
//    ASOCIACIÓN, no el momento: la propiedad de S5·1 —dato y procedencia no se pueden
//    desincronizar— se conserva entera.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';

/**
 * Cuánto atrás se busca una operación en vuelo.
 *
 * No es un número redondo por gusto: la ventana real medida de un DML del editor por
 * Spark (`created_at → committed_at`) es de **~6,5 s**, y el adaptador corta a los 45 s
 * (`wait_timeout_s`). Dos minutos deja holgura de sobra para el commit más lento y
 * sigue siendo mucho más corto que cualquier transacción colgada — las 20 medidas
 * tienen entre 22 h y 12 días.
 */
export const VENTANA_EN_VUELO_MS = 2 * 60_000;

export type MotivoClaim = 'unica' | 'ninguna' | 'ambigua' | 'error';

export interface OperacionEnVuelo {
  /** El id con el que firmar, o `null` si no se puede afirmar cuál es. */
  operationId: string | null;
  motivo: MotivoClaim;
  /** Cuántas candidatas había. Se devuelve siempre: `ambigua` sin número no se puede diagnosticar. */
  candidatas: number;
}

/**
 * ¿Hay UNA operación de la puerta esperando este commit?
 *
 * ⚠️ **Nunca lanza.** Un fallo aquí no puede costar una escritura: la cara cae a su
 * uuid propio y el commit sigue firmado (anónimo, pero firmado). Lo que se pierde es
 * la reconciliación de esa transacción, no el dato ni su procedencia.
 */
export async function operacionEnVuelo(datasetId: string): Promise<OperacionEnVuelo> {
  const desde = new Date(Date.now() - VENTANA_EN_VUELO_MS).toISOString();
  try {
    const { data, error } = await supabaseAdmin
      .from('dataset_transactions')
      .select('id, metadata')
      .eq('dataset_id', datasetId)
      .eq('status', 'open')
      .gt('created_at', desde)
      .order('created_at', { ascending: false })
      .limit(10);
    if (error) return { operationId: null, motivo: 'error', candidatas: 0 };

    // El filtro por `attributable` se hace aquí y no en la consulta: es un campo de
    // un `jsonb` y la comparación en SQL depende del tipo con el que se escribió
    // (`true` booleano vs `"true"` cadena). En JS la comprobación es exacta y no
    // depende de cómo lo serializara el escritor.
    const candidatas = (data ?? []).filter(
      (t) => (t.metadata as Record<string, unknown> | null)?.attributable === true,
    );

    if (candidatas.length === 1) {
      return { operationId: candidatas[0]!.id as string, motivo: 'unica', candidatas: 1 };
    }
    if (candidatas.length === 0) return { operationId: null, motivo: 'ninguna', candidatas: 0 };
    return { operationId: null, motivo: 'ambigua', candidatas: candidatas.length };
  } catch {
    return { operationId: null, motivo: 'error', candidatas: 0 };
  }
}
