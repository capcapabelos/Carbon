// ═══════════════════════════════════════════════════════════════════
// lib/storage/tenant-bucket.ts
//
// ⭐ **UN BUCKET POR ORGANIZACIÓN.** El aislamiento del almacenamiento, que es
// lo único que la gobernanza de arriba no puede darse a sí misma.
// Approach: docs/architecture/storage-tenancy-approach.md
//
// ── POR QUÉ EL BUCKET, Y NO UN PREFIJO ─────────────────────────────
// Porque en R2 **un token de cuenta se acota por BUCKET, no por prefijo**
// (developers.cloudflare.com/r2/api/tokens). El acotado por prefijo sólo existe
// en las credenciales TEMPORALES — que es exactamente lo que hace
// `lib/governance/storage-vending.ts`, y por eso Trino ya no lleva llave.
//
// Pero las llaves que quedan —`warehouse-writer`, `duck-server`, Lakekeeper— son
// estáticas y de bucket entero. Mientras todos los inquilinos vivan en el mismo
// bucket, esas tres llaves abren el dato de todos. **El bucket por organización
// convierte ese aislamiento de lógico en físico**, y es la única forma de
// conseguirlo con credenciales duraderas.
//
// ── ⚠️ POR QUÉ NO SE ACUÑA UN TOKEN POR ORGANIZACIÓN ───────────────
// Porque no hace falta y porque escala mal: la REST API de Cloudflare está
// limitada a **1.200 peticiones cada 5 minutos POR CUENTA**
// (developers.cloudflare.com/r2/platform/limits). Un token padre + credenciales
// temporales acotadas es el patrón que la propia documentación describe, y no
// gasta ese presupuesto en cada lectura. Buckets, en cambio, caben:
// **1.000.000 por cuenta**.
//
// ── LA DESVIACIÓN DEL APPROACH, Y SU MOTIVO ────────────────────────
// El approach escribió `carbon-w-<workspace>`. Aquí se acuña
// **`carbon-<env>-w-<workspace>`**, y es deliberado: dev y prod comparten la
// MISMA cuenta de Cloudflare, así que sin el token de entorno un mismo workspace
// resolvería al mismo bucket desde los dos despliegues — y el de test escribiría
// dentro del de producción sin que nada fallara. Es exactamente el problema que
// N·1 resolvió en los namespaces (`{env}.w_{workspace}`), y la respuesta es la
// misma: el nombre lleva lo inmutable, incluido el entorno.
// ═══════════════════════════════════════════════════════════════════

// ⭐ D·5 · El ÚNICO sitio que compone la coordenada del inquilino. Ver
// docs/architecture/tenencia-derivada-approach.md y `check:tenencia-derivada`.
import { coordenadasDeInquilino } from './tenant-coordinates';

export class TenantBucketError extends Error {
  readonly code = 'TENANT_BUCKET';
  constructor(message: string) {
    super(message);
    this.name = 'TenantBucketError';
  }
}

/** Las regiones que R2 acepta como `locationHint`. */
export type LocationHint = 'apac' | 'eeur' | 'enam' | 'weur' | 'wnam' | 'oc';

/** Las jurisdicciones de R2 — la cabecera `cf-r2-jurisdiction`. */
export type Jurisdiction = 'default' | 'eu' | 'fedramp';

/**
 * Reglas de nombre de bucket en R2 (las de S3, que R2 respeta): 3-63 caracteres,
 * minúsculas, dígitos y guiones, empezando y acabando en alfanumérico.
 */
const BUCKET_RE = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

/** Token de entorno válido — el mismo criterio que `opaque-namespace.ts`. */
const ENV_TOKEN_RE = /^[a-z][a-z0-9]*$/;

/**
 * El nombre del bucket de una organización. **Función PURA y estricta.**
 *
 * Lanza en vez de devolver un default: este nombre acaba siendo permanente para
 * las tablas que nazcan dentro, igual que el namespace, y un valor dudoso se
 * convierte en basura para siempre. «Ausente» y «mal configurado» no son lo
 * mismo, y sólo el segundo es un error — pero los dos impiden acuñar.
 */
export function tenantBucketName(
  workspaceId: string,
  env: { LAKEHOUSE_ENV?: string; [k: string]: string | undefined } = process.env,
): string {
  const token = (env.LAKEHOUSE_ENV ?? '').trim();
  if (!token) {
    throw new TenantBucketError(
      'falta LAKEHOUSE_ENV: sin token de entorno, dev y prod acuñarían el MISMO bucket ' +
        'para el mismo workspace, y compartirían el dato sin que nada fallara.',
    );
  }
  if (!ENV_TOKEN_RE.test(token)) {
    throw new TenantBucketError(
      `LAKEHOUSE_ENV inválido: ${JSON.stringify(token)}. Debe ser un identificador en ` +
        'minúsculas sin guiones bajos (entra en un nombre de bucket, que no los admite).',
    );
  }
  const bare = workspaceId.trim().replace(/-/g, '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(bare)) {
    throw new TenantBucketError(
      `workspaceId no es un uuid: ${JSON.stringify(workspaceId)}. El bucket es permanente ` +
        'para las tablas que nazcan dentro; no se acuña sobre un id que no se reconoce.',
    );
  }
  // D·5 · La forma la compone el derivador; la validación y el error se quedan
  // aquí, porque un nombre de BUCKET tiene además restricciones de R2 (abajo).
  const name = coordenadasDeInquilino(bare, token).warehouseName;
  if (!BUCKET_RE.test(name)) {
    throw new TenantBucketError(`el nombre acuñado no es válido para R2: ${name}`);
  }
  return name;
}

