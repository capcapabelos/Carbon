// lib/workers/lakehouse/usage-rollup-scheduler.ts
//
// C2·2 · El barrido que mantiene viva la proyección `usage_daily`.
//
// El HECHO (`access_events`) lo escribe la puerta en caliente; la PROYECCIÓN la
// calcula esto en frío. Es la separación entera de C2: nadie consulta el hecho
// desde una pantalla, y nadie agrega en el camino de lectura.
//
// ── Tres decisiones, y las tres son sobre el mismo miedo ───────────
//
// ① **Ventana de DOS días, no de uno.** Un barrido que sólo mirase «hoy» perdería
//    los eventos que llegan tarde (un vaciado que se solapa con la medianoche, un
//    reintento) y los bordes de huso: el hecho se sella en UTC y el día se agrupa
//    en UTC, pero el proceso que emite puede estar en otro. Recomputar ayer cuesta
//    lo mismo y cierra el agujero.
//
// ② **Idempotente por construcción.** `rebuild_usage_daily` hace UPSERT, así que
//    solapar ventanas no duplica nada. Eso es lo que permite ① sin pensar.
//
// ③ **Cada hora, no cada cinco minutos.** El uso no es un dato de latencia: nada
//    se rompe porque una pantalla tarde una hora en ver el último acceso. Sondear
//    más a menudo sólo multiplica pasadas sobre la tabla que más crece.
//
// OPT-IN vía `ENABLE_USAGE_ROLLUP`, como el resto de los jobs del lakehouse. Y no
// tiene modo dry-run a propósito: **no muta nada del dato ni del catálogo** —
// recomputa una proyección derivada, que en el peor caso queda igual.

import * as cron from 'node-cron';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';

let task: ReturnType<typeof cron.schedule> | null = null;

export interface RollupResult {
  daysProcessed: number;
  rowsUpserted: number;
}

/** Una pasada del barrido. La ventana por defecto es «ayer y hoy» — ver ①. */
export async function runUsageRollup(days = 1): Promise<RollupResult> {
  const to = new Date();
  const from = new Date(to.getTime() - days * 86_400_000);
  const iso = (d: Date) => d.toISOString().slice(0, 10);

  // ⚠️ supabase-js NO LANZA: devuelve `{error}`. Sin esta comprobación, una
  // proyección que no se recalculó parecería una proyección al día — y una
  // pantalla mostrando datos viejos con cara de frescos es peor que un error.
  const { data, error } = await supabaseAdmin.rpc('rebuild_usage_daily', {
    p_from: iso(from),
    p_to: iso(to),
  });
  if (error) throw new Error(`rebuild_usage_daily: ${error.message}`);

  const row = (Array.isArray(data) ? data[0] : data) as
    | { days_processed: number; rows_upserted: number }
    | undefined;
  return {
    daysProcessed: row?.days_processed ?? 0,
    rowsUpserted: row?.rows_upserted ?? 0,
  };
}

export function startUsageRollupScheduler(cronExpression = '20 * * * *'): void {
  if (task) {
    workerLogger.warn({}, '[usage-rollup] scheduler already running');
    return;
  }
  task = cron.schedule(
    cronExpression,
    () => {
      runUsageRollup()
        .then((r) =>
          workerLogger.info(
            { dias: r.daysProcessed, filas: r.rowsUpserted },
            '📊 [usage-rollup] proyección recomputada',
          ),
        )
        // Un fallo NO detiene el scheduler: a diferencia del reconciliador, aquí
        // no hay nada que corregir en el mundo — la próxima pasada recomputa la
        // misma ventana y converge sola.
        .catch((e) => workerLogger.error({ error: e.message }, '[usage-rollup] cycle error'));
    },
    { timezone: 'UTC' },
  );
  workerLogger.info({ cron: cronExpression }, '📊 [usage-rollup] scheduler armado');
}

export function stopUsageRollupScheduler(): void {
  if (task) {
    task.stop();
    task = null;
  }
}
