// ═══════════════════════════════════════════════════════════════════
// lib/storage/tenant-warehouse.ts
//
// P1 · ⭐ **EL ESPACIO DE UNA ORGANIZACIÓN ES SU WAREHOUSE.**
// Approach: docs/architecture/storage-tenancy-approach.md §2 y §6·P1
//
// ── EL PATRÓN, QUE NO ES NUESTRO ───────────────────────────────────
// AWS lo llama *pool*: **un bucket, un prefijo por inquilino**, y una máquina
// que acuña credenciales acotadas a ese prefijo. El *silo* —un bucket por
// inquilino— es su anti-patrón a escala.
//
// La pieza que faltaba tampoco es nuestra. Lakekeeper, literal:
//   «Buckets can be re-used for multiple Warehouses as long as the
//    key-prefix is different.»
//
// ⇒ Un warehouse por organización, con su `key-prefix`. La frontera del
// inquilino pasa a ser **un objeto del catálogo**, no un recurso de la nube —
// el mismo primitivo que las *external locations* de Databricks.
//
// ── POR QUÉ EL PREFIJO LLEVA EL ENTORNO ────────────────────────────
// Porque dev y prod comparten **el mismo Lakekeeper y el mismo bucket** (hoy se
// separan sólo por namespace, `main.test` vs `main.default`). Sin el token de
// entorno, el despliegue de test acuñaría el mismo prefijo que producción para
// el mismo workspace, y escribiría dentro de él **sin que nada fallara**. Es el
// problema que N·1 resolvió en los namespaces; misma respuesta.
//
// ── LO QUE ESTE MÓDULO **NO** HACE ─────────────────────────────────
// No crea buckets: en el patrón *pool* no hace falta uno por organización (eso
// es la excepción de §5 — residencia europea o bucket del cliente, y vive en
// `tenant-bucket.ts`). Y no mueve datos: un warehouse recién creado está vacío,
// y las tablas que ya existen siguen donde están hasta P5.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import { upstreamToken } from '@/lib/governance/catalog-upstream';

export class TenantWarehouseError extends Error {
  readonly code = 'TENANT_WAREHOUSE';
  constructor(message: string) {
    super(message);
    this.name = 'TenantWarehouseError';
  }
}

const ENV_TOKEN_RE = /^[a-z][a-z0-9]*$/;

function envToken(env: NodeJS.ProcessEnv): string {
  const t = (env.LAKEHOUSE_ENV ?? '').trim();
  if (!t) {
    throw new TenantWarehouseError(
      'falta LAKEHOUSE_ENV: sin token de entorno, dev y prod acuñarían el MISMO prefijo ' +
        'para el mismo workspace sobre el mismo bucket, y escribirían uno dentro del otro.',
    );
  }
  if (!ENV_TOKEN_RE.test(t)) {
    throw new TenantWarehouseError(`LAKEHOUSE_ENV inválido: ${JSON.stringify(t)}`);
  }
  return t;
}

function hex(workspaceId: string): string {
  const bare = workspaceId.trim().replace(/-/g, '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(bare)) {
    throw new TenantWarehouseError(
      `workspaceId no es un uuid: ${JSON.stringify(workspaceId)}. El prefijo se pinea en ` +
        'cada tabla que nazca dentro; no se acuña sobre un id que no se reconoce.',
    );
  }
  return bare;
}

/**
 * ⭐ El prefijo que aísla a una organización dentro del bucket. **Función PURA.**
 *
 * `<env>/w_<workspace sin guiones>` — y el orden importa: el entorno primero
 * hace que un listado del bucket agrupe por despliegue, que es como se mira
 * cuando algo va mal.
 */
export function tenantKeyPrefix(workspaceId: string, env: NodeJS.ProcessEnv = process.env): string {
  return `${envToken(env)}/w_${hex(workspaceId)}`;
}

