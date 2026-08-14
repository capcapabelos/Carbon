// ═══════════════════════════════════════════════════════════════════
// lib/governance/storage-vending.ts
//
// ⭐ **LA PUERTA ACUÑA LA LLAVE.** Vending de credenciales de almacenamiento,
// acotadas a la tabla y con caducidad.
// Approach: docs/architecture/storage-tenancy-approach.md §3-ter
//
// ── QUÉ CAMBIA ESTO ────────────────────────────────────────────────
// Hasta hoy cada motor llevaba una llave de R2 **estática y de todo el bucket**
// en su entorno: leía los bytes de todos los inquilinos, se autorizara lo que se
// autorizara arriba. Toda la gobernanza que construimos vivía por encima de una
// puerta trasera abierta.
//
// A partir de aquí, el motor no lleva llave: **la pide, y se le da una que sólo
// abre la tabla que ha pedido y que caduca.** El privilegio que lo decide ya
// existía y no abría nada — `TABLE_READ_DATA`, separado desde C3 precisamente
// para que «ver el catálogo» no fuera «leer las filas».
//
// ── POR QUÉ NO LO HACE LAKEKEEPER ──────────────────────────────────
// Porque su vending contra R2 está roto (lakekeeper#1630: la Temp-Credentials API
// de R2 no soporta sus `actions`). Lo que NO está roto es la API de R2 llamada
// directamente: acota por prefijo, con TTL, y **el acotado aísla de verdad** —
// medido con control negativo en `scripts/storage/r2-vending-spike.ts`.
//
// ⇒ Esto es el vending de la spec, hecho por nosotros mientras el catálogo no
// pueda. El día que pueda, se retira este módulo y el motor no se entera: lo que
// viaja por el cable es idéntico.
// ═══════════════════════════════════════════════════════════════════

export class VendingError extends Error {
  readonly code = 'STORAGE_VENDING';
  constructor(message: string) {
    super(message);
    this.name = 'VendingError';
  }
}

export interface VendedCredential {
  /**
   * ⚠️ **Es el MISMO `accessKeyId` del token padre, y no es un fallo** — así lo
   * devuelve R2. Verificado en vivo (2026-08-04):
   *
   *   · `accessKeyId`     == el del padre  ⚠️
   *   · `secretAccessKey` **distinto**     ✅
   *   · **sin el `sessionToken` la credencial no vale nada** → `SignatureDoesNotMatch` ✅
   *
   * O sea: el identificador viaja, la autoridad no. Dos consecuencias prácticas:
   * **(1)** no «arregles» esto pensando que se filtra la llave maestra — lo que
   * autoriza es el par secreto+sesión; **(2)** el `accessKeyId` NO identifica al
   * inquilino en un log de R2: todos comparten el del padre, así que la
   * atribución de accesos hay que buscarla en `access_events`, no en el bucket.
   */
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  /** Epoch ms. Viaja al motor: la spec deja decirlo y evita reintentos ciegos. */
  expiresAt: number;
}

/** Bucket y prefijo de una tabla, sacados de dónde vive su metadata. */
export interface TableLocation {
  bucket: string;
  /** Con barra final: es un prefijo, no un objeto. */
  prefix: string;
}

/**
 * `s3://lakehouse/warehouse/<uuid>/metadata/00003-….json` → `warehouse/<uuid>/`
 *
 * Función PURA, y **deliberadamente estricta**: si no se reconoce la forma
 * devuelve `null`, y ese `null` significa «no se entrega llave». Acotar mal un
 * prefijo no da error — da una credencial que abre de más, que es el fallo que
 * este módulo existe para evitar.
 *
 * Se corta en el directorio de la tabla (el que contiene `metadata/` y `data/`),
 * no en `metadata/`: el motor necesita leer los ficheros de datos, no sólo el
 * manifiesto.
 */
export function tableLocationFromMetadata(metadataLocation: string): TableLocation | null {
  const m = /^s3:\/\/([^/]+)\/(.+)$/.exec((metadataLocation ?? '').trim());
  if (!m) return null;
  const bucket = m[1]!;
  const key = m[2]!;
  const i = key.lastIndexOf('/metadata/');
  if (i <= 0) return null;
  return { bucket, prefix: `${key.slice(0, i)}/` };
}

// ── La caché ───────────────────────────────────────────────────────
//
// Acuñar cuesta una llamada a Cloudflare (~100-300 ms). Sin caché, eso entra en
// el camino caliente de CADA `loadTable` — y un motor abre la misma tabla muchas
// veces por consulta. Se cachea por prefijo hasta 60 s antes de caducar.

const cache = new Map<string, VendedCredential>();

export function __resetVendingCache(): void {
  cache.clear();
}

interface MintOptions {
  ttlSeconds?: number;
  /**
   * ⚠️⚠️ **MEDIDO 2026-08-14 (W·6): `mintTableCredential` ENTERA no tiene llamante en
   * producción** — ni con `write`, ni con `read`. No es que por aquí no se venda para
   * escribir: es que por aquí **ya no se vende**.
   *
   * Quien acuña hoy es `credential-vending.ts` (P4-bis · F2), por **firma JWT local** y
   * cero red; de este módulo sólo se siguen usando `locationWithinTenant`,
   * `tableLocationFromMetadata` y `withVendedCredential`. La vía de aquí —la API de
   * Cloudflare— quedó sustituida y sobrevive con sus tests.
   *
   * Y el escritor **sí pasa**: `loadTable` con delegación pide `mode: 'auto'`, que sube a
   * `object-read-write` cuando el principal tiene `TABLE_WRITE_DATA`
   * (`route.ts:742-749`). El comentario anterior decía lo contrario y llevaba a buscar el
   * camino de escritura donde no está. Ver `sql-editor-cutover-approach.md` §③, que ya
   * marcaba esto como «ranciedad a verificar».
   */
  write?: boolean;
  env?: NodeJS.ProcessEnv;
}

