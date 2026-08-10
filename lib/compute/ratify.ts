// lib/compute/ratify.ts
// ============================================================================
// JOP · `ratify` — el verbo que le pregunta al CATÁLOGO qué pasó de verdad.
// ============================================================================
//
// Es el tercer verbo del protocolo (`open → apply → ratify → compensate`) y el
// único que faltaba. Existe porque el camino feliz nunca fue el problema: el
// problema es el hueco entre que el motor commitea y el ledger lo apunta. Si el
// proceso muere ahí, hasta ahora no había forma de saber qué había pasado.
//
// LA REGLA QUE LO DEFINE — y que hace que todo lo demás encaje:
//
//   `ratify` es el ÚNICO sitio del sistema autorizado a escribir 'aborted',
//   porque es el único que puede DEMOSTRARLO: es el único que le pregunta a la
//   autoridad. `withNativeControlPlane` ya no lo escribe nunca (B1/B2), y no
//   porque se le haya prohibido por gusto, sino porque desde dentro de un `catch`
//   no se puede distinguir "no aterrizó" de "aterrizó y no supe apuntarlo".
//
// Cuatro veredictos, y ninguno se infiere:
//   · committed    → el catálogo tiene el snapshot de ESTA operación.
//   · aborted      → el catálogo dice que no está, y podía haber estado.
//   · unverifiable → el motor no pudo marcar la operación (los merges de pyiceberg
//                    no aceptan `snapshot_properties`). No es un fallo: es que la
//                    pregunta no tiene respuesta por esta vía.
//   · unknown      → no se pudo preguntar. Se deja como estaba. "No sé" ≠ "no".
//
// Idempotente por construcción: preguntar dos veces da lo mismo, y aplicar el
// veredicto dos veces también.
//
// Ver docs/architecture/junction-b1b2-control-plane-repair.md · junction.md (JOP).
// ============================================================================

import supabaseAdmin from '@/lib/db/client';
import { getOperationStatus, isAttributable } from '@/lib/lakehouse/attribution-client';

export type RatifyVerdict = 'committed' | 'aborted' | 'unverifiable' | 'unknown';

export interface RatifyResult {
  txnId: string;
  datasetId: string;
  verdict: RatifyVerdict;
  /** El snapshot DE ESTA operación (no "el último"). Solo en `committed`. */
  snapshotId?: number | null;
  /** Si `ratify` tuvo que reparar la fila de `iceberg_sync_log` que faltaba (B1). */
  repairedSyncLog?: boolean;
  reason: string;
}

/** Una transacción candidata a ratificar, tal como vive en el ledger. */
interface OpenTxn {
  id: string;
  dataset_id: string;
  type: string;
  created_at: string;
  metadata: Record<string, unknown> | null;
}

/**
 * Margen antes de ratificar. Una transacción recién abierta puede estar
 * legítimamente EN VUELO — ratificarla sería declarar muerto a alguien que está
 * trabajando. El censo previo a B1/B2 midió CERO txns `open` en el ledger, así que
 * cualquier `open` que supere este margen es señal, no ruido.
 */
export const RATIFY_MIN_AGE_MS = 5 * 60_000;

/**
 * CORTACIRCUITOS. Cuántas transacciones puede declarar `aborted` UNA pasada antes
 * de parar y pedir un humano.
 *
 * No es prudencia genérica: con la cola a cero medida, N abortos de golpe es
 * mucho más probable que sea **un fallo sistémico** —el catálogo caído, un
 * namespace mal resuelto, credenciales rotadas— que N escrituras realmente
 * perdidas. Y un fallo sistémico convertiría al reconciliador en el mayor
 * destructor de vista de datos del sistema, que es justo lo contrario de para lo
 * que existe.
 *
 * Es el mismo principio que el guard anti-destrucción del mirror: una barrera que
 * solo mira su propio caso no sirve.
 */
export const RATIFY_MAX_ABORTS_PER_CYCLE = 3;

function writeModeOf(txn: OpenTxn): 'replace' | 'upsert' | 'append' {
  const m = (txn.metadata?.write_mode as string) ?? 'replace';
  return m === 'upsert' || m === 'append' ? m : 'replace';
}

/**
 * Ratifica UNA transacción: le pregunta al catálogo y escribe el estado terminal
 * que corresponda. No decide nada por su cuenta.
 *
 * Con `dryRun` pregunta igual —el veredicto es real, no simulado— pero no escribe
 * nada. Sirve para mirar qué haría un job antes de dejarle hacerlo.
 */
