#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/w2-gate-escritura-firmada.ts
//
// ⭐⭐ GATE DE W2 — «¿el DML del editor deja un snapshot FIRMADO?»
// Approach: docs/architecture/w-write-path-approach.md §D6
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/w2-gate-escritura-firmada.ts
//
// ── QUÉ MIDE, Y POR QUÉ NO BASTA CON «EL INSERT PASÓ» ────────────────────────
//
// W2 no es «que Spark pueda escribir» —eso ya se vio en W1—: es que **el dato y su
// procedencia no se puedan desincronizar**. Un `INSERT` que devuelve `SUCCEEDED` y
// deja un snapshot anónimo es exactamente el estado que W2 viene a cerrar, y desde
// fuera **se ve igual que el bueno**.
//
// ⇒ El veredicto no lo da el status del INSERT: lo da el **summary del snapshot**.
//
// §12·1 · No se aprueba por ausencia: se EXIGE que aparezca `carbon.operation-id`.
// §12·3 · Con su negativo: una lectura NO debe firmar nada (si firmara, la marca no
//         significaría «alguien escribió esto» y no serviría para auditar).
// ═══════════════════════════════════════════════════════════════════

import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';
import { createHmac } from 'node:crypto';

const WS = process.env.W2_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const NS = 'main.test';
const TABLA = 'censo_poblacional';
const PUENTE = (process.env.SPARK_BRIDGE_URL ?? 'https://sql.paladio.io').replace(/\/$/, '');
const CARA = `https://app.paladio.io/api/iceberg/v1/${prefijoDeCara(WS)}`;
const US = String.fromCharCode(31);

const fatal = (m: string, c = 1): never => { console.error(`⛔ ${m}`); process.exit(c); };

function tokenPuente(): string {
  const s = (process.env.SPARK_BRIDGE_JWT_SECRET ?? '').trim();
  if (!s) fatal('falta SPARK_BRIDGE_JWT_SECRET (kubectl -n spark get secret spark-bridge-auth …)');
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const t = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub: 'w2-gate', workspaceId: WS, aud: 'carbon-bridge', iat: t, exp: t + 300 });
  return `${h}.${b}.${createHmac('sha256', s).update(`${h}.${b}`).digest('base64url')}`;
}

async function sql(stmt: string) {
  const r = await fetch(`${PUENTE}/v1/statements`, { method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenPuente()}` },
    body: JSON.stringify({ statement: stmt, wait_timeout_s: 50 }) });
  const d = (await r.json()) as { status: string; error?: string };
  return { ok: d.status === 'SUCCEEDED', error: (d.error ?? '').slice(0, 140).replace(/\n/g, ' ') };
}

/** Los summaries de los snapshots, por la CARA (el editor no puede leer `.snapshots`). */
async function summaries(): Promise<Record<string, unknown>[]> {
  const cred = (process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '').trim();
  const [id, ...r] = cred.split(':');
  const tr = await fetch((process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '').trim(), {
    method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id!, client_secret: r.join(':'), scope: 'openid' }) });
  const tok = ((await tr.json()) as { access_token: string }).access_token;
  const res = await fetch(`${CARA}/namespaces/${encodeURIComponent(NS.split('.').join(US))}/tables/${TABLA}`,
    { headers: { authorization: `Bearer ${tok}` } });
  if (!res.ok) fatal(`loadTable ${res.status}`);
  const md = ((await res.json()) as { metadata: { snapshots?: { 'timestamp-ms': number; summary?: Record<string, unknown> }[] } }).metadata;
  return (md.snapshots ?? []).sort((a, b) => a['timestamp-ms'] - b['timestamp-ms']).map((s) => s.summary ?? {});
}

async function main() {
  console.log('═══ GATE W2 · ¿la escritura del editor va FIRMADA? ═══\n');
  const fallos: string[] = [];

  const antes = await summaries();
  console.log(`snapshots antes: ${antes.length}`);

  // ── NEGATIVO · una LECTURA no firma nada ──────────────────────────────────
  console.log('\n① NEGATIVO · una lectura no debe dejar firma');
  const sel = await sql(`SELECT count(*) FROM ${NS}.${TABLA}`);
  const trasLeer = await summaries();
  if (!sel.ok) fallos.push(`la lectura falló: ${sel.error}`);
  if (trasLeer.length !== antes.length) fallos.push('⛔ una LECTURA creó un snapshot');
  console.log(`   SELECT -> ${sel.ok ? 'ok' : sel.error} · snapshots ${antes.length} → ${trasLeer.length} ${trasLeer.length === antes.length ? '✅' : '⛔'}`);

  // ── POSITIVO · el DML deja un snapshot, y va FIRMADO ──────────────────────
  console.log('\n② POSITIVO · el DML deja un snapshot CON `carbon.operation-id`');
  const ins = await sql(`INSERT INTO ${NS}.${TABLA} SELECT * FROM ${NS}.${TABLA} WHERE 1=0`);
  if (!ins.ok) fatal(`el INSERT falló — W2 ni se llega a medir: ${ins.error}`, 2);
  const desp = await summaries();
  if (desp.length <= trasLeer.length) fatal('el INSERT no dejó snapshot: no hay nada que verificar', 2);

  const ultimo = desp[desp.length - 1]!;
  const op = ultimo['carbon.operation-id'];
  const prin = ultimo['carbon.principal'];
  console.log(`   snapshots ${trasLeer.length} → ${desp.length}`);
  console.log(`   carbon.operation-id : ${op ?? '(AUSENTE)'}`);
  console.log(`   carbon.principal    : ${prin ?? '(ausente)'}`);
  if (typeof op !== 'string' || !op) {
    fallos.push('⛔⛔ el snapshot NO lleva `carbon.operation-id` — el dato quedó SIN PROCEDENCIA');
  }
  if (prin !== 'lakekeeper-spark-editor') {
    fallos.push(`el principal firmado es "${prin}" y se esperaba lakekeeper-spark-editor`);
  }

  if (fallos.length) { console.error('\n⛔ GATE W2 EN ROJO'); fallos.forEach((f) => console.error(`   ${f}`)); process.exit(2); }
  console.log('\n🏁 GATE W2 VERDE — el dato y su procedencia viajan en el MISMO commit.');
}

main().catch((e) => fatal((e as Error).message, 70));
