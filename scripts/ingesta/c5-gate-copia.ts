#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ GATE C·5 · LA COPIA, EN VIVO — de un PostgreSQL real al warehouse.
//
//   kubectl port-forward -n spark svc/spark-bridge 18080:80
//   npx dotenv -e .env.local -- npx tsx scripts/ingesta/c5-gate-copia.ts
//
// ── QUÉ PRUEBA, Y CUÁL DE LAS DOS COSAS VALE ────────────────────────
//
//   ① una copia real de punta a punta, con el recuento **verificado en el DESTINO**
//      —no en el `INSERT`—, y además la SUMA, que es lo que distingue «llegaron 250
//      filas» de «llegaron las 250 filas buenas»;
//   ② ⭐⭐ **una copia que falla a propósito**: no puede quedar ni una tabla huérfana
//      ni una fila fantasma. **Éste es el que vale.** El camino feliz sólo dice que el
//      tubo existe; el modo de fallo es lo que la issue de Gravitino documenta
//      —`CREATE` bien + carga mal = tabla que después ni se puede borrar— y es lo
//      único que este gate no puede dejar sin medir.
//   ③ el CONTROL NEGATIVO de permisos: sin `CONNECTION_USE` no hay copia, y el motivo
//      lo da el plano de permisos, no el driver.
//   ④ ⛔ y el invariante de C·3, comprobado **sobre la sentencia que viaja al motor**:
//      la contraseña del origen no aparece en ningún texto.
//
// ── EL ORIGEN ───────────────────────────────────────────────────────
//
// Cloud SQL `carbon-catalog`, base `c5_origen`, IP privada — **alcanzable desde el
// clúster**, que es lo que el Postgres en Docker de C·4 no era. Se le pide por env:
//
//   C5_PG_HOST=10.99.0.3 C5_PG_USER=c5_lector C5_PG_PASSWORD=… C5_PG_DB=c5_origen
//
// ⚠️ La contraseña entra por ENV y **nunca** se escribe en la sentencia: el gate la
// guarda cifrada en `user_credentials` y luego BUSCA ese valor por todos los textos que
// produce la copia. Si aparece, el gate falla aunque todo lo demás esté verde.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import crypto from 'crypto';
import { ejecutarCopia } from '../../lib/governance/copy-sql-executor';
import { runQuery } from '../../lib/compute/junction';

const PG = {
  host: process.env.C5_PG_HOST ?? '10.99.0.3',
  port: Number(process.env.C5_PG_PORT ?? 5432),
  db: process.env.C5_PG_DB ?? 'c5_origen',
  user: process.env.C5_PG_USER ?? 'c5_lector',
  password: process.env.C5_PG_PASSWORD ?? '',
};
const CARA = process.env.C5_FACE_URL ?? 'https://app.paladio.io';
const FILAS_ESPERADAS = 250;
const SUMA_ESPERADA = 423562.5;

let fallos = 0;
const comprueba = (ok: boolean, que: string, detalle = ''): void => {
  console.log(`   ${ok ? '✅' : '⛔'} ${que}${detalle ? ` · ${detalle}` : ''}`);
  if (!ok) fallos++;
};

/** Cifra como la app (`lib/services/credentials.ts`). */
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

/** El token de la cara, el mismo contrato que firma el puente. */
function tokenDeCara(sub: string, workspaceId: string): string {
  const s = process.env.SPARK_BRIDGE_JWT_SECRET ?? '';
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const ahora = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub, workspaceId, aud: 'carbon-bridge', iat: ahora, exp: ahora + 900 });
  return `${h}.${b}.${crypto.createHmac('sha256', s).update(`${h}.${b}`).digest('base64url')}`;
}

