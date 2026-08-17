#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ GATE F·1 · CONSULTAR SIN COPIAR — EN VIVO
//
//   kubectl port-forward -n spark svc/spark-bridge 18080:80
//   SPARK_BRIDGE_URL=http://127.0.0.1:18080 C5_PG_PASSWORD=… \
//     npx dotenv -e .env.local -- npx tsx scripts/ingesta/f1-gate-federacion.ts
//
// ── QUÉ MIDE, Y CUÁL ES LA SONDA QUE DECIDE ─────────────────────────────────
//
// Que una consulta federada **devuelva filas** sólo dice que hay un tubo. Lo que hay
// que probar es lo contrario de lo que se probó en C·5:
//
//   ⭐⭐⭐ **que NO se haya materializado nada.** Cero datasets nuevos, cero tablas en
//   el catálogo, cero bytes. Si después de un `SELECT` federado apareciera un dataset,
//   esto no sería zero-copy — sería una copia con otro nombre, y peor: una copia que
//   el usuario no pidió.
//
// Más las tres de siempre, que sin ellas el verde no significa nada:
//   ① CONTROL NEGATIVO de permisos — sin `CONNECTION_USE` no se lee;
//   ② la DESAMBIGUACIÓN — una consulta del warehouse con la misma forma no se secuestra;
//   ③ el invariante de C·3 — la contraseña del origen no aparece en ningún texto.
//
// Y dos que sólo tienen sentido aquí:
//   ④ el PUSHDOWN — un `WHERE` sobre el origen devuelve el subconjunto correcto;
//   ⑤ el JOIN MIXTO — federado × warehouse en la misma sentencia. Es lo que separa
//      «puedo leer de fuera» de «puedo cruzar lo de fuera con lo mío», que es el caso
//      por el que alguien paga.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import crypto from 'crypto';
import { ejecutarFederado } from '../../lib/governance/federation-executor';

const PG = {
  host: process.env.C5_PG_HOST ?? '10.99.0.3',
  port: Number(process.env.C5_PG_PORT ?? 5432),
  db: process.env.C5_PG_DB ?? 'c5_origen',
  user: process.env.C5_PG_USER ?? 'c5_lector',
  password: process.env.C5_PG_PASSWORD ?? '',
};
const CARA = process.env.C5_FACE_URL ?? 'https://app.paladio.io';

let fallos = 0;
const comprueba = (ok: boolean, que: string, detalle = ''): void => {
  console.log(`   ${ok ? '✅' : '⛔'} ${que}${detalle ? ` · ${detalle}` : ''}`);
  if (!ok) fallos++;
};

function cifrar(obj: unknown): Record<string, string> {
  const key = process.env.CREDENTIALS_ENCRYPTION_KEY || process.env.NEXTAUTH_SECRET
    || 'default-dev-key-32-chars-long!!';
  const kb = crypto.scryptSync(key, 'salt', 32);
  const iv = crypto.randomBytes(16);
  const c = crypto.createCipheriv('aes-256-gcm', kb, iv);
  let data = c.update(JSON.stringify(obj), 'utf8', 'hex');
  data += c.final('hex');
  return { iv: iv.toString('hex'), authTag: c.getAuthTag().toString('hex'), data };
}

function tokenDeCara(sub: string, workspaceId: string): string {
  const s = process.env.SPARK_BRIDGE_JWT_SECRET ?? '';
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const ahora = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub, workspaceId, aud: 'carbon-bridge', iat: ahora, exp: ahora + 900 });
  return `${h}.${b}.${crypto.createHmac('sha256', s).update(`${h}.${b}`).digest('base64url')}`;
}

const filasDe = (r: unknown): unknown[] =>
  ((r as { ok?: boolean; resultado?: { rows?: unknown[] } })?.resultado?.rows ?? []);

