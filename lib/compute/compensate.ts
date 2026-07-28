// lib/compute/compensate.ts
// ============================================================================
// JOP · `compensate` — el cuarto verbo. La corrección VISIBLE A POSTERIORI.
// ============================================================================
//
// `apply()` PUBLICA. No hay aislamiento, no hay rollback, y por tanto no hay nada
// que "deshacer" en el sentido transaccional: quien leyó entre medias, leyó. Eso no
// es una carencia de Carbon, es la consecuencia de que ningún motor del stack sabe
// escribir Iceberg sin publicar. Una API que prometiera lo contrario mentiría.
//
// Lo que sí existe es la SAGA: una operación multi-target que falla a medias deja
// visibilidad parcial, y hay que decidir qué se hace con ella. Ese es el trabajo de
// este verbo — y su primera responsabilidad es decir la verdad sobre qué se puede
// hacer, que depende del EFECTO de la operación y del suelo real del motor:
//
//   · pyiceberg NO expone `rollback_to_snapshot` ni `set_current_snapshot`
//     (verificado en su API doc, 2026-07-28): solo tags y branches.
//   · ml-runner NO tiene lectura por snapshot, así que tampoco se puede leer el
//     estado anterior para reescribirlo hacia delante.
//
// ⇒ **`compensate` no deshace: preserva la posibilidad de deshacer y dice
//    exactamente qué hace falta.** Fija con un tag el snapshot ANTERIOR (que si no
//    se lo lleva la expiración, cerrando la ventana de recuperación en silencio) y
//    devuelve un plan explícito.
//
// La asimetría que gobierna las decisiones de aquí:
//   re-aplicar de más sobre semántica idempotente → inocuo.
//   deshacer de más sobre trabajo ajeno          → irrecuperable.
// Ante la duda, no se toca y se escala.
//
// Ver docs/architecture/junction.md (JOP) · junction-b1b2-control-plane-repair.md.
// ============================================================================

import supabaseAdmin from '@/lib/db/client';
import { defaultIcebergNamespace } from '@/lib/warehouse/query/fqn';

/** El EFECTO de una operación sobre el consumidor aguas abajo — el eje que decide
 *  qué compensación es posible. Espeja el eje `Effect` de JOP (≠ el verbo, que es
 *  auditoría). Ver la tabla Verb × Effect del entregable de paradigma. */
export type OperationEffect = 'SNAPSHOT' | 'APPEND' | 'MUTATE';

export type CompensationStrategy =
  /** La operación es idempotente (reemplaza el contenido entero): la corrección es
   *  RE-APLICARLA, no deshacerla. Cubre la mayoría de escritores de Carbon. */
  | 'reapply'
  /** No es idempotente y el motor no ofrece reversión: hace falta una decisión
   *  humana. Se fija el estado previo para que siga siendo recuperable. */
  | 'escalate'
  /** No hay nada que compensar (la operación no llegó a commitear). */
  | 'none';

export type CompensateOutcome =
  | 'pinned'                 // estado previo fijado y recuperable
  | 'would-pin'              // dry-run
  | 'nothing-to-compensate'  // la operación no aterrizó
  | 'no-prior-state'         // la operación creó la tabla
  | 'superseded'             // hubo escrituras posteriores → no se toca
  | 'not-found'              // la tabla no existe
  | 'pin-failed'
  | 'unreachable';           // no se pudo hablar con el catálogo

export interface CompensationPlan {
  txnId: string;
  datasetId: string;
  effect: OperationEffect;
  strategy: CompensationStrategy;
  outcome: CompensateOutcome;
  /** El snapshot de la operación, y el anterior que queda fijado. */
  operationSnapshotId?: number | null;
  parentSnapshotId?: number | null;
  /** El tag que pin-ea el estado previo (recuperable manualmente). */
  tag?: string;
  /** Qué debe pasar ahora, en una frase accionable. */
  nextStep: string;
  reason: string;
}

/**
 * El EFECTO de un tipo de transacción. `SNAPSHOT`/`CTAS` reemplazan el contenido
 * entero ⇒ re-aplicar es seguro e idempotente. `APPEND` y las mutaciones NO lo son:
 * re-aplicar duplicaría o divergiría.
 */
export function effectOf(type: string): OperationEffect {
  const t = type.toUpperCase();
  if (t === 'SNAPSHOT' || t === 'CTAS') return 'SNAPSHOT';
  if (t === 'APPEND') return 'APPEND';
  return 'MUTATE'; // UPDATE | DELETE | MERGE | lo desconocido (deny-by-default)
}

/**
 * Qué compensación es POSIBLE para un efecto dado — con el motor que tenemos, no
 * con el que nos gustaría.
 */
