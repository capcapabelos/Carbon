// lib/workers/lakehouse/retention-scheduler.ts
//
// R·3 — el job de mantenimiento del lakehouse, que hasta ahora NO EXISTÍA.
//
// El `replace` que conserva el linaje suma +2 snapshots por operación (medido).
// Sin nadie que aplique la retención, eso crece sin techo. Corre a diario porque
// la política se mide en días: un barrido cada minuto solo añadiría ruido y
// commits al catálogo.
//
// OPT-IN vía ENABLE_LAKEHOUSE_RETENTION — apagado por defecto, como el poller de
// Iceberg y el canary. Y arranca en **dry-run** salvo que se pida lo contrario:
// un job que borra historia debe demostrar qué haría antes de que se le deje
// hacerlo (LAKEHOUSE_RETENTION_APPLY=true).

import * as cron from 'node-cron';
import { workerLogger } from '@/lib/logger';
import { expireSnapshots } from '@/lib/lakehouse/retention-client';

let task: ReturnType<typeof cron.schedule> | null = null;

export async function runRetentionCycle(apply: boolean): Promise<void> {
  const sweep = await expireSnapshots({ dryRun: !apply });

  if (sweep.errors.length > 0) {
    workerLogger.error(
      { errors: sweep.errors.length, sample: sweep.errors.slice(0, 5) },
      '🗄️ [retention] tablas que no se pudieron barrer',
    );
  }

  // Las tablas que aún no declaran la política son las nacidas antes de que
  // existiera: se les aplica el default, y conviene saber cuántas quedan.
  const sinDeclarar = sweep.tables.filter((t) => t.policy.source === 'default').length;
  if (sinDeclarar > 0) {
    workerLogger.warn(
      { sinDeclarar },
      '🗄️ [retention] tablas sin política declarada — se les aplicó el default del entorno',
    );
  }

  workerLogger.info(
    {
      modo: apply ? 'aplicando' : 'dry-run',
      namespace: sweep.namespace,
      tablesScanned: sweep.tablesScanned,
      expiredTotal: sweep.expiredTotal,
      tablesAfectadas: sweep.tables.length,
    },
    '🗄️ [retention] ciclo completo',
  );
}

export function startRetentionScheduler(
  cronExpression: string = '0 4 * * *',
  apply: boolean = false,
): void {
  if (task) {
    workerLogger.warn({}, '[retention] scheduler already running');
    return;
  }
  task = cron.schedule(
    cronExpression,
    () => {
      runRetentionCycle(apply).catch((e) =>
        workerLogger.error({ error: e.message }, '[retention] cycle error'),
      );
    },
    { timezone: 'UTC' },
  );
  workerLogger.info(
    { cron: cronExpression, modo: apply ? 'aplicando' : 'dry-run' },
    '🗄️ [retention] scheduler armado',
  );
}

export function stopRetentionScheduler(): void {
  if (task) {
    task.stop();
    task = null;
  }
}
