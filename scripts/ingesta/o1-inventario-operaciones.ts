#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ GATE O·1 · EL INVENTARIO DE OPERACIONES SOBRE ORÍGENES
//
//   kubectl port-forward -n spark svc/spark-bridge 18085:80
//   SPARK_BRIDGE_URL=http://127.0.0.1:18085 C5_PG_PASSWORD=… \
//     npx dotenv -e .env.local -- npx tsx scripts/ingesta/o1-inventario-operaciones.ts
//
// ── QUÉ ES ESTO, Y POR QUÉ NO ES OTRO GATE MÁS ──────────────────────────────
//
// C·5 y F·1 miden **su** operación y la dejan verde. Este mide **la superficie
// entera**: qué se puede hacer hoy con un origen de datos y qué no, una fila por
// operación, con la sentencia que lo demuestra. Su salida no es «verde/rojo»: es un
// INVENTARIO, y una operación que no existe (∅) no es un fallo — es el mapa.
//
// ── ⭐⭐⭐ Y LA PREGUNTA QUE SEPARA ESTO DE UN GATE ─────────────────────────
//
//   **¿lo puede hacer el USUARIO, o sólo el gate?**
//
// Un gate que se autoconcede el grant y se inventa un nombre de conexión limpio mide
// el CARRIL, no el producto. Aquí se miden los dos, y en columnas distintas:
//
//   · CARRIL  — con un origen que monta el propio gate, permisos incluidos;
//   · PRODUCTO — sobre las conexiones que existen de verdad, con el sujeto que las
//     creó y **decidiendo cada una en SU workspace** (la trampa ④ del 08-17: usar el
//     workspace de la primera para todas daba 5 de 6 denegadas, muy convincente y
//     falso).
//
// ── ⛔⛔ LA ASIMETRÍA DE RED QUE ESTE GATE HACE VISIBLE ─────────────────────
//
// `c5_origen` vive en un Cloud SQL de **IP privada**: el clúster lo alcanza, la puerta
// no (y en prod la puerta es Vercel). Así que sobre EL MISMO origen:
//
//   · lo que pasa por el MOTOR (federar, copiar, LIKE) …… funciona
//   · lo que la puerta hace POR SÍ MISMA (C·4, la introspección) …… no
//
// Eso no es un fallo del gate: es el hallazgo ② del 08-17 medido sobre una conexión
// que sirve para todo lo demás. Se mide a propósito, y con el motivo a la vista.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import crypto from 'crypto';
import supabaseAdmin from '../../lib/db/client';
import { ejecutarFederado } from '../../lib/governance/federation-executor';
import { ejecutarCopia } from '../../lib/governance/copy-sql-executor';
import { ejecutarConexion, ejecutarIntrospeccion } from '../../lib/governance/connection-sql-executor';
import { esGramaticaDeConexion, puedeSerIntrospeccion } from '../../lib/governance/connection-sql';
import { puedeSerCopia } from '../../lib/governance/copy-sql';
import { decidePrivilege } from '../../lib/governance/privilege';
import { loadGrantsForPrincipal } from '../../lib/governance/privilege-queries';
import { resolveSecurableChain } from '../../lib/governance/policy-queries';
import type { SecurableRef } from '../../lib/governance/policy';

const PG = {
  host: process.env.C5_PG_HOST ?? '10.99.0.3',
  port: Number(process.env.C5_PG_PORT ?? 5432),
  db: process.env.C5_PG_DB ?? 'c5_origen',
  user: process.env.C5_PG_USER ?? 'c5_lector',
  password: process.env.C5_PG_PASSWORD ?? '',
};
const CARA = process.env.C5_FACE_URL ?? 'https://app.paladio.io';