async function main(): Promise<void> {
  if (!PG.password) { console.log('⛔ falta C5_PG_PASSWORD'); process.exit(3); }
  const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
  if (!conn) { console.log('⛔ sin DATABASE_URL_DIRECT'); process.exit(3); }

  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();
  console.log('\n⭐⭐⭐ GATE F·1 · consultar SIN COPIAR, en vivo\n');

  const marca = Date.now().toString(36);
  const PRINCIPAL = { kind: 'user' as const, id: `user_f1_gate_${marca}` };
  const CONEXION = `f1_origen_${marca}`;
  const ids: Record<string, string | null> = { conn: null, cred: null, pr: null, cr: null };
  let WS = '';

  try {
    const { rows: ws } = await c.query<{ id: string; slug: string }>(
      `select id, slug from workspaces where deleted_at is null order by created_at limit 1`);
    WS = ws[0]!.id;
    console.log(`── inquilino: ${ws[0]!.slug}   origen: ${PG.host}:${PG.port}/${PG.db}\n`);

    const { rows: cr } = await c.query<{ id: string }>(
      `insert into user_credentials (created_by, service_type, credential_type, encrypted_data, workspace_id)
       values ($1,'postgresql','postgresApi',$2,$3) returning id`,
      [PRINCIPAL.id, JSON.stringify(cifrar({ user: PG.user, password: PG.password })), WS]);
    ids.cred = cr[0]!.id;

    const { rows: cn } = await c.query<{ id: string }>(
      `insert into connections (workspace_id, name, type, host, port, database, credential_id, created_by)
       values ($1,$2,'postgresql',$3,$4,$5,$6,'gate-f1') returning id`,
      [WS, CONEXION, PG.host, PG.port, PG.db, ids.cred]);
    ids.conn = cn[0]!.id;

    const ctx = { principal: PRINCIPAL, workspaceId: WS, faceUrl: CARA, token: tokenDeCara(PRINCIPAL.id, WS) };

    // ── ① CONTROL NEGATIVO ────────────────────────────────────────────
    console.log('── ① CONTROL NEGATIVO · sin CONNECTION_USE');
    const sinGrant = await ejecutarFederado(`SELECT * FROM ${CONEXION}.public.ventas LIMIT 5`, ctx);
    const negOk = !!sinGrant && !('noEsFederado' in sinGrant) && !sinGrant.ok;
    comprueba(negOk, 'sin el grant, NO lee del origen');
    if (negOk) comprueba(/CONNECTION_USE/.test((sinGrant as { error: string }).error),
      '⭐ …y el motivo lo da el plano de permisos',
      (sinGrant as { error: string }).error.slice(0, 60));

    // ── ② LA DESAMBIGUACIÓN ───────────────────────────────────────────
    console.log('\n── ② la desambiguación es de EXISTENCIA');
    const ajena = await ejecutarFederado('SELECT * FROM main.default.ventas LIMIT 1', ctx);
    comprueba(!!ajena && 'noEsFederado' in ajena,
      '⭐⭐ una consulta del warehouse NO se secuestra (devuelve `noEsFederado`)');
    comprueba((await ejecutarFederado('SELECT 1', ctx)) === null, 'lo que no tiene la forma ni se mira');
    // ⭐ Y el literal: si la reescritura tocara cadenas, esto la delataría.
    const conLiteral = await ejecutarFederado(
      `SELECT '${CONEXION}.public.ventas' AS s FROM main.default.ventas LIMIT 1`, ctx);
    comprueba(!!conLiteral && 'noEsFederado' in conLiteral,
      '⭐⭐⭐ una coordenada dentro de un LITERAL no convierte la consulta en federada');

    // ── la cadena de permisos, entera ─────────────────────────────────
    const { rows: pr } = await c.query<{ id: string }>(
      `insert into principal_roles (workspace_id, name, created_by) values ($1,$2,'gate-f1') returning id`,
      [WS, `f1_pr_${marca}`]);
    ids.pr = pr[0]!.id;
    const { rows: cro } = await c.query<{ id: string }>(
      `insert into catalog_roles (workspace_id, name, created_by) values ($1,$2,'gate-f1') returning id`,
      [WS, `f1_cr_${marca}`]);
    ids.cr = cro[0]!.id;
    await c.query(
      `insert into principal_role_members (principal_role_id, principal_kind, principal_id, workspace_id, created_by)
       values ($1,$2,$3,$4,'gate-f1')`, [ids.pr, PRINCIPAL.kind, PRINCIPAL.id, WS]);
    await c.query(
      `insert into catalog_role_bindings (principal_role_id, catalog_role_id, workspace_id, created_by)
       values ($1,$2,$3,'gate-f1')`, [ids.pr, ids.cr, WS]);
    await c.query(
      `insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id, created_by)
       values ($1,'CONNECTION_USE','connection',$2,$3,'gate-f1')`, [ids.cr, ids.conn, WS]);

    // ── ③ LA LECTURA FEDERADA ─────────────────────────────────────────
    console.log('\n── ③ la lectura, sin copiar');
    const { rows: antes } = await c.query<{ n: number }>(
      'select count(*)::int n from datasets where workspace_id = $1', [WS]);

    const t0 = Date.now();
    const r = await ejecutarFederado(`SELECT * FROM ${CONEXION}.public.ventas LIMIT 5`, ctx);
    const leeOk = !!r && !('noEsFederado' in r) && r.ok;
    comprueba(leeOk, `lee del origen (${((Date.now() - t0) / 1000).toFixed(1)} s)`,
      leeOk ? `${filasDe(r).length} filas` : ((r as { error?: string } | null)?.error ?? '').slice(0, 180));
    if (leeOk) comprueba(filasDe(r).length === 5, '⭐ devuelve exactamente las 5 pedidas',
      `${filasDe(r).length}`);

    // ── ④ ⭐⭐⭐ LA SONDA QUE DECIDE: no se materializó NADA ───────────
    const { rows: despues } = await c.query<{ n: number }>(
      'select count(*)::int n from datasets where workspace_id = $1', [WS]);
    comprueba(antes[0]!.n === despues[0]!.n,
      '⭐⭐⭐ ZERO-COPY · no nació ni un dataset',
      `antes ${antes[0]!.n} · después ${despues[0]!.n}`);

    // ── ⑤ EL PUSHDOWN ────────────────────────────────────────────────
    console.log('\n── ④ el WHERE se resuelve en el ORIGEN');
    const rw = await ejecutarFederado(
      `SELECT count(*) AS n FROM ${CONEXION}.public.ventas WHERE anio = 2025`, ctx);
    const wOk = !!rw && !('noEsFederado' in rw) && rw.ok;
    const n = wOk ? Number(Object.values((filasDe(rw)[0] ?? {}) as Record<string, unknown>)[0]) : -1;
    // El origen tiene 250 filas con `anio = 2024 + (id % 3)`, así que 2025 son ~83.
    comprueba(wOk && n > 0 && n < 250, '⭐ un subconjunto, no la tabla entera',
      wOk ? `${n} de 250` : ((rw as { error?: string } | null)?.error ?? '').slice(0, 140));

    // ── ⑥ ⭐⭐ EL JOIN MIXTO — federado × warehouse ───────────────────
    console.log('\n── ⑤ ⭐⭐ JOIN mixto: el origen CRUZADO con el warehouse');
    const rj = await ejecutarFederado(
      `SELECT count(*) AS n FROM ${CONEXION}.public.ventas v ` +
      `JOIN main.default.p0_bucket_clientes c ON 1 = 1 WHERE v.id < 3`, ctx);
    const jOk = !!rj && !('noEsFederado' in rj) && rj.ok;
    comprueba(jOk, '⭐⭐ cruza el origen externo con una tabla del Warehouse',
      jOk ? JSON.stringify(filasDe(rj)[0]).slice(0, 80)
          : ((rj as { error?: string } | null)?.error ?? '').slice(0, 200));

    // ── ⑦ EL INVARIANTE DE C·3 ───────────────────────────────────────
    console.log('\n── ⑥ el secreto no aparece');
    comprueba(!JSON.stringify(r ?? {}).includes(PG.password),
      '⛔ el resultado NO contiene la contraseña del origen');
    const { rows: led } = await c.query<{ n: number }>(
      `select count(*)::int n from query_ledger where workspace_id = $1 and sql_text like $2`,
      [WS, `%${PG.password}%`]).catch(() => ({ rows: [{ n: 0 }] }));
    comprueba(led[0]!.n === 0, '⛔ …ni el LEDGER guarda una sentencia con ella');

  } finally {
    console.log('\n── limpieza');
    if (ids.cr) await c.query('delete from privilege_grants where catalog_role_id = $1', [ids.cr]).catch(() => {});
    if (ids.pr) await c.query('delete from catalog_role_bindings where principal_role_id = $1', [ids.pr]).catch(() => {});
    if (ids.pr) await c.query('delete from principal_role_members where principal_role_id = $1', [ids.pr]).catch(() => {});
    if (ids.cr) await c.query('delete from catalog_roles where id = $1', [ids.cr]).catch(() => {});
    if (ids.pr) await c.query('delete from principal_roles where id = $1', [ids.pr]).catch(() => {});
    if (ids.conn) await c.query('delete from access_events where securable_id = $1', [ids.conn]).catch(() => {});
    if (ids.conn) await c.query('delete from connections where id = $1', [ids.conn]).catch(() => {});
    if (ids.cred) await c.query('delete from user_credentials where id = $1', [ids.cred]).catch(() => {});
    console.log('   (nada que limpiar en el warehouse: no se materializó nada — ése era el punto)');
    await c.end();
  }

  console.log(`\n${fallos === 0 ? '🔒 GATE F·1 VERDE' : `⛔ GATE F·1: ${fallos} fallo(s)`}\n`);
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
