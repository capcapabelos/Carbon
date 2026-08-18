#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ GATE C·4 · LA INTROSPECCIÓN — contra un Postgres REAL.
//
//   docker run -d --name pg-c4 -e POSTGRES_PASSWORD=c4secret -e POSTGRES_DB=ventas \
//     -p 55433:5432 postgres:16
//   npx dotenv -e .env.local -- npx tsx scripts/ingesta/c4-gate-introspeccion.ts
//
// El approach pide: «devuelve el censo real de un Postgres de prueba **y** deniega sin
// `USE CONNECTION`. Que devuelva algo no basta: tiene que negarse cuando toca».
//
// Y una tercera cosa que no está en el approach y sí en el diseño:
//
//   ⭐⭐ **`SHOW TABLES IN <schema>` del WAREHOUSE tiene que seguir funcionando.**
//
// Esas formas son ambiguas y la desambiguación es de EXISTENCIA, no sintáctica. Si el
// carril de conexiones se quedara con ellas, le quitaría al catálogo una gramática que
// ya era suya — y el fallo aparecería lejos, en una pantalla que dejó de listar tablas.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import crypto from 'crypto';
import { ejecutarIntrospeccion } from '../../lib/governance/connection-sql-executor';

const ORIGEN = {
  host: process.env.C4_HOST ?? 'localhost',
  port: Number(process.env.C4_PORT ?? 55433),
  database: process.env.C4_DB ?? 'ventas',
  user: process.env.C4_USER ?? 'postgres',
  password: process.env.C4_PASSWORD ?? 'c4secret',
};

let fallos = 0;
const comprueba = (ok: boolean, que: string, detalle = ''): void => {
  console.log(`   ${ok ? '✅' : '⛔'} ${que}${detalle ? ` · ${detalle}` : ''}`);
  if (!ok) fallos++;
};

function cifrar(obj: unknown): Record<string, string> {
  const key = process.env.CREDENTIALS_ENCRYPTION_KEY || process.env.NEXTAUTH_SECRET
    || 'default-dev-key-32-chars-long!!';
  const keyBuffer = crypto.scryptSync(key, 'salt', 32);
  const iv = crypto.randomBytes(16);
  const c = crypto.createCipheriv('aes-256-gcm', keyBuffer, iv);
  let data = c.update(JSON.stringify(obj), 'utf8', 'hex');
  data += c.final('hex');
  return { iv: iv.toString('hex'), authTag: c.getAuthTag().toString('hex'), data };
}

/** El token de la cara que viaja en las opciones de la vista — el mismo contrato que
 *  firma el puente. Igual que en `f1-gate-federacion.ts`. */
function tokenDeCara(sub: string, workspaceId: string): string {
  const s = process.env.SPARK_BRIDGE_JWT_SECRET ?? '';
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const ahora = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub, workspaceId, aud: 'carbon-bridge', iat: ahora, exp: ahora + 900 });
  return `${h}.${b}.${crypto.createHmac('sha256', s).update(`${h}.${b}`).digest('base64url')}`;
}

