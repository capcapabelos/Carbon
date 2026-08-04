// lib/workers/lakehouse/tenant-bucket-scheduler.ts
//
// El barrido que garantiza que **toda** organización acabe con su espacio.
// Approach: docs/architecture/storage-tenancy-approach.md
//
// ── ⭐ ESTO REPARA; NO CREA ────────────────────────────────────────
// El alta del espacio de una organización es **un acto**, y su sitio es el alta
// —la pantalla de la organización—, no un efecto secundario repartido por el
// código. Durante unas horas esto también colgaba del nacimiento de un dataset,
// y eso dejaba **tres creadores del mismo objeto**: un objeto con tres dueños no
// tiene ninguno.
//
// Lo que hace este barrido es otra cosa, y por eso sobrevive a la limpieza:
// **cerrar el hueco entre lo que debería existir y lo que existe**. Una
// organización que se dio de alta cuando Cloudflare estaba caído, una creada
// antes de que esto existiera, un alta a medias. Es reparación, y la reparación
// tiene que ser ciega a por dónde apareció el hueco.
//
// Approach: docs/architecture/storage-tenancy-approach.md §4.
//
// ── TRES DECISIONES ────────────────────────────────────────────────
//
// ① **Idempotente por construcción.** `ensureTenantBucket` no lanza y trata «ya
//    existe» como éxito, así que solapar pasadas no cuesta nada y un fallo se
//    corrige solo en la siguiente.
//
// ② **Cada seis horas, no cada minuto.** Una organización sin espacio no está
//    rota: sus tablas viven donde han vivido siempre. Esto no persigue latencia,
//    persigue que no se quede ninguna atrás — y la REST API de Cloudflare tiene
//    un presupuesto de 1.200 peticiones cada 5 minutos que comparte con el
//    vending, que sí está en el camino caliente.
//
// ③ **Un fallo NO detiene el barrido.** Se anota y se sigue con la siguiente
//    organización: que Cloudflare rechace una no es motivo para dejar sin
//    espacio a las demás.
//
// OPT-IN vía `ENABLE_TENANT_BUCKET_RECONCILE`, como el resto de los jobs del
// lakehouse. Con `TENANT_BUCKET_RECONCILE_DRY_RUN=true` sólo cuenta lo que haría.

import * as cron from 'node-cron';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';
import { ensureTenantBucket } from '@/lib/storage/ensure-tenant-bucket';
import { tenantBucketName } from '@/lib/storage/tenant-bucket';

let task: ReturnType<typeof cron.schedule> | null = null;

export interface ReconcileResult {
  organizaciones: number;
  creados: number;
  yaEstaban: number;
  fallos: number;
  /** `true` si sólo se contó lo que se haría. */
  dryRun: boolean;
}

/** Una pasada. Devuelve el recuento; no lanza salvo que la BD no conteste. */
export async function runTenantBucketReconcile(dryRun = false): Promise<ReconcileResult> {
  const { data, error } = await supabaseAdmin
    .from('workspaces')
    .select('id, name')
    .is('deleted_at', null);
  if (error) throw new Error(`tenant-bucket reconcile: workspaces: ${error.message}`);

  const res: ReconcileResult = {
    organizaciones: (data ?? []).length,
    creados: 0,
    yaEstaban: 0,
    fallos: 0,
    dryRun,
  };

  for (const ws of data ?? []) {
    const id = ws.id as string;
    if (dryRun) {
      // En seco no se llama a Cloudflare: sólo se comprueba que el nombre se
      // puede acuñar, que es lo único que puede fallar sin red de por medio.
      try { tenantBucketName(id); } catch { res.fallos++; }
      continue;
    }
    const r = await ensureTenantBucket(id);
    if (r.outcome === 'created') {
      res.creados++;
      workerLogger.info({ workspaceId: id, bucket: r.bucket }, 'espacio de organización reservado (barrido)');
    } else if (r.outcome === 'existed' || r.outcome === 'memoized') {
      res.yaEstaban++;
    } else if (r.outcome === 'failed') {
      res.fallos++;
      workerLogger.warn({ workspaceId: id, error: r.error }, 'no se pudo reservar el espacio (barrido)');
    }
    // `unconfigured` no cuenta como fallo: este despliegue no provisiona.
  }

  return res;
}

export function startTenantBucketScheduler(expr = '35 */6 * * *'): void {
  if (task) return;
  const dryRun = process.env.TENANT_BUCKET_RECONCILE_DRY_RUN === 'true';
  task = cron.schedule(expr, () => {
    void runTenantBucketReconcile(dryRun)
      .then((r) => workerLogger.info(r, 'barrido de espacios de organización'))
      .catch((e) => workerLogger.error({ error: (e as Error).message }, 'barrido de espacios falló'));
  });
}

export function stopTenantBucketScheduler(): void {
  task?.stop();
  task = null;
}