// ── El inventario: una fila por operación ────────────────────────────────────
type Estado = 'sirve' | 'roto' | 'ausente';
interface Fila { op: string; sentencia: string; estado: Estado; nota: string }
const inventario: Fila[] = [];
const anota = (op: string, sentencia: string, estado: Estado, nota = ''): void => {
  inventario.push({ op, sentencia, estado, nota });
  const icono = estado === 'sirve' ? '✅' : estado === 'roto' ? '⛔' : '∅';
  console.log(`   ${icono} ${op}${nota ? `  ·  ${nota}` : ''}`);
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

const err = (r: unknown): string =>
  String((r as { error?: string } | null)?.error ?? '').slice(0, 130);
const filasDe = (r: unknown): unknown[] =>
  ((r as { resultado?: { rows?: unknown[] } })?.resultado?.rows ?? []);
const ok = (r: unknown): boolean =>
  !!r && !('noEsFederado' in (r as object)) && !('noEsConexion' in (r as object))
  && (r as { ok?: boolean }).ok === true;

async function main(): Promise<void> {
  if (!PG.password) { console.log('⛔ falta C5_PG_PASSWORD'); process.exit(3); }
  const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
  if (!conn) { console.log('⛔ sin DATABASE_URL_DIRECT'); process.exit(3); }

  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();
  console.log('\n⭐⭐⭐ INVENTARIO O·1 · qué se puede hacer hoy con un origen de datos\n');

  const marca = Date.now().toString(36);
  const PRINCIPAL = { kind: 'user' as const, id: `user_o1_${marca}` };
  const CONEXION = `o1_origen_${marca}`;
  const ids: Record<string, string | null> = { conn: null, cred: null, pr: null, cr: null };
  const tablasCreadas: string[] = [];
  let WS = '';

  try {
    const { rows: ws } = await c.query<{ id: string; slug: string }>(
      `select id, slug from workspaces where deleted_at is null order by created_at limit 1`);
    WS = ws[0]!.id;
    console.log(`── inquilino: ${ws[0]!.slug}   origen: ${PG.host}:${PG.port}/${PG.db}\n`);

    // ═════════════════════════════════════════════════════════════════════════
    // PARTE A · EL PRODUCTO — las conexiones que existen DE VERDAD
    //
    // Antes de medir el carril, se mide lo que el usuario tiene delante. Un carril
    // verde sobre un origen que el gate se fabrica no dice nada del producto.
    // ═════════════════════════════════════════════════════════════════════════
    console.log('══ A · EL PRODUCTO · las conexiones que existen hoy\n');

    const { rows: reales } = await c.query<{
      id: string; name: string; workspace_id: string; created_by: string; slug: string;
    }>(`select c.id, c.name, c.workspace_id, c.created_by, w.slug
          from connections c join workspaces w on w.id = c.workspace_id
         where c.deleted_at is null order by c.created_at`);

    // ① ¿son NOMBRABLES? — con el reconocedor real, no con una copia de su regex.
    //
    // ⚠️ LA MEDIDA HONESTA ES «pelado O CITADO», y la primera versión de este gate no lo
    // era: preguntaba sólo por el identificador pelado, daba «1 de 6» y eso se leía como
    // «5 conexiones inservibles». Falso — con comillas se nombran las seis. Lo que el
    // «1 de 6» mide de verdad es **cuántas se pueden escribir SIN comillas**, que es un
    // dato de ergonomía, no de capacidad. Un gate que confunde las dos cosas manda a
    // arreglar lo que no está roto.
    let pelados = 0;
    let nombrables = 0;
    for (const r of reales) {
      if (puedeSerIntrospeccion(`SHOW SCHEMAS IN ${r.name}`)) pelados++;
      if (puedeSerIntrospeccion(`SHOW SCHEMAS IN "${r.name}"`)
        && puedeSerCopia(`CREATE TABLE z AS SELECT * FROM "${r.name}".public.t`)) nombrables++;
    }
    anota(
      'el nombre se puede ESCRIBIR en una sentencia (pelado o citado)',
      'SHOW SCHEMAS IN "<conexión>"  ·  … FROM "<conexión>".<esq>.<tabla>',
      nombrables === reales.length ? 'sirve' : 'roto',
      `${nombrables} de ${reales.length}`);
    anota(
      '…y cuántas se escriben SIN comillas (ergonomía, no capacidad)',
      'SHOW SCHEMAS IN <conexión>',
      pelados === reales.length ? 'sirve' : 'roto',
      `${pelados} de ${reales.length} · las demás EXIGEN comillas ⇒ quien genere SQL ` +
      `por el usuario tiene que citarlas`);

    // ② ¿puede USARLA quien la creó? — cada una decidida en SU workspace (trampa ④).
    let usables = 0;
    const sinPermiso: string[] = [];
    for (const r of reales) {
      const principal = { kind: 'user' as const, id: r.created_by };
      const grants = await loadGrantsForPrincipal(principal, r.workspace_id);
      const chain = await resolveSecurableChain('connection', r.id) as SecurableRef[];
      if (decidePrivilege(chain, grants, 'CONNECTION_USE').allowed) usables++;
      else sinPermiso.push(`${r.name.slice(0, 24)}@${r.slug}`);
    }
    anota(
      'su CREADOR puede usarla (CONNECTION_USE)',
      'decidePrivilege(cadena, grants, CONNECTION_USE)',
      usables === reales.length ? 'sirve' : 'roto',
      `${usables} de ${reales.length}${sinPermiso.length ? ` · sin permiso: ${sinPermiso.slice(0, 3).join(', ')}` : ''}`);

    // ═════════════════════════════════════════════════════════════════════════
    // PARTE B · EL CARRIL — un origen montado por el gate, permisos incluidos
    // ═════════════════════════════════════════════════════════════════════════
    console.log('\n══ B · EL CARRIL · operación por operación, contra el motor vivo\n');

    const { rows: cr } = await c.query<{ id: string }>(
      `insert into user_credentials (created_by, service_type, credential_type, encrypted_data, workspace_id)
       values ($1,'postgresql','postgresApi',$2,$3) returning id`,
      [PRINCIPAL.id, JSON.stringify(cifrar({ user: PG.user, password: PG.password })), WS]);
    ids.cred = cr[0]!.id;

    const ctxPuerta = { principal: PRINCIPAL, workspaceId: WS };
    const ctx = { ...ctxPuerta, faceUrl: CARA, token: tokenDeCara(PRINCIPAL.id, WS) };

    // ── B·1 · CREATE CONNECTION, por SQL ──────────────────────────────────
    // Se le conceden los permisos del acto: crear una conexión exige CONNECTION_CREATE
    // sobre el workspace, y ese privilegio no se hereda de administrar contenido.
    const { rows: pr } = await c.query<{ id: string }>(
      `insert into principal_roles (workspace_id, name, created_by) values ($1,$2,'gate-o1') returning id`,
      [WS, `o1_pr_${marca}`]);
    ids.pr = pr[0]!.id;
    const { rows: cro } = await c.query<{ id: string }>(
      `insert into catalog_roles (workspace_id, name, created_by) values ($1,$2,'gate-o1') returning id`,
      [WS, `o1_cr_${marca}`]);
    ids.cr = cro[0]!.id;
    await c.query(
      `insert into principal_role_members (principal_role_id, principal_kind, principal_id, workspace_id, created_by)
       values ($1,$2,$3,$4,'gate-o1')`, [ids.pr, PRINCIPAL.kind, PRINCIPAL.id, WS]);
    await c.query(
      `insert into catalog_role_bindings (principal_role_id, catalog_role_id, workspace_id, created_by)
       values ($1,$2,$3,'gate-o1')`, [ids.pr, ids.cr, WS]);
    for (const p of ['CONNECTION_CREATE', 'CONNECTION_USE']) {
      await c.query(
        `insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id, created_by)
         values ($1,$2,'workspace',$3,$4,'gate-o1')`, [ids.cr, p, WS, WS]);
    }

    const sentCrear =
      `CREATE CONNECTION ${CONEXION} TYPE POSTGRESQL OPTIONS (` +
      `host '${PG.host}', port '${PG.port}', database '${PG.db}', credential '${ids.cred}')`;
    const rCrear = await ejecutarConexion(sentCrear, ctxPuerta);
    anota('CREATE CONNECTION', sentCrear.replace(ids.cred, '<credential>'),
      rCrear.ok ? 'sirve' : 'roto', rCrear.ok ? 'la conexión nace como securable' : err(rCrear));
    // Se recupera el id para poder limpiarla pase lo que pase.
    const { rows: cn } = await c.query<{ id: string }>(
      `select id from connections where workspace_id = $1 and name = $2`, [WS, CONEXION]);
    ids.conn = cn[0]?.id ?? null;
    if (!ids.conn) { console.log('\n⛔ sin conexión no se puede medir nada más\n'); return; }

    // ── B·2 · SHOW CONNECTIONS ────────────────────────────────────────────
    const rShow = await ejecutarConexion('SHOW CONNECTIONS', ctxPuerta);
    const laVe = (rShow.filas ?? []).some((f) => (f as { name?: string }).name === CONEXION);
    anota('SHOW CONNECTIONS', 'SHOW CONNECTIONS', rShow.ok && laVe ? 'sirve' : 'roto',
      rShow.ok ? `${(rShow.filas ?? []).length} visibles (sólo las usables)` : err(rShow));

    // ── B·3 · LA INTROSPECCIÓN (C·4) — desde LA PUERTA ────────────────────
    //
    // ⛔ Aquí es donde se ve la asimetría de red: el mismo origen que el motor lee sin
    // problema, la puerta no lo alcanza. Se mide con el motivo delante.
    const t0 = Date.now();
    const rEsq = await ejecutarIntrospeccion(`SHOW SCHEMAS IN ${CONEXION}`, ctx);
    const esqOk = ok(rEsq);
    anota('SHOW SCHEMAS IN <conexión>', `SHOW SCHEMAS IN ${CONEXION}`,
      esqOk ? 'sirve' : 'roto',
      esqOk ? `${((rEsq as { filas?: unknown[] }).filas ?? []).length} esquemas`
        : `${((Date.now() - t0) / 1000).toFixed(0)}s · ${err(rEsq)}`);

    const rTab = await ejecutarIntrospeccion(`SHOW TABLES IN ${CONEXION}.public`, ctx);
    const tabOk = ok(rTab);
    anota('SHOW TABLES IN <conexión>.<esquema>', `SHOW TABLES IN ${CONEXION}.public`,
      tabOk ? 'sirve' : 'roto',
      tabOk ? `${((rTab as { filas?: unknown[] }).filas ?? []).length} tablas` : err(rTab));

    // ── B·3·bis · ⭐⭐ EL NOMBRE QUE LA UI CREA DE VERDAD ─────────────────
    //
    // No un nombre limpio inventado por el gate: uno con la forma exacta que produce el
    // asistente (`PostgreSQL - 2026-08-08T11:58:03Z`), que es lo que hay en la base. Si
    // esto no pasara, la reparación del citado sería cosmética.
    const FEO = `O1 Postgres - 2026-08-17T00:00:00Z`;
    await c.query(
      `insert into connections (workspace_id, name, type, host, port, database, credential_id, created_by)
       values ($1,$2,'postgresql',$3,$4,$5,$6,'gate-o1')`,
      [WS, FEO, PG.host, PG.port, PG.db, ids.cred]);
    const rFeo = await ejecutarIntrospeccion(`SHOW SCHEMAS IN "${FEO}"`, ctx);
    anota('…con un nombre CITADO (el que crea el asistente)',
      `SHOW SCHEMAS IN "${FEO}"`,
      ok(rFeo) ? 'sirve' : 'roto',
      ok(rFeo) ? `${((rFeo as { filas?: unknown[] }).filas ?? []).length} esquemas` : err(rFeo));
    await c.query('delete from connections where workspace_id = $1 and name = $2', [WS, FEO]);

    // ── B·4 · EL SELECT FEDERADO — zero-copy ──────────────────────────────
    const { rows: antes } = await c.query<{ n: number }>(
      'select count(*)::int n from datasets where workspace_id = $1', [WS]);

    const t1 = Date.now();
    const rSel = await ejecutarFederado(`SELECT * FROM ${CONEXION}.public.ventas LIMIT 5`, ctx);
    anota('SELECT … FROM <conexión>.<esquema>.<tabla>',
      `SELECT * FROM ${CONEXION}.public.ventas LIMIT 5`,
      ok(rSel) ? 'sirve' : 'roto',
      ok(rSel) ? `${filasDe(rSel).length} filas · ${((Date.now() - t1) / 1000).toFixed(1)}s` : err(rSel));

    // ── B·4·bis · ⭐ EL NOMBRE ENTRECOMILLADO ─────────────────────────────
    //
    // `SELECT * FROM "conexión".esquema.tabla` — la forma que hace falta en cuanto un
    // nombre no es un identificador pelado, que es EL CASO de las conexiones que hoy
    // crea la UI. Si esto no sirviera, el citado no salvaría a nadie.
    const rCit = await ejecutarFederado(`SELECT * FROM "${CONEXION}".public.ventas LIMIT 3`, ctx);
    anota('…con el nombre CITADO (comillas dobles)',
      `SELECT * FROM "${CONEXION}".public.ventas LIMIT 3`,
      ok(rCit) ? 'sirve' : 'roto',
      ok(rCit) ? `${filasDe(rCit).length} filas` : err(rCit));

    // ── B·5 · ZERO-COPY de verdad: no se materializó nada ─────────────────
    const { rows: despues } = await c.query<{ n: number }>(
      'select count(*)::int n from datasets where workspace_id = $1', [WS]);
    anota('…y NO materializa (zero-copy)', '(sonda sobre `datasets`)',
      antes[0]!.n === despues[0]!.n ? 'sirve' : 'roto',
      `antes ${antes[0]!.n} · después ${despues[0]!.n}`);

    // ── B·6 · EL PUSHDOWN ─────────────────────────────────────────────────
    const rW = await ejecutarFederado(
      `SELECT count(*) AS n FROM ${CONEXION}.public.ventas WHERE anio = 2025`, ctx);
    const n = ok(rW) ? Number(Object.values((filasDe(rW)[0] ?? {}) as Record<string, unknown>)[0]) : -1;
    anota('…con WHERE resuelto en el ORIGEN (pushdown)',
      `SELECT count(*) FROM ${CONEXION}.public.ventas WHERE anio = 2025`,
      ok(rW) && n > 0 && n < 250 ? 'sirve' : 'roto', ok(rW) ? `${n} de 250` : err(rW));

    // ── B·7 · EL JOIN MIXTO — lo de fuera cruzado con lo de dentro ────────
    const rJ = await ejecutarFederado(
      `SELECT count(*) AS n FROM ${CONEXION}.public.ventas v ` +
      `JOIN main.default.p0_bucket_clientes c ON 1 = 1 WHERE v.id < 3`, ctx);
    anota('JOIN mixto · origen × Warehouse',
      'SELECT … FROM <conexión>.public.ventas v JOIN main.default.<tabla> c ON …',
      ok(rJ) ? 'sirve' : 'roto',
      ok(rJ) ? JSON.stringify(filasDe(rJ)[0]).slice(0, 60) : err(rJ));

    // ── B·8 · LA COPIA (CTAS) ─────────────────────────────────────────────
    const dst = `o1_copia_${marca}`;
    const t2 = Date.now();
    const rCopia = await ejecutarCopia(
      `CREATE TABLE ${dst} AS SELECT * FROM ${CONEXION}.public.ventas`, ctx);
    if (ok(rCopia)) tablasCreadas.push(dst);
    anota('CREATE TABLE … AS SELECT * FROM <conexión>.…  (copia)',
      `CREATE TABLE ${dst} AS SELECT * FROM ${CONEXION}.public.ventas`,
      ok(rCopia) ? 'sirve' : 'roto',
      ok(rCopia) ? `copiada en ${((Date.now() - t2) / 1000).toFixed(1)}s` : err(rCopia));

    // ── B·9 · METADATA-ONLY (LIKE) ────────────────────────────────────────
    const dstLike = `o1_like_${marca}`;
    const rLike = await ejecutarCopia(
      `CREATE TABLE ${dstLike} LIKE ${CONEXION}.public.ventas`, ctx);
    if (ok(rLike)) tablasCreadas.push(dstLike);
    anota('CREATE TABLE … LIKE <conexión>.…  (metadata-only)',
      `CREATE TABLE ${dstLike} LIKE ${CONEXION}.public.ventas`,
      ok(rLike) ? 'sirve' : 'roto',
      ok(rLike) ? 'estructura sin una sola fila' : err(rLike));

    // ── B·10 · LA COPIA PARCIAL (WHERE) ───────────────────────────────────
    const dstW = `o1_parcial_${marca}`;
    const rCW = await ejecutarCopia(
      `CREATE TABLE ${dstW} AS SELECT * FROM ${CONEXION}.public.ventas WHERE anio = 2025`, ctx);
    if (ok(rCW)) tablasCreadas.push(dstW);
    anota('…AS SELECT … WHERE  (copia parcial · el sitio del incremental)',
      `CREATE TABLE ${dstW} AS SELECT * FROM ${CONEXION}.public.ventas WHERE anio = 2025`,
      ok(rCW) ? 'sirve' : 'roto', ok(rCW) ? 'el filtro viaja al origen' : err(rCW));

    // ═════════════════════════════════════════════════════════════════════════
    // PARTE C · LO QUE NO EXISTE — y hay que decirlo, no dejarlo en blanco
    //
    // ⭐ Se mide con los MISMOS reconocedores que usa la ruta, en su orden. Que
    // ninguno reclame una forma es la prueba de que cae al catálogo, que la tratará
    // como una coordenada del Warehouse y dirá «no existe esa tabla» — un motivo que
    // no dice nada del origen.
    // ═════════════════════════════════════════════════════════════════════════
    console.log('\n══ C · LO QUE AÚN NO EXISTE\n');

    const nadieLaReclama = async (sql: string): Promise<boolean> => {
      if (esGramaticaDeConexion(sql)) return false;
      if (puedeSerIntrospeccion(sql)) return false;
      if (puedeSerCopia(sql)) return false;
      const f = await ejecutarFederado(sql, ctx);
      return f === null || 'noEsFederado' in f;
    };

    const ausentes: Array<[string, string]> = [
      ['CREATE VIEW sobre el origen (vista persistente)',
        `CREATE VIEW v_${marca} AS SELECT * FROM ${CONEXION}.public.ventas`],
      ['DESCRIBE de una tabla del origen',
        `DESCRIBE ${CONEXION}.public.ventas`],
      ['SNAPSHOT de una tabla del origen',
        `CREATE SNAPSHOT s_${marca} FROM ${CONEXION}.public.ventas`],
      ['ESCRIBIR en el origen (INSERT)',
        `INSERT INTO ${CONEXION}.public.ventas SELECT * FROM main.default.x`],
      ['MERGE contra el origen (incremental)',
        `MERGE INTO ${CONEXION}.public.ventas USING main.default.x ON 1=1`],
    ];
    for (const [op, sql] of ausentes) {
      const libre = await nadieLaReclama(sql);
      anota(op, sql, libre ? 'ausente' : 'sirve',
        libre ? 'ningún reconocedor la reclama ⇒ cae al catálogo' : 'la reclama alguien');
    }

    // ── D · DROP CONNECTION — cerrar el ciclo ─────────────────────────────
    console.log('\n══ D · EL CIERRE DEL CICLO\n');
    await c.query(
      `insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id, created_by)
       values ($1,'CONNECTION_MANAGE_ACCESS','connection',$2,$3,'gate-o1')`, [ids.cr, ids.conn, WS]);
    const rDrop = await ejecutarConexion(`DROP CONNECTION ${CONEXION}`, ctxPuerta);
    anota('DROP CONNECTION', `DROP CONNECTION ${CONEXION}`,
      rDrop.ok ? 'sirve' : 'roto', rDrop.ok ? 'soft-delete: el linaje sobrevive' : err(rDrop));

    // ⭐ Y la sonda que de verdad importa: después del DROP, ¿sigue leyendo?
    const rTrasDrop = await ejecutarFederado(`SELECT * FROM ${CONEXION}.public.ventas LIMIT 1`, ctx);
    const cerrado = !!rTrasDrop && 'noEsFederado' in rTrasDrop;
    anota('…y tras el DROP el origen deja de ser alcanzable',
      `SELECT * FROM ${CONEXION}.public.ventas LIMIT 1`,
      cerrado ? 'sirve' : 'roto',
      cerrado ? 'devuelve `noEsFederado`: ya no es una conexión' : 'SIGUE LEYENDO');

  } finally {
    console.log('\n── limpieza');
    // ⛔⛔ Las tablas que la copia creó **NO se borran aquí**, y es deliberado: borrar la
    // fila de `datasets` sin retirar la tabla Iceberg fabrica exactamente la HUÉRFANA que
    // este repositorio lleva una sesión entera cazando. Se declaran para que las retire
    // quien sabe hacerlo por las dos capas.
    if (tablasCreadas.length) {
      console.log(`   ⚠️ quedan ${tablasCreadas.length} tabla(s) de prueba SIN retirar: ${tablasCreadas.join(', ')}`);
      console.log('      (a propósito: borrar sólo la fila del control-plane las dejaría huérfanas)');
    }
    if (ids.cr) await c.query('delete from privilege_grants where catalog_role_id = $1', [ids.cr]).catch(() => {});
    if (ids.pr) await c.query('delete from catalog_role_bindings where principal_role_id = $1', [ids.pr]).catch(() => {});
    if (ids.pr) await c.query('delete from principal_role_members where principal_role_id = $1', [ids.pr]).catch(() => {});
    if (ids.cr) await c.query('delete from catalog_roles where id = $1', [ids.cr]).catch(() => {});
    if (ids.pr) await c.query('delete from principal_roles where id = $1', [ids.pr]).catch(() => {});
    if (ids.conn) await c.query('delete from access_events where securable_id = $1', [ids.conn]).catch(() => {});
    if (ids.conn) await c.query('delete from connections where id = $1', [ids.conn]).catch(() => {});
    if (ids.cred) await c.query('delete from user_credentials where id = $1', [ids.cred]).catch(() => {});
    await c.end();
  }

  // ── EL INVENTARIO, de un vistazo ───────────────────────────────────────────
  const sirven = inventario.filter((f) => f.estado === 'sirve').length;
  const rotos = inventario.filter((f) => f.estado === 'roto');
  const nohay = inventario.filter((f) => f.estado === 'ausente').length;
  console.log(`\n${'═'.repeat(72)}`);
  console.log(`  ✅ ${sirven} sirven   ⛔ ${rotos.length} rotas   ∅ ${nohay} no existen`);
  if (rotos.length) {
    console.log('\n  Lo roto, que es lo que hay que mirar:');
    for (const r of rotos) console.log(`    ⛔ ${r.op}\n         ${r.nota}`);
  }
  console.log(`${'═'.repeat(72)}\n`);
  process.exit(0);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