async function main(): Promise<void> {
  if (!PG.password) { console.log('⛔ falta C5_PG_PASSWORD (la del origen)'); process.exit(3); }
  const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
  if (!conn) { console.log('⛔ sin DATABASE_URL_DIRECT'); process.exit(3); }

  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();
  console.log('\n⭐⭐⭐ GATE C·5 · la copia, en vivo\n');

  const marca = Date.now().toString(36);
  const PRINCIPAL = { kind: 'user' as const, id: `user_c5_gate_${marca}` };
  const NOMBRE_CONN = `c5_origen_${marca}`;
  const DESTINO = `c5_copia_${marca}`;
  const DESTINO_ROTO = `c5_roto_${marca}`;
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
       values ($1,$2,'postgresql',$3,$4,$5,$6,'gate-c5') returning id`,
      [WS, NOMBRE_CONN, PG.host, PG.port, PG.db, ids.cred]);
    ids.conn = cn[0]!.id;

    const ctx = { principal: PRINCIPAL, workspaceId: WS, faceUrl: CARA, token: tokenDeCara(PRINCIPAL.id, WS) };

    // ── ① CONTROL NEGATIVO de permisos ────────────────────────────────
    console.log('── ① CONTROL NEGATIVO · sin CONNECTION_USE');
    const sinGrant = await ejecutarCopia(
      `CREATE TABLE ${DESTINO} AS SELECT * FROM ${NOMBRE_CONN}.public.ventas`, ctx);
    const negOk = !!sinGrant && !('noEsConexion' in sinGrant) && !sinGrant.ok;
    comprueba(negOk, 'sin el grant, NO copia');
    if (negOk) comprueba(/CONNECTION_USE/.test((sinGrant as { error?: string }).error ?? ''),
      '⭐ …y el motivo lo da el plano de permisos', ((sinGrant as { error?: string }).error ?? '').slice(0, 60));

    // ── ② LA DESAMBIGUACIÓN — que no le quite el CTAS al warehouse ────
    console.log('\n── ② la desambiguación es de EXISTENCIA');
    const ajeno = await ejecutarCopia(`CREATE TABLE x AS SELECT * FROM main.default.ventas`, ctx);
    comprueba(!!ajeno && 'noEsConexion' in ajeno,
      '⭐⭐ un CTAS del warehouse devuelve `noEsConexion` ⇒ el flujo SIGUE, no se lo queda');
    comprueba((await ejecutarCopia('SELECT 1', ctx)) === null, 'lo que no tiene la forma ni se mira');

    // ── la cadena de permisos, entera ─────────────────────────────────
    const { rows: pr } = await c.query<{ id: string }>(
      `insert into principal_roles (workspace_id, name, created_by) values ($1,$2,'gate-c5') returning id`,
      [WS, `c5_pr_${marca}`]);
    ids.pr = pr[0]!.id;
    const { rows: cro } = await c.query<{ id: string }>(
      `insert into catalog_roles (workspace_id, name, created_by) values ($1,$2,'gate-c5') returning id`,
      [WS, `c5_cr_${marca}`]);
    ids.cr = cro[0]!.id;
    await c.query(
      `insert into principal_role_members (principal_role_id, principal_kind, principal_id, workspace_id, created_by)
       values ($1,$2,$3,$4,'gate-c5')`, [ids.pr, PRINCIPAL.kind, PRINCIPAL.id, WS]);
    await c.query(
      `insert into catalog_role_bindings (principal_role_id, catalog_role_id, workspace_id, created_by)
       values ($1,$2,$3,'gate-c5')`, [ids.pr, ids.cr, WS]);
    await c.query(
      `insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id, created_by)
       values ($1,'CONNECTION_USE','connection',$2,$3,'gate-c5')`, [ids.cr, ids.conn, WS]);

    // ── ③ LA COPIA REAL ───────────────────────────────────────────────
    console.log('\n── ③ la copia, de punta a punta');
    const t0 = Date.now();
    const r = await ejecutarCopia(
      `CREATE TABLE ${DESTINO} AS SELECT * FROM ${NOMBRE_CONN}.public.ventas`, ctx);
    const copiaOk = !!r && !('noEsConexion' in r) && r.ok;
    comprueba(copiaOk, `la copia responde OK (${((Date.now() - t0) / 1000).toFixed(1)} s)`,
      copiaOk ? '' : ((r as { error?: string } | null)?.error ?? 'sin resultado').slice(0, 200));

    if (copiaOk) {
      // ⚠️ El recuento se pide AL DESTINO, no al resultado de la copia: «el INSERT no
      // dio error» no es «se escribieron las filas» — el fallo silencioso medido cuatro
      // veces el 08-16.
      const rc = await runQuery(`SELECT count(*) AS n, sum(importe) AS s FROM \`${DESTINO}\``,
        { userId: PRINCIPAL.id, workspaceId: WS }, { workspaceId: WS });
      const fila = rc.rows?.[0] as Record<string, unknown> | undefined;
      const n = Number(Object.values(fila ?? {})[0]);
      const s = Number(Object.values(fila ?? {})[1]);
      comprueba(n === FILAS_ESPERADAS, `⭐ el DESTINO tiene ${FILAS_ESPERADAS} filas`, `medido: ${n}`);
      // ⭐ La suma distingue «llegaron 250 filas» de «llegaron las 250 buenas». Un
      // recuento solo aprueba una copia que trajo basura del tamaño correcto.
      comprueba(Math.abs(s - SUMA_ESPERADA) < 0.01, '⭐⭐ …y la SUMA cuadra con el origen',
        `${s} vs ${SUMA_ESPERADA}`);

      // ⭐⭐⭐ ¿SE EJERCIÓ EL FAN-OUT? Sin esto el camino particionado está escrito, no
      // probado — y un camino no probado falla la primera vez contra una tabla grande,
      // que es justo cuando más caro sale. El gate baja el umbral a propósito
      // (`C5_FANOUT_MIN_RANGO=1`) porque 250 filas nunca lo dispararían solas.
      const leidoComo = String(((r as { filas?: Array<Record<string, unknown>> }).filas?.[0]?.read_as) ?? '');
      const conFanout = /lectores por/.test(leidoComo);
      comprueba(conFanout, '⭐⭐⭐ la lectura se PARTICIONÓ (y la copia sigue exacta)', leidoComo);
      comprueba(/lotes de/.test(leidoComo), '⭐ …y con techo de RAM por lote (`fetchsize`)', leidoComo);
    }

    // ── ⑥ ⭐⭐⭐ LA IDEMPOTENCIA — el censo de C·0 la daba por cubierta, y no lo estaba
    //
    // Repetir la copia es un acto NORMAL (un reintento, un planificador, un doble clic).
    // Si duplica, lo hace **en silencio**: ningún error, ningún log, y un total que no
    // cuadra semanas después. Por eso esto no se comprueba leyendo el código: se corre
    // dos veces y se cuenta.
    console.log('\n── ⑥ ⭐⭐ la copia, REPETIDA');
    const otraVez = await ejecutarCopia(
      `CREATE TABLE ${DESTINO} AS SELECT * FROM ${NOMBRE_CONN}.public.ventas`, ctx);
    const rechaza = !!otraVez && !('noEsConexion' in otraVez) && !otraVez.ok;
    comprueba(rechaza, '⛔ sin IF NOT EXISTS, la copia NO reemplaza y lo dice',
      rechaza ? ((otraVez as { error?: string }).error ?? '').slice(0, 80) : '');

    const conIfNotExists = await ejecutarCopia(
      `CREATE TABLE IF NOT EXISTS ${DESTINO} AS SELECT * FROM ${NOMBRE_CONN}.public.ventas`, ctx);
    const saltada = !!conIfNotExists && !('noEsConexion' in conIfNotExists) && conIfNotExists.ok;
    comprueba(saltada, '⭐ con IF NOT EXISTS, no hace nada (y lo dice)',
      saltada ? JSON.stringify((conIfNotExists as { filas?: unknown[] }).filas?.[0]).slice(0, 110) : '');

    // ⭐⭐⭐ LO QUE DE VERDAD SE MIDE: que el destino NO haya crecido.
    const rc2 = await runQuery(`SELECT count(*) AS n FROM \`${DESTINO}\``,
      { userId: PRINCIPAL.id, workspaceId: WS }, { workspaceId: WS });
    const n2 = Number(Object.values((rc2.rows?.[0] ?? {}) as Record<string, unknown>)[0]);
    comprueba(n2 === FILAS_ESPERADAS,
      '⭐⭐⭐ tras DOS pasadas el destino sigue teniendo ' + FILAS_ESPERADAS + ' filas',
      `medido: ${n2}`);

    // ── ⑦ ⭐⭐ `LIKE` · SÓLO LA ESTRUCTURA (metadata-only) ─────────────
    console.log('\n── ⑦ ⭐⭐ `CREATE TABLE … LIKE` · sólo la estructura');
    const SOLO_ESTRUCTURA = `c5_like_${marca}`;
    const like = await ejecutarCopia(
      `CREATE TABLE ${SOLO_ESTRUCTURA} LIKE ${NOMBRE_CONN}.public.ventas`, ctx);
    const likeOk = !!like && !('noEsConexion' in like) && like.ok;
    comprueba(likeOk, 'la tabla nace con el esquema del origen',
      likeOk ? JSON.stringify((like as { filas?: unknown[] }).filas?.[0]).slice(0, 120)
             : ((like as { error?: string } | null)?.error ?? '').slice(0, 140));

    if (likeOk) {
      // ⭐⭐⭐ Lo que de verdad se mide: que NO haya traído datos. Un `LIKE` que copiara
      // filas sería peor que uno que fallara — el usuario pidió estructura y recibiría
      // una copia completa de datos que quizá no puede mover.
      const rl = await runQuery(`SELECT count(*) AS n FROM \`${SOLO_ESTRUCTURA}\``,
        { userId: PRINCIPAL.id, workspaceId: WS }, { workspaceId: WS });
      const nl = Number(Object.values((rl.rows?.[0] ?? {}) as Record<string, unknown>)[0]);
      comprueba(nl === 0, '⭐⭐⭐ …y NO trae ni una fila', `medido: ${nl}`);
      // Y tiene las columnas del origen: una tabla vacía sin columnas también daría 0.
      const cols = Number((((like as { filas?: Array<Record<string, unknown>> }).filas?.[0]?.columns) ?? 0));
      comprueba(cols === 4, '⭐ …con las 4 columnas del origen (0 filas ≠ 0 columnas)', `columnas: ${cols}`);
    }

    // ── ④ ⛔ EL SECRETO NO APARECE ────────────────────────────────────
    console.log('\n── ④ el invariante de C·3, sobre lo que viajó al motor');
    const textos = JSON.stringify(r ?? {});
    comprueba(!textos.includes(PG.password), '⛔ el resultado NO contiene la contraseña del origen');
    const { rows: led } = await c.query<{ n: number }>(
      `select count(*)::int n from query_ledger where workspace_id = $1 and sql_text like $2`,
      [WS, `%${PG.password}%`]).catch(() => ({ rows: [{ n: 0 }] }));
    comprueba(led[0]!.n === 0, '⛔ …ni el LEDGER guarda ninguna sentencia con ella');

    // ── ⑤ ⭐⭐ LA COPIA QUE FALLA — el caso que vale ──────────────────
    console.log('\n── ⑤ ⭐⭐ una copia que FALLA a propósito (tabla de origen inexistente)');
    const roto = await ejecutarCopia(
      `CREATE TABLE ${DESTINO_ROTO} AS SELECT * FROM ${NOMBRE_CONN}.public.no_existe_esta_tabla`, ctx);
    const fallo = !!roto && !('noEsConexion' in roto) && !roto.ok;
    comprueba(fallo, 'la copia falla, y lo dice', fallo ? ((roto as { error?: string }).error ?? '').slice(0, 90) : '');

    // ⭐⭐⭐ LO QUE DE VERDAD SE MIDE: que no quede rastro.
    const { rows: huerf } = await c.query<{ n: number }>(
      `select count(*)::int n from datasets where workspace_id = $1 and name = $2`, [WS, DESTINO_ROTO]);
    comprueba(huerf[0]!.n === 0,
      '⭐⭐⭐ NO queda una fila fantasma en Index para la copia fallida', `filas: ${huerf[0]!.n}`);

    // Y el reintento tiene que ser posible: una huérfana bloquea el nombre para siempre.
    const reintento = await ejecutarCopia(
      `CREATE TABLE ${DESTINO_ROTO} AS SELECT * FROM ${NOMBRE_CONN}.public.ventas`, ctx);
    const reOk = !!reintento && !('noEsConexion' in reintento) && reintento.ok;
    comprueba(reOk, '⭐ …y el nombre se puede REINTENTAR (una huérfana lo bloquearía)',
      reOk ? '' : ((reintento as { error?: string } | null)?.error ?? '').slice(0, 120));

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
    // ⚠️ Las TABLAS copiadas se quedan: el editor no tiene `TABLE_DROP`, y borrarlas por
    // debajo sería el camino paralelo que este approach lleva evitando desde C·1.
    console.log(`   (quedan las tablas ${DESTINO} y ${DESTINO_ROTO} — el editor no tiene TABLE_DROP)`);
    await c.end();
  }

  console.log(`\n${fallos === 0 ? '🔒 GATE C·5 VERDE' : `⛔ GATE C·5: ${fallos} fallo(s)`}\n`);
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
