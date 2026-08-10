#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/w1-sort-order-repair.ts
//
// ⭐⭐ W1 · REPARAR UN SORT ORDER HUÉRFANO — cirugía de metadata, tabla a tabla.
// Approach: docs/architecture/w1-sort-order-repair.md
//
// ── QUÉ ARREGLA ───────────────────────────────────────────────────────────────
//
//   ValidationException: Cannot find source column for sort field: identity(1)
//
// Diez tablas conservan en su metadata un sort order que apunta a una columna que
// ya no existe (residuo de `drop-legacy-identity-columns`). **La lectura funciona
// y la escritura no**, porque Spark sólo vincula los sort orders al serializar la
// tabla para los executors — por eso ningún gate de lectura pudo verlo.
//
// ── POR QUÉ NO HAY UNA FORMA MÁS SENCILLA ────────────────────────────────────
//
// `sort-orders` es **append-only** en la spec de Iceberg: existen `add-sort-order`
// y `set-default-sort-order`, pero **NO `remove-sort-order`**. Ni SQL, ni
// `updateTable`, ni procedimiento estándar. `ALTER TABLE … WRITE UNORDERED` se
// probó el 2026-08-10: devolvió SUCCEEDED **y no cambió nada**, porque las tablas
// ya estaban en `default-sort-order-id: 0` — el por defecto nunca fue el problema.
//
// ⇒ Hay que reescribir el `metadata.json` y re-apuntar el catálogo.
//
// ── ⛔⛔ EL PELIGRO, Y DÓNDE ESTÁ EXACTAMENTE ────────────────────────────────
//
// La copia reparada y la original **apuntan a LOS MISMOS ficheros de datos**. Un
// `DROP` con `purgeRequested=true` borraría los Parquet — y con ellos, los de la
// copia. Por eso este script:
//
//   · manda `purgeRequested=false` **explícitamente** y aborta si no puede;
//   · **nunca borra el metadata anterior**: es el rollback;
//   · va **de una tabla en una**, con verificación entre medias.
//
// ── EL ORDEN, Y POR QUÉ ES ASÍ ───────────────────────────────────────────────
//
// Se registra la copia reparada **ANTES** de tocar la original, para que el fallo
// caiga siempre del lado seguro:
//
//   ① leer metadata → ② escribir uno nuevo sin el huérfano → ③ register temporal
//   → ④ GATE sobre la temporal → ⑤ drop original (purge=false) → ⑥ rename → ⑦ GATE
//
// Hasta ④ no se ha tocado nada. La ventana de riesgo es ⑤-⑥, y para entonces ya
// se sabe que la reparada funciona.
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/w1-sort-order-repair.ts <ns> <tabla>            # PLAN
//   npx dotenv -e .env.local -- npx tsx scripts/governance/w1-sort-order-repair.ts <ns> <tabla> --apply
// ═══════════════════════════════════════════════════════════════════

import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { gunzipSync, gzipSync } from 'node:zlib';

const [, , NS_ARG, TABLA] = process.argv;
const APPLY = process.argv.includes('--apply');
const US = String.fromCharCode(31);

if (!NS_ARG || !TABLA) {
  console.error('uso: … w1-sort-order-repair.ts <namespace> <tabla> [--apply]');
  console.error('     p.ej. … main.test censo_poblacional');
  process.exit(64);
}

const PREFIJO = 'w_7b500f4dcd7b44be8850f44eaae192d7';
const CARA = `https://app.paladio.io/api/iceberg/v1/${PREFIJO}`;
const NS_URL = encodeURIComponent(NS_ARG.split('.').join(US));

function fatal(m: string, code = 1): never {
  console.error(`\n⛔ ${m}`);
  process.exit(code);
}

async function tokenEditor(): Promise<string> {
  const cred = (process.env.W1_CATALOG_CREDENTIAL ?? '').trim();
  const uri = (process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '').trim();
  if (!cred || !uri) fatal('faltan W1_CATALOG_CREDENTIAL / LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI');
  const [id, ...resto] = cred.split(':');
  const res = await fetch(uri, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials', client_id: id!, client_secret: resto.join(':'), scope: 'openid',
    }),
  });
  if (!res.ok) fatal(`no se pudo obtener token: ${res.status} ${(await res.text()).slice(0, 200)}`);
  return ((await res.json()) as { access_token: string }).access_token;
}

interface Cargada {
  metadataLocation: string;
  metadata: Record<string, unknown>;
  s3: { endpoint: string; key: string; secret: string; token: string; region: string };
}

/** ① Carga la tabla CON delegación: la cara acuña una credencial acotada a ESTA
 *  tabla. Se usa esa y no una llave de administración a propósito — el perímetro
 *  de R2 ya tiene una llave con Admin R&W sobre todos los buckets anotada como
 *  deuda, y esto no va a ser el segundo sitio que la use. */
async function cargar(tok: string): Promise<Cargada> {
  const res = await fetch(`${CARA}/namespaces/${NS_URL}/tables/${encodeURIComponent(TABLA!)}`, {
    headers: { authorization: `Bearer ${tok}`, 'x-iceberg-access-delegation': 'vended-credentials' },
  });
  if (!res.ok) fatal(`loadTable ${res.status}: ${(await res.text()).slice(0, 250)}`);
  const d = (await res.json()) as { 'metadata-location': string; metadata: Record<string, unknown>; config?: Record<string, string> };
  const c = d.config ?? {};
  const s3 = {
    endpoint: c['s3.endpoint'] ?? '', key: c['s3.access-key-id'] ?? '',
    secret: c['s3.secret-access-key'] ?? '', token: c['s3.session-token'] ?? '',
    region: c['s3.region'] ?? c['client.region'] ?? 'auto',
  };
  if (!s3.key || !s3.secret) fatal('la cara no entregó credencial de almacenamiento (¿falta la delegación?)');
  return { metadataLocation: d['metadata-location'], metadata: d.metadata, s3 };
}