async function main(): Promise<void> {
  const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
  if (!conn) { console.log('⛔ sin DATABASE_URL_DIRECT'); process.exit(3); }

  // Sin origen no se mide: un gate que "pasa" porque el origen no responde no distingue.
  const sonda = new Client({ ...ORIGEN, connectionTimeoutMillis: 5000, ssl: false });
  try { await sonda.connect(); await sonda.end(); }
  catch (e) {
    console.log(`\n⛔ el Postgres de prueba no responde en ${ORIGEN.host}:${ORIGEN.port} — ${(e as Error).message.slice(0, 80)}`);
    console.log('   Levántalo:  docker run -d --name pg-c4 -e POSTGRES_PASSWORD=c4secret -e POSTGRES_DB=ventas -p 55433:5432 postgres:16\n');
    process.exit(3);
  }

  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();
  console.log('\n⭐⭐ GATE C·4 · la introspección, contra un Postgres real\n');

  const marca = Date.now().toString(36);
  const PRINCIPAL = { kind: 'user' as const, id: `user_c4_${marca}` };
  const NOMBRE = `c4_origen_${marca}`;
  const ids: Record<string, string | null> = { conn: null, cred: null, pr: null, cr: null };
  let WS = '';

  try {
    const { rows: ws } = await c.query<{ id: string; slug: string }>(
      `select id, slug from workspaces where deleted_at is null order by created_at limit 1`);
    WS = ws[0]!.id;
    console.log(`── inquilino: ${ws[0]!.slug}  ·  origen: ${ORIGEN.host}:${ORIGEN.port}/${ORIGEN.database}\n`);

    const { rows: cr } = await c.query<{ id: string }>(
      `insert into user_credentials (created_by, service_type, credential_type, encrypted_data, workspace_id)
       values ($1,'postgresql','postgresApi',$2,$3) returning id`,
      [PRINCIPAL.id, JSON.stringify(cifrar({ user: ORIGEN.user, password: ORIGEN.password })), WS]);
    ids.cred = cr[0]!.id;
    const { rows: cn } = await c.query<{ id: string }>(
      `insert into connections (workspace_id, name, type, host, port, database, credential_id, created_by)
       values ($1,$2,'postgresql',$3,$4,$5,$6,'gate-c4') returning id`,
      [WS, NOMBRE, ORIGEN.host, ORIGEN.port, ORIGEN.database, ids.cred]);
    ids.conn = cn[0]!.id;

    // ⚠️ O·2 (2026-08-17) · La introspección ya NO se conecta al origen desde la puerta:
    // le pide el catálogo AL MOTOR con la misma vista JDBC que la copia. ⇒ este gate
    // necesita ahora el puente **y un origen que el clúster alcance**, así que un
    // `docker run` en `localhost` ya no le sirve: para el motor, `localhost` es su propio
    // pod. Su cobertura viva está en `o1-inventario-operaciones.ts`, que lo mide contra el
    // origen de verdad. Se deja porque sus controles —el negativo y el de
    // desambiguación— siguen siendo los correctos si alguien le da un origen alcanzable.
    const pedir = (sql: string) => ejecutarIntrospeccion(sql, {
      principal: PRINCIPAL, workspaceId: WS,
      faceUrl: process.env.C5_FACE_URL ?? 'https://app.paladio.io',
      token: tokenDeCara(PRINCIPAL.id, WS),
    });

    // ── ① ⛔ CONTROL NEGATIVO ───────────────────────────────────────
    const sinGrant = await pedir(`SHOW SCHEMAS IN ${NOMBRE}`);
    const negado = sinGrant !== null && !('noEsConexion' in sinGrant) && !sinGrant.ok;
    comprueba(negado, '⛔ CONTROL NEGATIVO · sin CONNECTION_USE, NO lista nada');
    if (negado) {
      comprueba(/CONNECTION_USE/.test((sinGrant as { error?: string }).error ?? ''),
        '⭐ …y el motivo es del PLANO DE PERMISOS, no del driver');
    }

    // ── ② la cadena, para que el positivo signifique algo ───────────
    const { rows: pr } = await c.query<{ id: string }>(
      `insert into principal_roles (workspace_id, name, created_by) values ($1,$2,'gate-c4') returning id`,
      [WS, `c4_pr_${marca}`]);
    ids.pr = pr[0]!.id;
    const { rows: cro } = await c.query<{ id: string }>(
      `insert into catalog_roles (workspace_id, name, created_by) values ($1,$2,'gate-c4') returning id`,
      [WS, `c4_cr_${marca}`]);
    ids.cr = cro[0]!.id;
    await c.query(`insert into principal_role_members (principal_role_id, principal_kind, principal_id, workspace_id, created_by)
       values ($1,$2,$3,$4,'gate-c4')`, [ids.pr, PRINCIPAL.kind, PRINCIPAL.id, WS]);
    await c.query(`insert into catalog_role_bindings (principal_role_id, catalog_role_id, workspace_id, created_by)
       values ($1,$2,$3,'gate-c4')`, [ids.pr, ids.cr, WS]);
    await c.query(`insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id, created_by)
       values ($1,'CONNECTION_USE','connection',$2,$3,'gate-c4')`, [ids.cr, ids.conn, WS]);

    // ── ③ el censo REAL ─────────────────────────────────────────────
    const esquemas = await pedir(`SHOW SCHEMAS IN ${NOMBRE}`);
    const okE = esquemas !== null && !('noEsConexion' in esquemas) && esquemas.ok;
    const nombres = okE ? (esquemas.filas ?? []).map((f) => String(f.schema)) : [];
    comprueba(okE && nombres.includes('comercial'),
      'lista los esquemas REALES del origen', nombres.join(', ') || (esquemas as { error?: string })?.error?.slice(0, 60));
    comprueba(okE && !nombres.some((n) => n.startsWith('pg_') || n === 'information_schema'),
      '⭐ y NO enseña las tripas de Postgres — lo que interesa es lo que puso el cliente');

    const tablas = await pedir(`SHOW TABLES IN ${NOMBRE}.comercial`);
    const okT = tablas !== null && !('noEsConexion' in tablas) && tablas.ok;
    const t = okT ? (tablas.filas ?? []).map((f) => String(f.table)).sort() : [];
    comprueba(okT && t.includes('pedidos') && t.includes('clientes'),
      'lista las tablas REALES de un esquema', t.join(', '));

    // ── ④ ⭐⭐ lo que NO puede romperse ──────────────────────────────
    // ⭐⭐ Las DOS formas que el catálogo tiene que conservar, y fallan distinto:
    //   · `SHOW TABLES IN main` — un solo segmento: ni siquiera tiene la forma (`null`);
    //   · `SHOW TABLES IN main.default` — SÍ tiene la forma, y sólo la EXISTENCIA lo
    //     salva. Éste es el que de verdad prueba la desambiguación.
    const unSegmento = await pedir('SHOW TABLES IN main');
    comprueba(unSegmento === null,
      '⭐ `SHOW TABLES IN main` ni siquiera tiene la forma — sigue al catálogo');

    const dosSegmentos = await pedir('SHOW TABLES IN main.default');
    comprueba(dosSegmentos !== null && 'noEsConexion' in dosSegmentos,
      '⭐⭐ `SHOW TABLES IN main.default` TIENE la forma pero NO es conexión — sigue al catálogo',
      'la desambiguación es de EXISTENCIA, no sintáctica');

    const noEsForma = await pedir('SELECT * FROM t');
    comprueba(noEsForma === null, '⛔ y una query normal ni siquiera tiene la forma');

    // ── ⑤ el secreto, otra vez ──────────────────────────────────────
    const serializado = JSON.stringify({ esquemas, tablas });
    comprueba(!serializado.includes(ORIGEN.password),
      '⛔ el resultado no contiene la contraseña del origen');
  } finally {
    if (ids.cr) await c.query('delete from privilege_grants where catalog_role_id = $1', [ids.cr]).catch(() => {});
    if (ids.pr) await c.query('delete from catalog_role_bindings where principal_role_id = $1', [ids.pr]).catch(() => {});
    if (ids.pr) await c.query('delete from principal_role_members where principal_role_id = $1', [ids.pr]).catch(() => {});
    if (ids.cr) await c.query('delete from catalog_roles where id = $1', [ids.cr]).catch(() => {});
    if (ids.pr) await c.query('delete from principal_roles where id = $1', [ids.pr]).catch(() => {});
    if (ids.conn) await c.query('delete from access_events where securable_id = $1', [ids.conn]).catch(() => {});
    if (ids.conn) await c.query('delete from connections where id = $1', [ids.conn]).catch(() => {});
    if (ids.cred) await c.query('delete from user_credentials where id = $1', [ids.cred]).catch(() => {});
    const { rows } = await c.query('select count(*)::int n from connections');
    console.log(`\n── limpieza · conexiones que quedan: ${rows[0]!.n}`);
    await c.end();
  }

  console.log(`\n${fallos === 0 ? '🔒 GATE C·4 VERDE' : `⛔ GATE C·4: ${fallos} fallo(s)`}\n`);
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
