// ═══════════════════════════════════════════════════════════════════
// lib/storage/ensure-tenant-bucket.ts
//
// ⭐ **QUE CADA ORGANIZACIÓN TENGA SU ESPACIO, SIN QUE NADIE LO PIDA.**
// Approach: docs/architecture/storage-tenancy-approach.md
//
// ── LA REGLA QUE MANDA SOBRE TODAS ─────────────────────────────────
//   **ASEGURAR EL ESPACIO NUNCA PUEDE ROMPER UNA ESCRITURA.**
// Esto se llama desde el nacimiento de un dataset. Si Cloudflare tarda, falla o
// no está configurado, lo que NO puede pasar es que el usuario pierda su tabla
// por eso. Por tanto: no lanza nunca hacia fuera, y su peor caso es dejar el
// espacio sin reservar — que es exactamente el estado de todas las
// organizaciones hoy, así que no empeora nada.
//
// Es la misma disciplina que `access-event.ts` («emitir nunca puede romper la
// lectura»), y por el mismo motivo: una pieza accesoria que tumba el camino
// caliente se apaga en la primera incidencia, y entonces no hay pieza.
//
// ── POR QUÉ NO EN EL WEBHOOK DE CLERK ──────────────────────────────
// Porque tiene reintentos: un timeout de red allí se convierte en «organización
// creada dos veces» o en «organización sin espacio y nadie se entera». Aquí, en
// cambio, reintentar es gratis — la provisión es idempotente.
//
// ── ⚠️ QUIÉN LLAMA A ESTO, Y QUIÉN YA NO ──────────────────────────
// Durante unas horas esto colgaba también del nacimiento de un dataset
// (`createDatasetArtifact`). **Se retiró**, y el motivo es la regla de diseño
// que ordena todo el approach:
//
//   *un objeto con tres creadores no tiene ninguno.*
//
// Había tres —el botón de la UI, el chokepoint y el barrido— provisionando un
// recurso que **hoy no recibe datos**. Y ese fue el síntoma que delató el orden
// equivocado: se construyó la provisión ANTES que lo que la consume, y hubo que
// inventar mecanismos para mantener sincronizado algo con nada.
//
// Ahora los llamantes son dos y tienen papeles distintos:
//   · el ALTA del espacio (la UI) — crea;
//   · el BARRIDO (`tenant-bucket-scheduler`) — **repara** lo que falte.
//
// Ver docs/architecture/storage-tenancy-approach.md §4.
// ═══════════════════════════════════════════════════════════════════

import { provisionTenantBucket, tenantBucketName } from './tenant-bucket';

export type EnsureOutcome =
  | 'created'       // se reservó ahora
  | 'existed'       // ya estaba
  | 'memoized'      // ya se aseguró en este proceso
  | 'unconfigured'  // sin credenciales de Cloudflare o sin LAKEHOUSE_ENV
  | 'failed';       // Cloudflare dijo que no. Se anota y se sigue

export interface EnsureResult {
  outcome: EnsureOutcome;
  bucket: string | null;
  error?: string;
}

/**
 * Lo ya asegurado en ESTE proceso.
 *
 * Sin esto, cada dataset que nace dispara una llamada a Cloudflare para saber
 * algo que no cambia — y la REST API de Cloudflare está limitada a **1.200
 * peticiones cada 5 minutos por cuenta**, un presupuesto que comparten el
 * vending y todo lo demás. Un `Set` en memoria basta: si el proceso se recicla,
 * el peor caso es una llamada idempotente de más.
 */
const asegurados = new Set<string>();

export function __resetEnsureCache(): void {
  asegurados.clear();
}

/**
 * Asegura el espacio de una organización. **No lanza nunca.**
 *
 * Devuelve el resultado para que el llamante pueda registrarlo si quiere, pero
 * ignorarlo es una respuesta válida y por eso no es una promesa que haya que
 * esperar en el camino crítico: `void ensureTenantBucket(ws)` es un uso correcto.
 */
export async function ensureTenantBucket(
  workspaceId: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<EnsureResult> {
  // Sin configuración no es un fallo: es que este despliegue no provisiona.
  // Distinguirlo importa — un log de error por cada tabla creada en local sería
  // ruido que acaba tapando un error de verdad.
  if (!env.LAKEHOUSE_ENV || !env.CLOUDFLARE_ACCOUNT_ID || !env.CLOUDFLARE_API_TOKEN) {
    return { outcome: 'unconfigured', bucket: null };
  }

  let bucket: string;
  try {
    bucket = tenantBucketName(workspaceId, env);
  } catch (e) {
    return { outcome: 'unconfigured', bucket: null, error: (e as Error).message };
  }

  if (asegurados.has(bucket)) return { outcome: 'memoized', bucket };

  try {
    const r = await provisionTenantBucket(workspaceId, { env });
    asegurados.add(bucket);
    return { outcome: r.created ? 'created' : 'existed', bucket };
  } catch (e) {
    // ⚠️ NO se memoiza un fallo: el siguiente dataset lo reintenta, y como la
    // provisión es idempotente, reintentar es seguro. Memoizar el fallo dejaría
    // la organización sin espacio hasta el próximo despliegue.
    return { outcome: 'failed', bucket, error: (e as Error).message };
  }
}