/** `carbon-prod-w-<hex>` → el uuid del workspace, o `null` si no tiene la forma. */
export function workspaceFromBucketName(bucket: string): string | null {
  const m = /^carbon-[a-z][a-z0-9]*-w-([0-9a-f]{32})$/.exec((bucket ?? '').trim());
  if (!m) return null;
  const h = m[1]!;
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// ── La provisión ───────────────────────────────────────────────────

export interface ProvisionOptions {
  /** Región. Entra AHORA aunque todas las organizaciones nazcan en la misma:
   *  cuesta un campo hoy y otra migración después (decisión ② del approach). */
  locationHint?: LocationHint;
  jurisdiction?: Jurisdiction;
  env?: NodeJS.ProcessEnv;
}

export interface ProvisionResult {
  bucket: string;
  /** `false` si ya existía. La provisión es idempotente a propósito. */
  created: boolean;
  locationHint?: LocationHint;
  jurisdiction?: Jurisdiction;
}

/**
 * ⭐ Crea el bucket de una organización. **Idempotente**: si ya existe, se
 * devuelve `created: false` y no se toca nada.
 *
 * La idempotencia no es comodidad: el alta de una organización puede
 * reintentarse (un timeout, un reintento de la cola, un operador corriendo el
 * script dos veces), y una provisión que falla la segunda vez obliga a mirar el
 * estado de Cloudflare para saber si continuar. Aquí, repetir es seguro.
 *
 * ⚠️ **No borra.** Un `deleteTenantBucket` no existe en este módulo a propósito:
 * el bucket de un inquilino contiene el único ejemplar de su dato, y el borrado
 * pasa por la retención (P3), no por una función que alguien puede llamar por
 * error mientras depura una provisión.
 */
export async function provisionTenantBucket(
  workspaceId: string,
  opts: ProvisionOptions = {},
): Promise<ProvisionResult> {
  const env = opts.env ?? process.env;
  const bucket = tenantBucketName(workspaceId, env);

  const account = env.CLOUDFLARE_ACCOUNT_ID;
  const token = env.CLOUDFLARE_API_TOKEN;
  if (!account || !token) {
    throw new TenantBucketError(
      'no se puede provisionar: faltan CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN. ' +
        'El token necesita el grupo `Workers R2 Storage Write` — el de sólo lectura ' +
        'lista buckets pero no los crea.',
    );
  }

  const headers: Record<string, string> = {
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
  };
  if (opts.jurisdiction && opts.jurisdiction !== 'default') {
    headers['cf-r2-jurisdiction'] = opts.jurisdiction;
  }

  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/r2/buckets`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      name: bucket,
      ...(opts.locationHint ? { locationHint: opts.locationHint } : {}),
    }),
  });

  if (res.ok) {
    return { bucket, created: true, locationHint: opts.locationHint, jurisdiction: opts.jurisdiction };
  }

  const cuerpo = (await res.json().catch(() => ({}))) as {
    errors?: { code?: number; message?: string }[];
  };
  // 10004 = «bucket ya existe». Se trata como éxito porque lo es: el estado
  // final que se pedía ya está. Distinguirlo de un fallo real importa — un 403
  // por permisos del token NO puede pasar por «ya estaba».
  const yaExiste = (cuerpo.errors ?? []).some(
    (e) => e.code === 10004 || /already exists/i.test(e.message ?? ''),
  );
  if (yaExiste) {
    return { bucket, created: false, locationHint: opts.locationHint, jurisdiction: opts.jurisdiction };
  }

  const detalle = (cuerpo.errors ?? []).map((e) => `${e.code}: ${e.message}`).join(' · ');
  throw new TenantBucketError(
    `Cloudflare rechazó la creación de ${bucket} (${res.status})${detalle ? ` — ${detalle}` : ''}`,
  );
}

/** ¿Existe ya el bucket de este inquilino? Sólo lectura, para censos y gates. */
export async function tenantBucketExists(
  workspaceId: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<boolean> {
  const bucket = tenantBucketName(workspaceId, env);
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  const token = env.CLOUDFLARE_API_TOKEN;
  if (!account || !token) throw new TenantBucketError('faltan credenciales de Cloudflare');
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${account}/r2/buckets/${encodeURIComponent(bucket)}`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  return res.ok;
}