/**
 * ⭐ Acuña una credencial temporal acotada a `location`.
 *
 * Lanza si falta configuración o si Cloudflare rechaza. **Nunca devuelve una
 * credencial más amplia que la pedida**: si el acotado no se puede expresar, se
 * falla — una llave que abre de más es peor que no dar ninguna, porque el motor
 * funciona y nadie se entera.
 */
export async function mintTableCredential(
  location: TableLocation,
  opts: MintOptions = {},
): Promise<VendedCredential> {
  const env = opts.env ?? process.env;
  const ttl = opts.ttlSeconds ?? Number(env.R2_VENDING_TTL_SECONDS ?? 3600);
  const permiso = opts.write ? 'object-read-write' : 'object-read-only';
  const clave = `${permiso}:${location.bucket}/${location.prefix}`;

  const ahora = Date.now();
  const cacheada = cache.get(clave);
  if (cacheada && cacheada.expiresAt - 60_000 > ahora) return cacheada;

  const account = env.CLOUDFLARE_ACCOUNT_ID;
  const token = env.CLOUDFLARE_API_TOKEN;
  const parent = env.R2_PARENT_ACCESS_KEY_ID;
  if (!account || !token || !parent) {
    throw new VendingError(
      'la puerta no puede acuñar credenciales: faltan CLOUDFLARE_ACCOUNT_ID / ' +
        'CLOUDFLARE_API_TOKEN / R2_PARENT_ACCESS_KEY_ID',
    );
  }

  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${account}/r2/temp-access-credentials`,
    {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        bucket: location.bucket,
        parentAccessKeyId: parent,
        permission: permiso,
        ttlSeconds: ttl,
        prefixes: [location.prefix],
      }),
    },
  );
  const body = (await res.json().catch(() => ({}))) as {
    result?: { accessKeyId?: string; secretAccessKey?: string; sessionToken?: string };
    errors?: unknown;
  };
  const r = body.result;
  if (!res.ok || !r?.accessKeyId || !r.secretAccessKey || !r.sessionToken) {
    throw new VendingError(
      `Cloudflare no acuñó la credencial (${res.status}): ${JSON.stringify(body.errors ?? {}).slice(0, 200)}`,
    );
  }

  const cred: VendedCredential = {
    accessKeyId: r.accessKeyId,
    secretAccessKey: r.secretAccessKey,
    sessionToken: r.sessionToken,
    expiresAt: ahora + ttl * 1000,
  };
  cache.set(clave, cred);
  return cred;
}

/**
 * Inyecta la credencial en la respuesta de `loadTable`, en las DOS formas que la
 * spec ha tenido.
 *
 * `config` es como viajaban las vended credentials históricamente y es lo que
 * leen los motores desplegados hoy —Trino incluido—; `storage-credentials` es la
 * forma nueva. **Emitir las dos cuesta nada y evita que la compatibilidad dependa
 * de la versión del motor que tenga el cliente**, que es justo lo que no
 * controlamos.
 */
export function withVendedCredential(
  body: unknown,
  location: TableLocation,
  cred: VendedCredential,
  env: NodeJS.ProcessEnv = process.env,
): unknown {
  if (!body || typeof body !== 'object') return body;
  const propiedades: Record<string, string> = {
    's3.access-key-id': cred.accessKeyId,
    's3.secret-access-key': cred.secretAccessKey,
    's3.session-token': cred.sessionToken,
    's3.region': env.LAKEHOUSE_S3_REGION ?? 'auto',
    's3.path-style-access': 'true',
  };
  const endpoint = env.R2_S3_ENDPOINT ?? env.LAKEHOUSE_S3_ENDPOINT;
  if (endpoint) propiedades['s3.endpoint'] = endpoint;

  const b = body as Record<string, unknown>;
  return {
    ...b,
    config: { ...((b.config as Record<string, unknown>) ?? {}), ...propiedades },
    'storage-credentials': [
      { prefix: `s3://${location.bucket}/${location.prefix}`, config: propiedades },
    ],
  };
}

// ── P3-bis · El cinturón: la llave NUNCA sale de su organización ───

/**
 * ⭐ ¿Cae esta tabla dentro del prefijo de su inquilino? **Función PURA.**
 *
 * La credencial ya se acota a la tabla, así que esto parece redundante — y no lo
 * es, porque protege de un fallo distinto: **que el objetivo se calcule mal**.
 * `tableLocationFromMetadata` deriva el prefijo del `metadata-location` que
 * devuelve Lakekeeper, es decir de una respuesta remota. Si esa respuesta
 * cambiara de forma, apuntara a otro warehouse, o alguien introdujera un bug al
 * tocar la derivación, se acuñaría una llave perfectamente acotada… a la carpeta
 * de otro inquilino, y **la petición funcionaría**.
 *
 * Este cinturón convierte ese fallo silencioso en un 502. Es el mismo patrón que
 * el `forbid` de Cedar sobre `duck-server`: no protege del camino que hoy
 * funciona, protege del que alguien abra mañana sin darse cuenta.
 *
 * `tenantPrefix` ausente = la organización no tiene espacio propio ⇒ no hay nada
 * que comprobar y se deja pasar. No es un agujero: es que esa organización vive
 * en el espacio compartido, que es el estado del que venimos.
 */
export function locationWithinTenant(
  location: TableLocation,
  tenantPrefix: string | null,
): boolean {
  if (!tenantPrefix) return true;
  const esperado = tenantPrefix.endsWith('/') ? tenantPrefix : `${tenantPrefix}/`;
  return location.prefix.startsWith(esperado);
}