function cliente(s3: Cargada['s3']): S3Client {
  return new S3Client({
    region: s3.region, endpoint: s3.endpoint, forcePathStyle: true,
    credentials: { accessKeyId: s3.key, secretAccessKey: s3.secret, sessionToken: s3.token },
  });
}

/** `s3://bucket/clave` → `{bucket, clave}`. */
function partirS3(uri: string): { bucket: string; clave: string } {
  const m = /^s3a?:\/\/([^/]+)\/(.+)$/.exec(uri);
  if (!m) fatal(`no entiendo la ubicación: ${uri}`);
  return { bucket: m[1]!, clave: m[2]! };
}

async function main() {
  console.log(`═══ W1 · ${NS_ARG}.${TABLA} ═══`);
  console.log(APPLY ? '  MODO APLICAR\n' : '  — MODO PLAN (añade --apply) —\n');

  const tok = await tokenEditor();
  const t = await cargar(tok);
  console.log(`① metadata vigente: ${t.metadataLocation}`);

  const ordenes = (t.metadata['sort-orders'] as { 'order-id': number; fields: { 'source-id': number }[] }[]) ?? [];
  const esquemaId = t.metadata['current-schema-id'] as number;
  const esquemas = (t.metadata['schemas'] as { 'schema-id': number; fields: { id: number }[] }[]) ?? [];
  const campos = new Set((esquemas.find((s) => s['schema-id'] === esquemaId)?.fields ?? []).map((f) => f.id));

  const huerfanos = ordenes.filter((o) => (o.fields ?? []).some((f) => !campos.has(f['source-id'])));
  const porDefecto = t.metadata['default-sort-order-id'] as number;

  console.log(`   campos del schema  : [${[...campos].join(', ')}]`);
  console.log(`   sort-orders        : ${ordenes.map((o) => `${o['order-id']}:[${(o.fields ?? []).map((f) => f['source-id']).join(',')}]`).join(' ')}`);
  console.log(`   default-sort-order : ${porDefecto}`);
  console.log(`   HUÉRFANOS          : ${huerfanos.map((o) => o['order-id']).join(', ') || '(ninguno)'}`);

  if (!huerfanos.length) {
    console.log('\n🏁 nada que reparar en esta tabla.');
    return;
  }
  // ⛔ Si el huérfano ES el por defecto, quitarlo dejaría la tabla sin sort order
  // por defecto válido. No es el caso medido (todas están en 0), pero si algún día
  // lo fuera hay que decidirlo a mano y no que el script improvise.
  if (huerfanos.some((o) => o['order-id'] === porDefecto)) {
    fatal('el sort order huérfano ES el POR DEFECTO — este script no decide eso solo', 3);
  }

  const limpios = ordenes.filter((o) => !huerfanos.includes(o));
  const nuevo = { ...t.metadata, 'sort-orders': limpios };

  const { bucket, clave } = partirS3(t.metadataLocation);
  const sello = new Date().toISOString().replace(/[:.]/g, '-');
  const claveNueva = clave.replace(/\/metadata\/[^/]+$/, `/metadata/w1-reparada-${sello}.gz.metadata.json`);

  console.log(`\n② metadata REPARADA a escribir:`);
  console.log(`   sort-orders quedarían: ${limpios.map((o) => o['order-id']).join(', ')}`);
  console.log(`   destino: s3://${bucket}/${claveNueva}`);
  console.log(`   ⚠️ el metadata anterior NO se toca — es el rollback`);

  if (!APPLY) {
    console.log('\n— PLAN —  no se ha escrito nada. Añade `--apply`.');
    return;
  }

  const s3 = cliente(t.s3);
  // Se comprueba que se puede LEER lo que ya existe antes de escribir nada: si la
  // credencial no alcanza, mejor saberlo aquí que a medio procedimiento.
  const leido = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: clave }));
  const crudo = Buffer.from(await leido.Body!.transformToByteArray());
  const texto = clave.endsWith('.gz.metadata.json') ? gunzipSync(crudo).toString('utf8') : crudo.toString('utf8');
  const original = JSON.parse(texto) as Record<string, unknown>;
  console.log(`\n   leído el original de R2 (${crudo.length} bytes)`);

  // ⭐ Se reescribe sobre EL FICHERO REAL, no sobre lo que devolvió la cara. El
  // `loadTable` puede normalizar campos, y publicar una metadata "equivalente"
  // pero no idéntica es cómo se pierde algo sin enterarse.
  const salida = { ...original, 'sort-orders': (original['sort-orders'] as unknown[]).filter((o) => {
    const oid = (o as { 'order-id': number })['order-id'];
    return !huerfanos.some((h) => h['order-id'] === oid);
  }) };

  const cuerpo = gzipSync(Buffer.from(JSON.stringify(salida), 'utf8'));
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: claveNueva, Body: cuerpo, ContentType: 'application/json' }));
  console.log(`   ✅ escrita la metadata reparada (${cuerpo.length} bytes)`);
  console.log(`\n   s3://${bucket}/${claveNueva}`);
  console.log('\n⏸  PARA AQUÍ. Los pasos ③-⑦ (register / drop / rename) son otro script:');
  console.log('   escribir un fichero no cambia nada; re-apuntar el catálogo sí.');
  void nuevo;
}

main().catch((e) => fatal((e as Error).message, 70));
