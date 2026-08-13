#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/w1-repair-cycle.ts
//
// ⭐⭐ W1 · REPARAR SORT ORDERS HUÉRFANOS — dos pasos, sin ventana de riesgo.
// Approach: docs/architecture/w1-sort-order-repair.md
//
//   ① escribir en R2 una metadata SIN el sort order huérfano   (fichero suelto)
//   ② `register` con **overwrite: true**                        (atómico)
//
// ── ⭐ POR QUÉ ES TAN CORTO, DESPUÉS DE TRES INTENTOS QUE NO LO ERAN ─────────
//
// El camino salió a la tercera. Las dos primeras versiones están documentadas en
// el approach porque **cada una falsó una hipótesis distinta**, y saber por qué NO
// sirven es lo que impide volver a intentarlas:
//
//  ⛔ «registrar la copia con nombre temporal y verificar antes de tocar nada»
//     → 409. Lakekeeper rechaza registrar sobre una **location ya referenciada**, y
//     lo reporta como *«same name already exists»*. El control con un nombre
//     imposible de colisionar fue lo único que lo distinguió de una colisión real.
//  ⛔ «drop (purge=false) y luego register»
//     → 409 otra vez: Lakekeeper hace **SOFT-DELETE**, así que la tabla borrada
//     sigue ocupando **nombre y location** desde la papelera. Y el rollback por
//     `register` tampoco funcionaba, por lo mismo. Costó tener una tabla fuera del
//     catálogo unos minutos; la salvó `undrop`, que no estaba en el plan.
//
// ⇒ `overwrite: true` hace en una llamada lo que ninguna secuencia de drop/rename
// podía hacer: **sustituir el puntero de metadata sin liberar nada**. No hay
// ventana, no hay papelera, no hay rollback que ejecutar — porque no hay momento
// en el que la tabla no exista.
//
// ── LO QUE SIGUE SIENDO CIERTO ──────────────────────────────────────────────
//
//  · el metadata anterior **NO se borra**: sigue en R2 y es el rollback;
//  · la credencial es la **VENDIDA** por la cara, acotada a esa tabla — no hace
//    falta ninguna llave de administración sobre el bucket;
//  · **tabla a tabla**, con el gate entre medias.
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/w1-repair-cycle.ts <ns> <tabla> [--apply]
//   … --todas    ← recorre las que tengan huérfanos en el namespace dado
// ═══════════════════════════════════════════════════════════════════

import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';
import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { gunzipSync, gzipSync } from 'node:zlib';
import { createHmac } from 'node:crypto';

const APPLY = process.argv.includes('--apply');
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const [NS_ARG, TABLA] = args;
const US = String.fromCharCode(31);
const WS = process.env.W1_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const CARA = `https://app.paladio.io/api/iceberg/v1/${prefijoDeCara(WS)}`;

if (!NS_ARG || !TABLA) { console.error('uso: … w1-repair-cycle.ts <ns> <tabla> [--apply]'); process.exit(64); }
const NS_URL = encodeURIComponent(NS_ARG.split('.').join(US));
const fatal = (m: string, c = 1): never => { console.error(`⛔ ${m}`); process.exit(c); };

/** Un identificador que Spark acepte: los nombres reales llevan puntos, comas y
 *  espacios (`1.mp4`, `dataset-2026-07-06T…`), así que van SIEMPRE citados. */
