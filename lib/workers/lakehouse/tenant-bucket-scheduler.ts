// lib/workers/lakehouse/tenant-bucket-scheduler.ts
//
// El barrido que garantiza que **toda** organización acabe con su espacio.
// Approach: docs/architecture/storage-tenancy-approach.md
//
// ── ⭐ ESTO ES EL ALTA, Y ADEMÁS REPARA ───────────────────────────
//
// 🔁 **Corrección del 2026-08-05.** Este barrido estaba escrito como «sólo
// reparación», y era una lectura equivocada del criterio *«un objeto con tres
// creadores no tiene ninguno»*: el criterio valía, pero se eligió mal cuál
// sobrevivía. En la doctrina de onboarding de AWS, **el flujo asíncrono
// disparado por el registro de inquilinos ES el mecanismo principal** — la
// pantalla pide, el control plane ejecuta, *«porque la lógica de provisión corre
// con permisos potentes y no debe ser alcanzable desde código de cara al
// inquilino»*. Lo que sobraba era el enganche en el nacimiento de datasets.
//
// ── LO QUE HACE ────────────────────────────────────────────────────
// Recorre `tenant_provisioning_gaps` —los inquilinos a los que les falta el
// espacio, los permisos, o que quedaron en `failed`— y los completa. Es a la vez
// el alta y su reparación, y eso NO son dos cosas: un alta idempotente que se
// repite hasta que sale es exactamente lo mismo que una reparación.
//
// Lo que sí sobraba, y se retiró, era colgar la provisión del NACIMIENTO DE UN
// DATASET: eso dejaba tres creadores del mismo objeto y ninguno responsable.
//
// ── TRES DECISIONES ────────────────────────────────────────────────
//
// ① **Idempotente de punta a punta.** El warehouse se reutiliza si existe y los
//    roles se reconcilian por nombre, así que solapar pasadas no cuesta nada y
//    un fallo se corrige solo en la siguiente.
//
// ② **Cada seis horas, no cada minuto.** Un inquilino a medias no está roto: sus
//    tablas viven donde han vivido siempre. Esto no persigue latencia, persigue
//    que no se quede ninguno atrás — y la REST API de Cloudflare tiene un
//    presupuesto de 1.200 peticiones cada 5 minutos que comparte con el vending,
//    que sí está en el camino caliente.
//
// ③ **Un fallo NO detiene el barrido.** Se anota en la fila del inquilino y se
//    sigue: que uno falle no puede dejar sin alta a los demás.
//
// OPT-IN vía `ENABLE_TENANT_BUCKET_RECONCILE`. Con
// `TENANT_BUCKET_RECONCILE_DRY_RUN=true` sólo enumera lo que haría.

import * as cron from 'node-cron';
import { workerLogger } from '@/lib/logger';
import { provisionTenant, tenantsPendingProvision } from '@/lib/storage/tenant-provisioning';

let task: ReturnType<typeof cron.schedule> | null = null;

export interface ReconcileResult {
  pendientes: number;
  completados: number;
  fallos: number;
  /** `true` si sólo se contó lo que se haría. */
  dryRun: boolean;
}

/**
 * Una pasada del alta. Recorre los inquilinos INCOMPLETOS —los que no tienen
 * espacio, o no tienen permisos, o quedaron en `failed`— y los completa.
 *
 * No lanza salvo que la BD no conteste: `provisionTenant` devuelve el fallo en
 * vez de propagarlo, precisamente para que un inquilino roto no deje sin alta a
 * los demás.
 */
export async function runTenantBucketReconcile(dryRun = false): Promise<ReconcileResult> {
  const pendientes = await tenantsPendingProvision();
  const res: ReconcileResult = { pendientes: pendientes.length, completados: 0, fallos: 0, dryRun };

  for (const t of pendientes) {
    if (dryRun) {
      workerLogger.info(
        { workspaceId: t.workspace_id, faltaEspacio: t.falta_espacio, faltanGrants: t.faltan_grants },
        'alta pendiente (dry-run)',
      );
      continue;
    }
    const r = await provisionTenant(t.workspace_id, 'tenant-provisioning-scheduler');
    if (r.state === 'active') {
      res.completados++;
      workerLogger.info(
        { workspaceId: t.workspace_id, warehouseId: r.warehouseId, grants: r.grants?.grants },
        'alta de inquilino COMPLETA',
      );
    } else {
      res.fallos++;
      workerLogger.warn({ workspaceId: t.workspace_id, error: r.error }, 'el alta del inquilino falló');
    }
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