export function strategyFor(effect: OperationEffect): CompensationStrategy {
  // Un replace es idempotente por construcción: volver a aplicarlo deja el mismo
  // estado. Es la compensación más segura que existe, y no necesita reversión.
  if (effect === 'SNAPSHOT') return 'reapply';
  // Un APPEND re-aplicado DUPLICA; una mutación re-aplicada puede divergir. Y el
  // motor no sabe revertir. No hay salida automática honesta.
  return 'escalate';
}

interface CompensateRequest {
  txnId: string;
  datasetId: string;
  /** Tipo de la transacción en el ledger (SNAPSHOT/APPEND/UPDATE/DELETE). */
  type: string;
  namespace?: string;
  dryRun?: boolean;
}

function runnerConfig(): { url: string; token: string } {
  const url = process.env.ML_RUNNER_URL;
  const token = process.env.ML_RUNNER_TOKEN;
  if (!url) throw new Error('ML_RUNNER_URL not set — no se puede compensar sin catálogo');
  if (!token) throw new Error('ML_RUNNER_TOKEN not set');
  return { url: url.endsWith('/') ? url.slice(0, -1) : url, token };
}

/** El namespace FÍSICO es POR DATASET. No se asume (misma lección que F3.2). */
async function resolveNamespace(datasetId: string): Promise<string> {
  const { data } = await supabaseAdmin
    .from('datasets')
    .select('iceberg_namespace')
    .eq('id', datasetId)
    .maybeSingle();
  return (data?.iceberg_namespace as string | null) || defaultIcebergNamespace();
}

/**
 * Compensa UNA operación: decide la estrategia por su efecto, y pide al catálogo
 * que fije el estado anterior para que siga siendo recuperable.
 *
 * NO reescribe datos y NO retrocede el puntero de la tabla: ni el motor lo permite
 * ni sería honesto hacerlo en silencio. Devuelve un PLAN con el siguiente paso.
 */
export async function compensate(req: CompensateRequest): Promise<CompensationPlan> {
  const effect = effectOf(req.type);
  const strategy = strategyFor(effect);
  const base = { txnId: req.txnId, datasetId: req.datasetId, effect, strategy };

  const { url, token } = runnerConfig();
  const namespace = req.namespace ?? (await resolveNamespace(req.datasetId));

  let body: Record<string, any>;
  try {
    const res = await fetch(`${url}/lakehouse/compensate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({
        dataset_id: req.datasetId,
        operation_id: req.txnId,
        namespace,
        dry_run: req.dryRun ?? false,
      }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`${res.status}: ${text.slice(0, 200)}`);
    }
    body = await res.json();
  } catch (err: any) {
    // No haber podido preguntar NO autoriza a concluir nada — la misma regla que
    // en `ratify`. Se reporta y se deja todo como estaba.
    return {
      ...base,
      outcome: 'unreachable',
      nextStep: 'reintentar cuando el catálogo responda; NO asumir que no hay nada que compensar',
      reason: `no se pudo consultar el catálogo: ${err?.message ?? err}`,
    };
  }

  const outcome = String(body.outcome) as CompensateOutcome;

  const nextStep =
    outcome === 'nothing-to-compensate'
      ? 'nada que hacer: la operación no llegó a commitear'
      : outcome === 'superseded'
        ? 'DECISIÓN HUMANA: hubo escrituras posteriores; compensar destruiría trabajo ajeno'
        : outcome === 'no-prior-state'
        ? strategy === 'reapply'
          ? 'RE-APLICAR. No hay estado previo que fijar — en Carbon un `replace` hace ' +
            'drop_table + create (writer.py:open_or_create_native_table), así que la tabla ' +
            'nace con UN solo snapshot y sin historia. La compensación es re-aplicar, y basta.'
          : 'DECISIÓN HUMANA: no hay estado previo (la tabla nació con esta operación, o un ' +
            '`replace` previo borró su historia) y el efecto no es idempotente.'
        : strategy === 'reapply'
            ? 'RE-APLICAR la operación (es idempotente): deja el estado correcto sin deshacer nada'
            : `DECISIÓN HUMANA: efecto ${effect} no es idempotente y el motor no ofrece rollback. ` +
              `El estado previo queda fijado en el tag para recuperarlo a mano.`;

  return {
    ...base,
    // Si no había nada que compensar, la estrategia honesta es 'none'.
    strategy: outcome === 'nothing-to-compensate' ? 'none' : strategy,
    outcome,
    operationSnapshotId: body.operation_snapshot_id ?? null,
    parentSnapshotId: body.parent_snapshot_id ?? null,
    tag: body.tag,
    nextStep,
    reason: String(body.reason ?? ''),
  };
}