const cita = (s: string) => '`' + s.replace(/`/g, '``') + '`';
const FQN = `${NS_ARG.split('.').map(cita).join('.')}.${cita(TABLA!)}`;

async function token(cred: string): Promise<string> {
  const [id, ...r] = cred.split(':');
  const res = await fetch((process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '').trim(), {
    method: 'POST', body: new URLSearchParams({
      grant_type: 'client_credentials', client_id: id!, client_secret: r.join(':'), scope: 'openid' }) });
  if (!res.ok) fatal(`token ${res.status}`);
  return ((await res.json()) as { access_token: string }).access_token;
}

async function sql(stmt: string): Promise<{ ok: boolean; filas: unknown[][]; error: string }> {
  const s = (process.env.SPARK_BRIDGE_JWT_SECRET ?? '').trim();
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const t = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub: 'w1', workspaceId: WS, aud: 'carbon-bridge', iat: t, exp: t + 300 });
  const tk = `${h}.${b}.${createHmac('sha256', s).update(`${h}.${b}`).digest('base64url')}`;
  const res = await fetch(`${process.env.SPARK_BRIDGE_URL ?? 'https://sql.paladio.io'}/v1/statements`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tk}` },
    body: JSON.stringify({ statement: stmt, wait_timeout_s: 50 }) });
  if (!res.ok) return { ok: false, filas: [], error: `HTTP ${res.status}` };
  const d = (await res.json()) as { status: string; result?: { rows: unknown[][] }; error?: string };
  return { ok: d.status === 'SUCCEEDED', filas: d.result?.rows ?? [], error: (d.error ?? '').slice(0, 130).replace(/\n/g, ' ') };
}

async function nombreFisico(): Promise<string> {
  const { Client } = await import('pg');
  const cn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
  const cli = new Client({ connectionString: cn!, ssl: { rejectUnauthorized: false } });
  await cli.connect();
  const r = await cli.query(
    `select d.id from datasets d where d.workspace_id=$1 and d.iceberg_namespace=$2 and lower(d.name)=lower($3)`,
    [WS, NS_ARG, TABLA]);
  await cli.end();
  if (r.rowCount !== 1) fatal(`la coordenada resuelve a ${r.rowCount} datasets — se esperaba 1`, 3);
  return `ds_${(r.rows[0] as { id: string }).id.replace(/-/g, '')}`;
}

async function main() {
  const tEd = await token((process.env.W1_CATALOG_CREDENTIAL ?? '').trim());
  const tOp = await token((process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '').trim());
  const base = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/$/, '');
  const HOP = { authorization: `Bearer ${tOp}`, 'content-type': 'application/json' };
  const cfg = await (await fetch(`${base}/v1/config?warehouse=${process.env.LAKEHOUSE_REST_WAREHOUSE}`, { headers: HOP })).json() as
    { overrides?: Record<string, string>; defaults?: Record<string, string> };
  const pref = cfg.overrides?.prefix ?? cfg.defaults?.prefix ?? '';

  console.log(`─ ${NS_ARG}.${TABLA}`);

  const res = await fetch(`${CARA}/namespaces/${NS_URL}/tables/${encodeURIComponent(TABLA!)}`,
    { headers: { authorization: `Bearer ${tEd}`, 'x-iceberg-access-delegation': 'vended-credentials' } });
  if (!res.ok) fatal(`  loadTable ${res.status}: ${(await res.text()).slice(0, 150)}`);
  const d = await res.json() as { 'metadata-location': string; metadata: Record<string, unknown>; config?: Record<string, string> };
  const md = d.metadata, c = d.config ?? {};

  const sid = md['current-schema-id'] as number;
  const campos = new Set(((((md['schemas'] as { 'schema-id': number; fields: { id: number }[] }[]) ?? [])
    .find((s) => s['schema-id'] === sid))?.fields ?? []).map((f) => f.id));
  const ordenes = (md['sort-orders'] as { 'order-id': number; fields: { 'source-id': number }[] }[]) ?? [];
  const huerfanos = ordenes.filter((o) => (o.fields ?? []).some((f) => !campos.has(f['source-id'])));
  if (!huerfanos.length) { console.log('  🏁 sin huérfanos — nada que hacer'); return; }
  if (huerfanos.some((o) => o['order-id'] === (md['default-sort-order-id'] as number)))
    fatal('  el huérfano ES el por defecto — a mano', 3);

  const antes = await sql(`SELECT count(*) AS n FROM ${FQN}`);
  if (!antes.ok) fatal(`  no se pudo contar antes: ${antes.error}`);
  const N0 = Number((antes.filas[0] ?? [])[0]);
  console.log(`  huérfanos: ${huerfanos.map((o) => o['order-id']).join(',')} · filas: ${N0}`);
  if (!APPLY) { console.log('  — PLAN —'); return; }

  // ① la metadata reparada, escrita con la credencial VENDIDA (acotada a la tabla)
  const s3 = new S3Client({ region: c['s3.region'] ?? 'auto', endpoint: c['s3.endpoint'], forcePathStyle: true,
    credentials: { accessKeyId: c['s3.access-key-id']!, secretAccessKey: c['s3.secret-access-key']!, sessionToken: c['s3.session-token'] } });
  const m = /^s3a?:\/\/([^/]+)\/(.+)$/.exec(d['metadata-location'])!;
  const [bucket, clave] = [m[1]!, m[2]!];
  const got = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: clave }));
  const crudo = Buffer.from(await got.Body!.transformToByteArray());
  // ⭐ Se parte del FICHERO REAL, no de lo que devolvió la cara: `loadTable` puede
  // normalizar campos, y publicar algo «equivalente» es como se pierde algo sin verlo.
  const orig = JSON.parse(clave.endsWith('.gz.metadata.json') ? gunzipSync(crudo).toString('utf8') : crudo.toString('utf8')) as Record<string, unknown>;
  const salida = { ...orig, 'sort-orders': (orig['sort-orders'] as { 'order-id': number }[])
    .filter((o) => !huerfanos.some((h) => h['order-id'] === o['order-id'])) };
  const claveNueva = clave.replace(/\/metadata\/[^/]+$/, `/metadata/w1-${Date.now()}.gz.metadata.json`);
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: claveNueva,
    Body: gzipSync(Buffer.from(JSON.stringify(salida))), ContentType: 'application/json' }));

  // ② register con overwrite — atómico, sin ventana
  const FIS = await nombreFisico();
  const r = await fetch(`${base}/v1/${pref}/namespaces/${NS_URL}/register`, { method: 'POST', headers: HOP,
    body: JSON.stringify({ name: FIS, 'metadata-location': `s3://${bucket}/${claveNueva}`, overwrite: true }) });
  if (!r.ok) fatal(`  register ${r.status}: ${(await r.text()).slice(0, 180)} · el metadata anterior sigue en R2`, 5);

  // ③ gate
  //
  // ⚠️ `REFRESH TABLE` PRIMERO, y no es cosmético: la sesión del puente es CALIENTE
  // y cachea la metadata de la tabla. Tras el `register`, el puntero cambió en el
  // catálogo pero la sesión sigue con el anterior — así que el gate medía la tabla
  // VIEJA y daba rojo sobre una reparación correcta. Cuatro tablas se dieron por
  // fallidas por esto antes de verlo.
  //
  // Es el mismo error que ya salió hoy dos veces: medir en el momento equivocado.
  await sql(`REFRESH TABLE ${FQN}`);
  const desp = await sql(`SELECT count(*) AS n FROM ${FQN}`);
  const N1 = Number((desp.filas[0] ?? [])[0]);
  const ins = await sql(`INSERT INTO ${FQN} SELECT * FROM ${FQN} WHERE 1=0`);
  const ok = N1 === N0 && ins.ok;
  console.log(`  count ${N0}→${N1} ${N1 === N0 ? '✅' : '⛔'} · INSERT ${ins.ok ? '✅' : '⛔ ' + ins.error}`);
  if (!ok) fatal('  GATE EN ROJO', 2);
  console.log('  🏁 REPARADA');
}

main().catch((e) => fatal((e as Error).message, 70));
