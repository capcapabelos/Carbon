// lib/workers/lakehouse/reconcile-scheduler.ts
//
// N·2c · el scheduler del reconciliador de `row_count`.
//
// Es lo que convierte la columna de COPIA en PROYECCIÓN: mientras nadie llame al
// reconciliador, `datasets.row_count` sigue dependiendo de que cada uno de los 28
// escritores se acuerde de estamparla. Con esto, la autoridad pasa al catálogo y
// los escritores pueden dejar de reportar de uno en uno.
//
// Línea base medida (N·2b/N·2c, 2026-07-30): **cero deriva en 15/15**. Eso importa
// para leer el cortacircuitos: con esa base, una pasada que quiera corregir muchos
// a la vez es mucho más probable que sea un fallo sistémico —catálogo caído,
// namespace mal resuelto, credenciales rotadas— que N escrituras perdidas.
//
// Dos contenciones, las mismas que `ratify` y por el mismo motivo:
//   1. **Dry-run por defecto** (`LAKEHOUSE_RECONCILE_APPLY=true` para aplicar).
//   2. **Cortacircuitos que se detiene A SÍ MISMO.** Reanudarlo es humano.
//
// Cada hora, no cada 5 minutos: `row_count` no es un dato de latencia — nada se
// rompe porque tarde en converger. Sondear más a menudo sólo multiplica llamadas
// al catálogo.
//
// OPT-IN vía ENABLE_LAKEHOUSE_RECONCILE, como el resto de los jobs del lakehouse.

import * as cron from 'node-cron';
import { workerLogger } from '@/lib/logger';
import { reconcileRowCounts, type ReconcileSweep } from '@/lib/compute/reconcile-stats';

let task: ReturnType<typeof cron.schedule> | null = null;

/** Una pasada. Devuelve el barrido para que el caller decida. */
export async function runReconcileCycle(apply: boolean): Promise<ReconcileSweep> {
  const sweep = await reconcileRowCounts({ dryRun: !apply });

  for (const r of sweep.results) {
    if (r.verdict === 'drifted') {
      workerLogger.warn(
        { datasetId: r.datasetId, pg: r.pgRowCount, catalogo: r.catalogRowCount, aplicado: r.applied },
        '📐 [reconcile] DERIVA — el catálogo y el control-plane no dicen lo mismo',
      );
    } else if (r.verdict === 'unknown') {
      workerLogger.error(
        { datasetId: r.datasetId, reason: r.reason },
        '📐 [reconcile] UNKNOWN — no se pudo preguntar al catálogo; NO se asume nada',
      );
    }
  }

  if (sweep.drifted === 0 && !sweep.tripped) {
    workerLogger.debug({ scanned: sweep.scanned }, '📐 [reconcile] sin deriva');
  } else {
    workerLogger.info(
      { modo: sweep.dryRun ? 'dry-run' : 'aplicando', scanned: sweep.scanned, drifted: sweep.drifted, applied: sweep.applied },
      '📐 [reconcile] ciclo completo',
    );
  }
  return sweep;
}

export function startReconcileScheduler(
  cronExpression: string = '0 * * * *',
  apply: boolean = false,
): void {
  if (task) {
    workerLogger.warn({}, '[reconcile] scheduler already running');
    return;
  }
  task = cron.schedule(
    cronExpression,
    () => {
      runReconcileCycle(apply)
        .then((sweep) => {
          if (!sweep.tripped) return;
          workerLogger.error(
            { scanned: sweep.scanned, drifted: sweep.drifted },
            '🛑 [reconcile] CORTACIRCUITOS — demasiada deriva en una pasada. El scheduler ' +
              'se DETIENE y NO se escribió nada. La línea base medida es CERO deriva, así ' +
              'que esto apunta a un fallo sistémico antes que a escrituras perdidas.',
          );
          stopReconcileScheduler();
        })
        .catch((e) => workerLogger.error({ error: e.message }, '[reconcile] cycle error'));
    },
    { timezone: 'UTC' },
  );
  workerLogger.info(
    { cron: cronExpression, modo: apply ? 'aplicando' : 'dry-run' },
    '📐 [reconcile] scheduler armado',
  );
}

export function stopReconcileScheduler(): void {
  if (task) {
    task.stop();
    task = null;
  }
}