export async function ratifyTransaction(
  txn: OpenTxn,
  opts: { dryRun?: boolean } = {},
): Promise<RatifyResult> {
  const base = { txnId: txn.id, datasetId: txn.dataset_id };
  const dryRun = opts.dryRun === true;

  // ¿Se puede VERIFICAR esta escritura contra el catálogo? No se deduce: lo DECLARA
  // el propio escritor en el ledger (`metadata.attributable`). Dos razones para que
  // no lo sea, y ambas darían un `landed:false` ENGAÑOSO si se preguntara:
  //   · un `upsert` no deja marca (pyiceberg no acepta snapshot_properties);
  //   · una txn ANTERIOR a la marca no lleva el campo → `undefined`.
  //
  // El segundo caso es el que importa hoy y se midió EN VIVO: los snapshots ya
  // existentes se escribieron sin marca, así que preguntar por ellos devuelve
  // `landed:false` sobre datos que SÍ están. Sin esta guarda, `ratify` marcaría
  // 'aborted' transacciones buenas — el peor fallo posible del protocolo, y
  // exactamente el que dice evitar.
  const mode = writeModeOf(txn);
  const declared = txn.metadata?.attributable;
  if (declared !== true || !isAttributable(mode)) {
    // ⭐ W3·a · LAS TRES CAUSAS SE DISTINGUEN, y hasta hoy dos se confundían.
    //
    // La condición tiene dos partes (`declared !== true` y `!isAttributable(mode)`) y
    // el mensaje sólo separaba `declared === undefined`. Con `declared === false` —el
    // caso de TODAS las escrituras del editor— emitía el texto de la rama de `upsert`:
    // *«pyiceberg no acepta snapshot_properties en upsert»* sobre transacciones cuyo
    // `write_mode` es `replace`. Un operador que leyera eso iría a mirar pyiceberg, y
    // el problema está en la puerta.
    //
    // §12·4 · el formato de salida es parte del gate: un diagnóstico que apunta al
    // sitio equivocado cuesta más que no tenerlo.
    // ⚠️ El ORDEN importa, y es de lo ESTRUCTURAL a lo TRANSITORIO. Un `upsert` no
    // podrá marcarse nunca —es una limitación de pyiceberg, no un pendiente—, así que
    // manda sobre `attributable:false`, que W3·c va a cerrar. Al revés, un merge
    // acabaría diagnosticado como «falta W3·c» y alguien esperaría que se arreglara solo.
    const engine = (txn.metadata?.engine as string) ?? 'desconocido';
    const razon = !isAttributable(mode)
      ? `write_mode='${mode}': el motor no puede marcar la operación en el snapshot ` +
        `(pyiceberg no acepta snapshot_properties en upsert). Requiere reconciliación manual.`
      : declared === undefined
        ? `la txn no declara \`attributable\`: se escribió antes de que existiera la marca de operación. ` +
          `Su snapshot no lleva identificador, así que el catálogo no puede confirmarla ni negarla.`
        : `el escritor (engine='${engine}') declara que su commit NO lleva el id de ESTA transacción, ` +
          `así que preguntar por él daría 'no está' sobre datos que sí pueden estar. ` +
          `No es un fallo del motor ni de pyiceberg: es que el identificador del ledger todavía no ` +
          `viaja dentro del commit (W3·c).`;
    return { ...base, verdict: 'unverifiable', reason: razon };
  }

  let status: Awaited<ReturnType<typeof getOperationStatus>>;
  try {
    status = await getOperationStatus(txn.dataset_id, txn.id);
  } catch (err: any) {
    // No se pudo preguntar ⇒ NO se concluye nada. Éste es el caso en el que un
    // sistema descuidado escribiría 'aborted' y perdería datos de vista.
    return {
      ...base,
      verdict: 'unknown',
      reason: `no se pudo consultar el catálogo: ${err?.message ?? err}. La txn queda 'open'.`,
    };
  }

  // ── ATERRIZÓ ────────────────────────────────────────────────────────────────
  if (status.landed) {
    const rows = Number(status.totalRecords ?? 0) || 0;
    const now = new Date().toISOString();

    if (dryRun) {
      return {
        ...base,
        verdict: 'committed',
        snapshotId: status.snapshotId,
        reason: `[dry-run] el catálogo tiene el snapshot ${status.snapshotId} de esta operación`,
      };
    }

    const { error: commitErr } = await supabaseAdmin
      .from('dataset_transactions')
      .update({ status: 'committed', row_count: rows, committed_at: now })
      .eq('id', txn.id);
    if (commitErr) {
      return { ...base, verdict: 'unknown', reason: `catálogo dice OK pero el ledger no se pudo cerrar: ${commitErr.message}` };
    }

    // Reparar el hueco de B1: si el paso 4 falló, existe el snapshot y la txn, pero
    // no la fila de sync_log — y sin ella el oráculo NUNCA reporta caught_up.
    let repairedSyncLog = false;
    const { data: existing } = await supabaseAdmin
      .from('iceberg_sync_log')
      .select('id')
      .eq('dataset_id', txn.dataset_id)
      .eq('pg_transaction_id', txn.id)
      .maybeSingle();

    if (!existing) {
      const { error: logErr } = await supabaseAdmin.from('iceberg_sync_log').insert({
        dataset_id: txn.dataset_id,
        pg_transaction_id: txn.id,
        status: 'succeeded',
        iceberg_table: status.identifier,
        iceberg_snapshot_id: status.snapshotId ?? null,
        rows,
        has_identity: true,
        started_at: now,
        finished_at: now,
      });
      repairedSyncLog = !logErr;
    }

    return {
      ...base,
      verdict: 'committed',
      snapshotId: status.snapshotId,
      repairedSyncLog,
      reason: `el catálogo tiene el snapshot ${status.snapshotId} de esta operación${repairedSyncLog ? ' (sync_log reparado)' : ''}`,
    };
  }

  // ── NO ATERRIZÓ ─────────────────────────────────────────────────────────────
  // Ahora sí se puede DEMOSTRAR: se preguntó a la autoridad y dice que no está.
  // Es el único punto del sistema donde 'aborted' es una afirmación honesta.
  if (dryRun) {
    return {
      ...base,
      verdict: 'aborted',
      reason: `[dry-run] ${
        status.tableExists
          ? `la tabla existe (${status.snapshotCount} snapshots) pero ninguno lleva esta operación`
          : 'la tabla ni siquiera existe en el catálogo'
      }`,
    };
  }

  const { error: abortErr } = await supabaseAdmin
    .from('dataset_transactions')
    .update({ status: 'aborted' })
    .eq('id', txn.id);
  if (abortErr) {
    return { ...base, verdict: 'unknown', reason: `el catálogo dice que no aterrizó, pero el ledger no se pudo cerrar: ${abortErr.message}` };
  }

  return {
    ...base,
    verdict: 'aborted',
    reason: status.tableExists
      ? `la tabla existe (${status.snapshotCount} snapshots) pero ninguno lleva esta operación`
      : 'la tabla ni siquiera existe en el catálogo',
  };
}