/** El nombre del warehouse en Lakekeeper. Único por proyecto. */
export function tenantWarehouseName(workspaceId: string, env: NodeJS.ProcessEnv = process.env): string {
  return `carbon-${envToken(env)}-w-${hex(workspaceId)}`;
}

/** `test/w_7b50…` → el uuid del workspace, o `null` si no tiene la forma. */
export function workspaceFromKeyPrefix(prefix: string): string | null {
  const m = /^[a-z][a-z0-9]*\/w_([0-9a-f]{32})$/.exec((prefix ?? '').trim());
  if (!m) return null;
  const h = m[1]!;
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// ── El perfil de almacenamiento ────────────────────────────────────

/**
 * El `storage-profile` de un warehouse nuevo.
 *
 * ⚠️ **Está calcado del warehouse que ya corre**, leído en vivo — no inventado
 * a partir de la documentación. Los campos que parecen decorativos no lo son:
 * `path-style-access`, `flavor: s3-compat` y `legacy-md5-behavior` son lo que
 * hace que R2 se comporte, y descubrir cuál falta cuando una escritura devuelve
 * un 400 opaco cuesta una tarde.
 */
export function storageProfileFor(keyPrefix: string, env: NodeJS.ProcessEnv = process.env) {
  const bucket = env.LAKEHOUSE_S3_BUCKET ?? 'lakehouse';
  const endpoint = env.LAKEHOUSE_S3_ENDPOINT;
  if (!endpoint) throw new TenantWarehouseError('falta LAKEHOUSE_S3_ENDPOINT');
  return {
    type: 's3',
    bucket,
    'key-prefix': keyPrefix,
    endpoint,
    region: env.LAKEHOUSE_S3_REGION ?? 'us-east-1',
    'path-style-access': true,
    flavor: 's3-compat',
    'sts-enabled': false,
    'remote-signing-enabled': false,
    'push-s3-delete-disabled': true,
    'legacy-md5-behavior': true,
  };
}

// ── La provisión ───────────────────────────────────────────────────

export interface TenantWarehouse {
  workspaceId: string;
  warehouseId: string;
  warehouseName: string;
  bucket: string;
  keyPrefix: string;
  state: 'provisioning' | 'active' | 'failed';
}

function managementBase(env: NodeJS.ProcessEnv): string {
  const base = (env.LAKEHOUSE_REST_URI ?? '').replace(/\/$/, '').replace(/\/catalog$/, '');
  if (!base) throw new TenantWarehouseError('falta LAKEHOUSE_REST_URI');
  return base;
}

/** ¿Existe ya un warehouse con ese nombre? Devuelve su id. */
async function findWarehouse(name: string, jwt: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  const res = await fetch(`${managementBase(env)}/management/v1/warehouse`, {
    headers: { authorization: `Bearer ${jwt}` },
  });
  if (!res.ok) throw new TenantWarehouseError(`no se pudo listar warehouses: ${res.status}`);
  const { warehouses } = (await res.json()) as { warehouses: { id: string; name: string }[] };
  return warehouses.find((w) => w.name === name)?.id ?? null;
}

/**
 * ⭐ Da de alta el espacio de una organización. **Idempotente en los dos lados.**
 *
 * El orden es deliberado y se paga si se invierte:
 *
 *   ① la FILA primero, en `provisioning` — es el «voy a» durable, el mismo
 *      patrón que `dataset_transactions`. Sin él, un alta que muere a mitad deja
 *      un warehouse en Lakekeeper del que nadie tiene registro, y la próxima
 *      vuelta crea otro;
 *   ② el warehouse en Lakekeeper (o se reutiliza el que ya tenga ese nombre);
 *   ③ la fila a `active` con su id.
 *
 * Un fallo en ② deja la fila en `provisioning` con su error, que es un estado
 * que se puede ver, contar y reparar — no un silencio.
 */
export async function provisionTenantWarehouse(
  workspaceId: string,
  opts: { createdBy?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<TenantWarehouse> {
  const env = opts.env ?? process.env;
  const keyPrefix = tenantKeyPrefix(workspaceId, env);
  const name = tenantWarehouseName(workspaceId, env);
  const profile = storageProfileFor(keyPrefix, env);

  // ① el «voy a», antes de tocar nada remoto.
  const { error: upErr } = await supabaseAdmin.from('tenant_warehouses').upsert(
    {
      workspace_id: workspaceId,
      warehouse_id: '00000000-0000-0000-0000-000000000000',
      warehouse_name: name,
      bucket: profile.bucket,
      key_prefix: keyPrefix,
      state: 'provisioning',
      created_by: opts.createdBy ?? null,
    },
    { onConflict: 'workspace_id', ignoreDuplicates: true },
  );
  if (upErr && !/duplicate|conflict/i.test(upErr.message)) {
    throw new TenantWarehouseError(`no se pudo registrar la intención: ${upErr.message}`);
  }

  // Si ya está activo, no se toca nada. Repetir tiene que ser gratis.
  const { data: existente } = await supabaseAdmin
    .from('tenant_warehouses')
    .select('workspace_id, warehouse_id, warehouse_name, bucket, key_prefix, state')
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  if (existente?.state === 'active') {
    return {
      workspaceId,
      warehouseId: existente.warehouse_id as string,
      warehouseName: existente.warehouse_name as string,
      bucket: existente.bucket as string,
      keyPrefix: existente.key_prefix as string,
      state: 'active',
    };
  }

  try {
    const jwt = await upstreamToken(env);

    // ② el warehouse. Si ya existe con ese nombre se reutiliza: crear dos para
    // la misma organización sería exactamente el fallo que la fila evita.
    let warehouseId = await findWarehouse(name, jwt, env);

    if (!warehouseId) {
      // ⭐ **La credencial que se incrusta tiene que poder ESCRIBIR**, y esto no
      // es un detalle: al crear un warehouse, Lakekeeper valida el perfil
      // intentando escribir un objeto dentro del prefijo. Con una llave de
      // lectura devuelve `S3 write failed: Unauthorized` y el 400 no dice que el
      // problema sea el permiso — medido el 2026-08-04, y costó un intento.
      //
      // Se leen variables PROPIAS con respaldo en las de siempre, en vez de
      // reutilizar `LAKEHOUSE_S3_*` a secas, porque en la mayoría de los
      // entornos esas son de sólo lectura a propósito: aquí hace falta lo
      // contrario, y confundirlas es el fallo de arriba.
      //
      // ⚠️ Y no amplía el perímetro: la puerta ya sostiene el token PADRE de R2
      // para acuñar credenciales (`R2_PARENT_*`), que puede estrictamente más
      // que esta llave acotada al bucket. Lo que cambia es que ahora la llave
      // acaba **cifrada en el catálogo**, que es donde debe estar.
      const accessKey = env.LAKEHOUSE_S3_PROVISION_ACCESS_KEY_ID ?? env.LAKEHOUSE_S3_ACCESS_KEY_ID;
      const secretKey = env.LAKEHOUSE_S3_PROVISION_SECRET_ACCESS_KEY ?? env.LAKEHOUSE_S3_SECRET_ACCESS_KEY;
      if (!accessKey || !secretKey) {
        throw new TenantWarehouseError(
          'faltan LAKEHOUSE_S3_PROVISION_ACCESS_KEY_ID / _SECRET_ACCESS_KEY (o las ' +
            '`LAKEHOUSE_S3_*` de respaldo): crear un warehouse exige una credencial que ' +
            'pueda ESCRIBIR en el bucket — Lakekeeper valida el perfil escribiendo.',
        );
      }
      const res = await fetch(`${managementBase(env)}/management/v1/warehouse`, {
        method: 'POST',
        headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          'warehouse-name': name,
          'storage-profile': profile,
          'storage-credential': {
            type: 's3',
            'credential-type': 'access-key',
            'access-key-id': accessKey,
            'secret-access-key': secretKey,
          },
          // El mismo perfil de borrado que el warehouse que ya corre: 7 días de
          // papelera. Un espacio nuevo no puede nacer con menos red que el viejo.
          'delete-profile': { type: 'soft', 'expiration-seconds': 604800 },
        }),
      });
      if (!res.ok) {
        throw new TenantWarehouseError(
          `Lakekeeper rechazó el warehouse ${name} (${res.status}): ${(await res.text()).slice(0, 300)}`,
        );
      }
      const body = (await res.json()) as { 'warehouse-id'?: string; id?: string };
      warehouseId = body['warehouse-id'] ?? body.id ?? null;
      if (!warehouseId) throw new TenantWarehouseError('Lakekeeper no devolvió el id del warehouse');
    }

    // ③ el hecho.
    const { error } = await supabaseAdmin
      .from('tenant_warehouses')
      .update({ warehouse_id: warehouseId, state: 'active', last_error: null })
      .eq('workspace_id', workspaceId);
    if (error) throw new TenantWarehouseError(`no se pudo sellar el alta: ${error.message}`);

    return { workspaceId, warehouseId, warehouseName: name, bucket: profile.bucket, keyPrefix, state: 'active' };
  } catch (e) {
    // El error se GUARDA. Un alta fallida que no deja rastro es indistinguible
    // de una organización que nunca lo intentó.
    await supabaseAdmin
      .from('tenant_warehouses')
      .update({ state: 'failed', last_error: (e as Error).message.slice(0, 500) })
      .eq('workspace_id', workspaceId);
    throw e;
  }
}

// ── P2 · El prefijo que la cara debe usar por inquilino ────────────

/**
 * ⚠️ **El `prefix` de Lakekeeper ES el id del warehouse.** Medido:
 * `/v1/config?warehouse=lakehouse` devuelve `prefix = 4fb824d4-…`, que es el
 * `id` de ese warehouse, no su nombre. Por eso la fila guarda `warehouse_id`: es
 * literalmente lo que va en la URL de destino.
 */
const prefijoPorInquilino = new Map<string, { prefix: string | null; expiresAt: number }>();
const nombrePorInquilino = new Map<string, { name: string | null; expiresAt: number }>();

export function __resetTenantPrefixCache(): void {
  prefijoPorInquilino.clear();
  nombrePorInquilino.clear();
}

/**
 * ⭐ El prefijo del catálogo destino **para este inquilino**.
 *
 * Devuelve `null` si la organización todavía no tiene espacio propio, y ese
 * `null` significa «usa el compartido» — no es un error. Es lo que permite que
 * P2 entre sin romper a nadie: quien no tenga warehouse propio sigue exactamente
 * como estaba.
 *
 * Se cachea 5 minutos. Un alta recién hecha tarda eso en verse, y es aceptable:
 * el alta la hace una persona en una pantalla, no un motor en un bucle. Lo que
 * NO es aceptable es una consulta a PG en el camino de cada `loadTable`.
 */
export async function tenantUpstreamPrefix(
  workspaceId: string,
  ttlMs = 5 * 60_000,
): Promise<string | null> {
  const ahora = Date.now();
  const cacheado = prefijoPorInquilino.get(workspaceId);
  if (cacheado && cacheado.expiresAt > ahora) return cacheado.prefix;

  const wh = await loadTenantWarehouse(workspaceId);
  // Sólo `active` cuenta. Un warehouse en `provisioning` o `failed` no se puede
  // servir: apuntar la cara a un espacio a medias daría 404 de tabla inexistente
  // —el peor error posible, porque parece del dato y es del alta.
  const prefix = wh?.state === 'active' ? wh.warehouseId : null;
  prefijoPorInquilino.set(workspaceId, { prefix, expiresAt: ahora + ttlMs });
  return prefix;
}

/**
 * ⭐ P3-bis · El prefijo de almacenamiento de un inquilino, o `null` si no tiene
 * espacio propio.
 *
 * Sale de la FILA, no de recalcularlo con `tenantKeyPrefix()`: lo que hay que
 * comparar es dónde vive realmente su warehouse, no dónde diría la fórmula que
 * debería vivir. Si algún día divergen —una organización provisionada con otro
 * criterio, una migración a medias— la fórmula diría que todo está bien.
 *
 * Comparte caché con `tenantUpstreamPrefix`: la misma fila, la misma vida útil.
 */
export async function tenantStoragePrefix(workspaceId: string): Promise<string | null> {
  const wh = await loadTenantWarehouse(workspaceId);
  return wh?.state === 'active' ? wh.keyPrefix : null;
}

/**
 * ⭐ P3 · El **nombre** del warehouse donde debe nacer la tabla de un dataset, o
 * `null` si su organización no tiene espacio propio.
 *
 * ⚠️ Aquí va el NOMBRE y no el id, y la distinción no es cosmética: PyIceberg
 * pide `warehouse` como el nombre del warehouse del catálogo REST, mientras que
 * el `prefix` de la URL —lo que usa la cara— es su **id**. Son dos campos
 * distintos del mismo objeto, y confundirlos da un 404 de catálogo que parece
 * una tabla que no existe.
 */
export async function tenantWarehouseNameForDataset(datasetId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('workspace_id')
    .eq('id', datasetId)
    .maybeSingle();
  if (error || !data?.workspace_id) return null;
  return tenantWarehouseNameForWorkspace(data.workspace_id as string);
}

/**
 * ⭐ P2 · El **nombre** del warehouse de una organización, por `workspaceId`, o
 * `null` si no tiene espacio propio.
 *
 * La variante por dataset no sirve al SQL Editor: allí no hay un dataset todavía
 * —hay una sesión y un workspace— y una query puede tocar varias tablas o
 * ninguna. El inquilino es del **workspace**, no de la tabla.
 *
 * Se cachea con la misma vida que el prefijo (5 min) y por el mismo motivo: esto
 * entra en el camino de CADA query interactiva, y una consulta a PG por
 * pulsación de Ejecutar es un peaje que no compra nada — el alta de una
 * organización la hace una persona en una pantalla, no un motor en un bucle.
 *
 * ⚠️ **Los errores NO se tragan.** Devolver `null` ante un fallo de lectura
 * mandaría al inquilino al warehouse compartido sin que nada lo dijera, que es
 * exactamente la fuga silenciosa que este trabajo existe para cerrar. `null`
 * significa «no tiene espacio propio»; un fallo significa fallo.
 */
export async function tenantWarehouseNameForWorkspace(
  workspaceId: string,
  ttlMs = 5 * 60_000,
): Promise<string | null> {
  const ahora = Date.now();
  const cacheado = nombrePorInquilino.get(workspaceId);
  if (cacheado && cacheado.expiresAt > ahora) return cacheado.name;

  const wh = await loadTenantWarehouse(workspaceId);
  // Sólo `active`. Servir un warehouse en `provisioning` o `failed` daría un 404
  // de tabla inexistente — el peor error posible, porque parece del dato y es
  // del alta.
  const name = wh?.state === 'active' ? wh.warehouseName : null;
  nombrePorInquilino.set(workspaceId, { name, expiresAt: ahora + ttlMs });
  return name;
}

/** El espacio de una organización, si lo tiene. Sólo lectura. */
export async function loadTenantWarehouse(workspaceId: string): Promise<TenantWarehouse | null> {
  const { data, error } = await supabaseAdmin
    .from('tenant_warehouses')
    .select('workspace_id, warehouse_id, warehouse_name, bucket, key_prefix, state')
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  if (error) throw new TenantWarehouseError(`tenant_warehouses: ${error.message}`);
  if (!data) return null;
  return {
    workspaceId: data.workspace_id as string,
    warehouseId: data.warehouse_id as string,
    warehouseName: data.warehouse_name as string,
    bucket: data.bucket as string,
    keyPrefix: data.key_prefix as string,
    state: data.state as TenantWarehouse['state'],
  };
}
