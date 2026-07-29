// lib/workers/lakehouse/ratify-scheduler.ts
//
// JOP · el scheduler de `ratify` — el verbo deja de ser una herramienta que nadie
// invoca y pasa a gobernar de verdad.
//
// `ratify` existe desde hace tiempo y funciona; lo que faltaba es que ALGUIEN lo
// llamara. Su cola de trabajo son las transacciones `open` que llevan demasiado
// abiertas, y tras B1/B2 eso significa literalmente "operaciones cuyo desenlace no
// se sabe". Medido (2026-07-29): cero en las tres tablas de ledger, así que la
// cola nace limpia y cada entrada futura es señal.
//
// ⚠️ POR QUÉ ESTE JOB ES DISTINTO DE LOS DEMÁS: es el ÚNICO del sistema
// autorizado a escribir `aborted`, y `aborted` saca filas de la ventana delta.
// Un reconciliador que se equivoque en masa es peor que no tener reconciliador.
// De ahí las dos contenciones:
//
//   1. **Empieza en dry-run.** Pregunta al catálogo de verdad y reporta el
//      veredicto real, pero no escribe. Hay que pedirle explícitamente que
//      aplique (LAKEHOUSE_RATIFY_APPLY=true).
//   2. **Cortacircuitos.** Si una pasada quiere abortar más de
//      RATIFY_MAX_ABORTS_PER_CYCLE, para y **se detiene a sí mismo**. Con la cola
//      a cero, N abortos de golpe es mucho más probable que sea un fallo
//      sistémico —catálogo caído, namespace mal resuelto, credenciales rotadas—
//      que N escrituras realmente perdidas. Reanudarlo es una decisión humana.
//
// OPT-IN vía ENABLE_LAKEHOUSE_RATIFY, como el resto de los jobs del lakehouse.

import * as cron from 'node-cron';
import { workerLogger } from '@/lib/logger';
import { ratifyOpenTransactions, type RatifySweep } from '@/lib/compute/ratify';

let task: ReturnType<typeof cron.schedule> | null = null;

/** Una pasada. Devuelve el barrido para que el caller decida qué hacer. */
export async function runRatifyCycle(apply: boolean): Promise<RatifySweep> {
  const sweep = await ratifyOpenTransactions({ dryRun: !apply });

  if (sweep.queued === 0) {
    // El caso normal y sano: nada que reconciliar. Se registra en debug para no
    // llenar el log de silencio.
    workerLogger.debug({}, '⚖️ [ratify] cola vacía');
    return sweep;
  }

  for (const r of sweep.results) {
    if (r.verdict === 'aborted') {
      workerLogger.error(
        { txnId: r.txnId, datasetId: r.datasetId, dryRun: sweep.dryRun, reason: r.reason },
        '⚖️ [ratify] ABORTED — el catálogo demuestra que esta operación no aterrizó',
      );
    } else if (r.verdict === 'unknown') {
      // No se pudo preguntar. La txn queda `open` a propósito: "no sé" ≠ "no".
      workerLogger.warn(
        { txnId: r.txnId, datasetId: r.datasetId, reason: r.reason },
        '⚖️ [ratify] UNKNOWN — no se pudo consultar el catálogo; la txn sigue abierta',
      );
    } else if (r.verdict === 'committed' && r.repairedSyncLog) {
      workerLogger.info(
        { txnId: r.txnId, datasetId: r.datasetId, snapshotId: r.snapshotId },
        '⚖️ [ratify] COMMITTED + sync_log reparado (el hueco de B1)',
      );
    }
  }

  workerLogger.info(
    {
      modo: sweep.dryRun ? 'dry-run' : 'aplicando',
      queued: sweep.queued,
      scanned: sweep.scanned,
      ...sweep.byVerdict,
    },
    '⚖️ [ratify] ciclo completo',
  );

  return sweep;
}

export function startRatifyScheduler(
  cronExpression: string = '*/5 * * * *',
  apply: boolean = false,
): void {
  if (task) {
    workerLogger.warn({}, '[ratify] scheduler already running');
    return;
  }
  task = cron.schedule(
    cronExpression,
    () => {
      runRatifyCycle(apply)
        .then((sweep) => {
          if (!sweep.breakerTripped) return;
          // Se detiene A SÍ MISMO. Seguir puntuando abortos a este ritmo, si la
          // causa es sistémica, multiplicaría el daño cada pasada.
          workerLogger.error(
            { queued: sweep.queued, scanned: sweep.scanned, aborted: sweep.byVerdict.aborted },
            '🛑 [ratify] CORTACIRCUITOS — demasiados abortos en una pasada. El scheduler ' +
              'se DETIENE. Esto apunta a un fallo sistémico (catálogo, namespace, ' +
              'credenciales) antes que a escrituras perdidas. Lo no procesado sigue `open`.',
          );
          stopRatifyScheduler();
        })
        .catch((e) => workerLogger.error({ error: e.message }, '[ratify] cycle error'));
    },
    { timezone: 'UTC' },
  );
  workerLogger.info(
    { cron: cronExpression, modo: apply ? 'aplicando' : 'dry-run' },
    '⚖️ [ratify] scheduler armado',
  );
}

export function stopRatifyScheduler(): void {
  if (task) {
    task.stop();
    task = null;
  }
}