export interface RatifyOpts {
  /** Solo ratificar txns más viejas que esto (default: RATIFY_MIN_AGE_MS). */
  minAgeMs?: number;
  /** Tope de txns por pasada. */
  limit?: number;
  /** Acotar a un dataset. */
  datasetId?: string;
  /** Preguntar al catálogo pero no escribir nada. El veredicto es real. */
  dryRun?: boolean;
  /** Tope de abortos por pasada (default: RATIFY_MAX_ABORTS_PER_CYCLE). */
  maxAborts?: number;
}

export interface RatifySweep {
  /** Cuántas txns se llegaron a procesar (≤ las que había en la cola). */
  scanned: number;
  /** Cuántas había en la cola. Si `scanned` < `queued`, el cortacircuitos paró. */
  queued: number;
  results: RatifyResult[];
  byVerdict: Record<RatifyVerdict, number>;
  /**
   * El cortacircuitos saltó. NO significa "hubo abortos": significa que hubo
   * DEMASIADOS de golpe, y eso apunta a un fallo sistémico antes que a N
   * escrituras perdidas. Lo que queda sin procesar sigue `open` — que es "no lo
   * sé", el estado seguro.
   */
  breakerTripped: boolean;
  dryRun: boolean;
}

/**
 * LA COLA DE TRABAJO de `ratify`: las transacciones `open` que llevan demasiado
 * tiempo abiertas. Tras B1/B2 eso significa literalmente "operaciones cuyo
 * desenlace no se sabe" — y el censo previo midió cero (re-medido 2026-07-29:
 * sigue en cero en las tres tablas de ledger), así que la cola nace limpia y cada
 * entrada es accionable.
 */
export async function ratifyOpenTransactions(opts: RatifyOpts = {}): Promise<RatifySweep> {
  const cutoff = new Date(Date.now() - (opts.minAgeMs ?? RATIFY_MIN_AGE_MS)).toISOString();
  const maxAborts = opts.maxAborts ?? RATIFY_MAX_ABORTS_PER_CYCLE;
  const dryRun = opts.dryRun === true;

  let q = supabaseAdmin
    .from('dataset_transactions')
    .select('id, dataset_id, type, created_at, metadata')
    .eq('status', 'open')
    .lt('created_at', cutoff)
    .order('created_at', { ascending: true })
    .limit(opts.limit ?? 100);
  if (opts.datasetId) q = q.eq('dataset_id', opts.datasetId);

  const { data, error } = await q;
  if (error) throw new Error(`[ratify] no se pudo leer la cola: ${error.message}`);

  const cola = (data ?? []) as unknown as OpenTxn[];
  const results: RatifyResult[] = [];
  const byVerdict: Record<RatifyVerdict, number> = {
    committed: 0, aborted: 0, unverifiable: 0, unknown: 0,
  };
  let aborts = 0;
  let breakerTripped = false;

  for (const txn of cola) {
    // El corte se comprueba ANTES de procesar: así el número de abortos de una
    // pasada nunca supera el tope, en vez de descubrirlo después de escribirlos.
    if (aborts >= maxAborts) {
      breakerTripped = true;
      break;
    }
    // Secuencial a propósito: cada ratificación pega al catálogo, y esto es una
    // tarea de reconciliación, no un camino caliente.
    const r = await ratifyTransaction(txn, { dryRun });
    results.push(r);
    byVerdict[r.verdict]++;
    if (r.verdict === 'aborted') aborts++;
  }

  return { scanned: results.length, queued: cola.length, results, byVerdict, breakerTripped, dryRun };
}
