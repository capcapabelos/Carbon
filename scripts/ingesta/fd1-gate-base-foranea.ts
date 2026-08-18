#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ GATE FD·1 · LA BASE FORÁNEA, EN VIVO
//
//   npx dotenv -e .env.local -- npx tsx scripts/ingesta/fd1-gate-base-foranea.ts
//
// ── ⭐⭐ LA SONDA QUE DECIDE ────────────────────────────────────────────────
//
// Que `CREATE FOREIGN DATABASE` devuelva `ok` sólo dice que hay una fila. Lo que hay que
// probar es lo que **antes era imposible de decir**:
//
//   ⭐⭐⭐ **conceder sobre UNA base y que las OTRAS del mismo servidor sigan
//   denegadas.** Con la conexión como único objeto eso no se podía expresar —el permiso
//   era el servidor entero, todo o nada—, y es la razón de que esta entrega exista.
//
// Más las que sin ellas el verde no significa nada:
//   ① CONTROL NEGATIVO — sin `FOREIGN_DATABASE_CREATE` no se declara nada;
//   ② la HERENCIA — un grant sobre la CONEXIÓN alcanza a sus bases (cadena por posición);
//   ③ los CUATRO ESLABONES de la base — el `23514` que C·1 encontró a gate por corrida;
//   ④ el AISLAMIENTO — una conexión de otro inquilino no se puede enlazar;
//   ⑤ el nombre RESERVADO — `main` se rechaza con motivo, y también en la BASE.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { ejecutarBaseForanea } from '../../lib/governance/foreign-database-executor';
import { parseBaseForanea, esErrorDeBaseForanea } from '../../lib/governance/foreign-database-sql';
import { decidePrivilege } from '../../lib/governance/privilege';
import { loadGrantsForPrincipal } from '../../lib/governance/privilege-queries';
import { resolveSecurableChain } from '../../lib/governance/policy-queries';
import type { SecurableRef } from '../../lib/governance/policy';

let fallos = 0;
const comprueba = (ok: boolean, que: string, detalle = ''): void => {
  console.log(`   ${ok ? '✅' : '⛔'} ${que}${detalle ? ` · ${detalle}` : ''}`);
  if (!ok) fallos++;
};
const err = (r: { error?: string }): string => String(r.error ?? '').slice(0, 110);

async function main(): Promise<void> {
  const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
  if (!conn) { console.log('⛔ sin DATABASE_URL_DIRECT'); process.exit(3); }
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();
  console.log('\n⭐⭐⭐ GATE FD·1 · la base foránea, en vivo\n');

  const marca = Date.now().toString(36);
  const PRINCIPAL = { kind: 'user' as const, id: `user_fd1_${marca}` };
  const CONEXION = `fd1_srv_${marca}`;
  const ids: Record<string, string | null> = { conn: null, connAjena: null, pr: null, cr: null };
  let WS = '';
  let WS2 = '';

  try {
    const { rows: ws } = await c.query<{ id: string; slug: string }>(
      `select id, slug from workspaces where deleted_at is null order by created_at limit 2`);
    WS = ws[0]!.id;
    WS2 = ws[1]?.id ?? '';
    console.log(`── inquilino: ${ws[0]!.slug}\n`);

    // El SERVER. No hace falta que responda: FD·1 declara, no espeja (eso es FD·2).
    const { rows: cn } = await c.query<{ id: string }>(
      `insert into connections (workspace_id, name, type, host, port, database, created_by)
       values ($1,$2,'postgresql','fd1.invalid',5432,'nada','gate-fd1') returning id`,
      [WS, CONEXION]);
    ids.conn = cn[0]!.id;

    const ctx = { principal: PRINCIPAL, workspaceId: WS };
    const crear = (n: string, db = 'ventas_prod'): string =>
      `CREATE FOREIGN DATABASE ${n} USING CONNECTION ${CONEXION} OPTIONS (database '${db}')`;

    // ── ① CONTROL NEGATIVO ────────────────────────────────────────────
    console.log('── ① CONTROL NEGATIVO · sin FOREIGN_DATABASE_CREATE');
    const sinGrant = await ejecutarBaseForanea(crear(`fd_a_${marca}`), ctx);
    comprueba(!sinGrant.ok, 'sin el grant, NO se declara');
    comprueba(/FOREIGN_DATABASE_CREATE/.test(err(sinGrant)),
      '⭐ …y el motivo lo da el plano de permisos', err(sinGrant).slice(0, 55));

    // ── ⑤ EL NOMBRE RESERVADO (no necesita permisos: lo para el parser) ──
    console.log('\n── ② el nombre RESERVADO');
    const res = parseBaseForanea(crear('main'));
    comprueba(esErrorDeBaseForanea(res), '⭐ `main` se rechaza — es el catálogo del Warehouse');
    comprueba(esErrorDeBaseForanea(res) && /significara dos cosas/.test(res.motivo),
      '…y el motivo dice POR QUÉ, no «nombre inválido»');
    // Y en la BASE, que es donde no se puede olvidar.
    const enLaBase = await c.query(
      `insert into foreign_databases (workspace_id, connection_id, name, remote_database, created_by)
       values ($1,$2,'MAIN','x','gate-fd1')`, [WS, ids.conn])
      .then(() => 'pasó', (e: Error) => e.message);
    comprueba(enLaBase !== 'pasó', '⭐⭐ …y la BASE lo rechaza también (no sólo el parser)',
      String(enLaBase).slice(0, 50));

    // ── la cadena de permisos: FOREIGN_DATABASE_CREATE sobre LA CONEXIÓN ──
    const { rows: pr } = await c.query<{ id: string }>(
      `insert into principal_roles (workspace_id, name, created_by) values ($1,$2,'gate-fd1') returning id`,
      [WS, `fd1_pr_${marca}`]);
    ids.pr = pr[0]!.id;
    const { rows: cro } = await c.query<{ id: string }>(
      `insert into catalog_roles (workspace_id, name, created_by) values ($1,$2,'gate-fd1') returning id`,
      [WS, `fd1_cr_${marca}`]);
    ids.cr = cro[0]!.id;
    await c.query(
      `insert into principal_role_members (principal_role_id, principal_kind, principal_id, workspace_id, created_by)
       values ($1,$2,$3,$4,'gate-fd1')`, [ids.pr, PRINCIPAL.kind, PRINCIPAL.id, WS]);
    await c.query(
      `insert into catalog_role_bindings (principal_role_id, catalog_role_id, workspace_id, created_by)
       values ($1,$2,$3,'gate-fd1')`, [ids.pr, ids.cr, WS]);

    // ── ③ LOS CUATRO ESLABONES — el grant sobre el securable NUEVO entra ──
    console.log('\n── ③ los CUATRO ESLABONES de la base');
    const grantOk = await c.query(
      `insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id, created_by)
       values ($1,'FOREIGN_DATABASE_CREATE','connection',$2,$3,'gate-fd1')`, [ids.cr, ids.conn, WS])
      .then(() => true, (e: Error) => { console.log(`      ${e.message.slice(0, 100)}`); return false; });
    comprueba(grantOk, '⭐ `FOREIGN_DATABASE_CREATE` sobre una conexión ENTRA (CHECK + trigger)');

    // ── LA DECLARACIÓN ───────────────────────────────────────────────
    console.log('\n── ④ la declaración');
    const NOMBRE_A = `fd_ventas_${marca}`;
    const NOMBRE_B = `fd_rrhh_${marca}`;
    const rA = await ejecutarBaseForanea(crear(NOMBRE_A, 'ventas_prod'), ctx);
    comprueba(rA.ok, 'se declara la base foránea', rA.ok ? 'nace como securable' : err(rA));
    const rB = await ejecutarBaseForanea(crear(NOMBRE_B, 'rrhh_prod'), ctx);
    comprueba(rB.ok, '⭐ y una SEGUNDA base sobre el MISMO servidor',
      rB.ok ? 'una credencial, dos bases — lo que la opción A desbloquea' : err(rB));

    // Idempotencia declarada: `IF NOT EXISTS` no es un error, pero SIN él sí lo es.
    const dup = await ejecutarBaseForanea(crear(NOMBRE_A), ctx);
    comprueba(!dup.ok, 'declararla dos veces es un error…', err(dup).slice(0, 45));
    const dupOk = await ejecutarBaseForanea(
      crear(NOMBRE_A).replace('CREATE FOREIGN DATABASE', 'CREATE FOREIGN DATABASE IF NOT EXISTS'), ctx);
    comprueba(dupOk.ok, '…salvo con `IF NOT EXISTS`');

    // ── ② LA HERENCIA POR POSICIÓN EN LA CADENA ──────────────────────
    console.log('\n── ⑤ la cadena de TRES eslabones');
    const { rows: fdA } = await c.query<{ id: string }>(
      `select id from foreign_databases where workspace_id = $1 and name = $2`, [WS, NOMBRE_A]);
    const cadena = await resolveSecurableChain('foreign_database', fdA[0]!.id) as SecurableRef[];
    comprueba(cadena.length === 3 && cadena[1]!.kind === 'connection',
      '⭐ [workspace, connection, foreign_database]',
      cadena.map((x) => x.kind).join(' › '));

    // ── ⭐⭐⭐ LA SONDA QUE DECIDE ────────────────────────────────────
    //
    // Conceder sobre UNA base, y que la otra del MISMO servidor siga denegada. Esto es
    // lo que con la conexión como único objeto no se podía ni escribir.
    console.log('\n── ⑥ ⭐⭐⭐ LA SONDA QUE DECIDE · grant por BASE, no por servidor');
    const { rows: fdB } = await c.query<{ id: string }>(
      `select id from foreign_databases where workspace_id = $1 and name = $2`, [WS, NOMBRE_B]);
    await c.query(
      `insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id, created_by)
       values ($1,'FOREIGN_DATABASE_MANAGE_ACCESS','foreign_database',$2,$3,'gate-fd1')`,
      [ids.cr, fdA[0]!.id, WS]);

    const grants = await loadGrantsForPrincipal(PRINCIPAL, WS);
    const puedeA = decidePrivilege(cadena, grants, 'FOREIGN_DATABASE_MANAGE_ACCESS').allowed;
    const cadenaB = await resolveSecurableChain('foreign_database', fdB[0]!.id) as SecurableRef[];
    const puedeB = decidePrivilege(cadenaB, grants, 'FOREIGN_DATABASE_MANAGE_ACCESS').allowed;
    comprueba(puedeA, `⭐ sobre «${NOMBRE_A}» SÍ`);
    comprueba(!puedeB, `⭐⭐⭐ y sobre «${NOMBRE_B}» NO — misma conexión, distinto permiso`);

    // Y el DROP lo respeta: es la misma decisión, por el camino del producto.
    const dropB = await ejecutarBaseForanea(`DROP FOREIGN DATABASE ${NOMBRE_B}`, ctx);
    comprueba(!dropB.ok, '…y el `DROP` de la denegada se rechaza', err(dropB).slice(0, 50));
    const dropA = await ejecutarBaseForanea(`DROP FOREIGN DATABASE ${NOMBRE_A}`, ctx);
    comprueba(dropA.ok, '…y el de la concedida pasa (soft-delete)');

    // ── ④ EL AISLAMIENTO ─────────────────────────────────────────────
    console.log('\n── ⑦ el aislamiento entre inquilinos');
    if (WS2) {
      const { rows: ca } = await c.query<{ id: string }>(
        `insert into connections (workspace_id, name, type, host, port, database, created_by)
         values ($1,$2,'postgresql','fd1.invalid',5432,'nada','gate-fd1') returning id`,
        [WS2, `fd1_ajena_${marca}`]);
      ids.connAjena = ca[0]!.id;
      const cruce = await c.query(
        `insert into foreign_databases (workspace_id, connection_id, name, remote_database, created_by)
         values ($1,$2,$3,'x','gate-fd1')`, [WS, ids.connAjena, `fd_cruce_${marca}`])
        .then(() => 'pasó', (e: Error) => e.message);
      comprueba(cruce !== 'pasó',
        '⭐⭐ una conexión de OTRO inquilino no se puede enlazar (FK compuesta)',
        String(cruce).slice(0, 50));
    } else {
      console.log('   ⚠️ sólo hay un workspace: el cruce no se puede medir (y NO se supone)');
    }

    // ── SHOW ─────────────────────────────────────────────────────────
    console.log('\n── ⑧ el listado');
    await c.query(
      `insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id, created_by)
       values ($1,'CONNECTION_USE','connection',$2,$3,'gate-fd1')`, [ids.cr, ids.conn, WS]);
    const show = await ejecutarBaseForanea('SHOW FOREIGN DATABASES', ctx);
    const ve = (show.filas ?? []).some((f) => (f as { name?: string }).name === NOMBRE_B);
    comprueba(show.ok && ve, '⭐ lista las visibles, con su conexión al lado',
      show.ok ? `${(show.filas ?? []).length} base(s)` : err(show));
    const retirada = (show.filas ?? []).some((f) => (f as { name?: string }).name === NOMBRE_A);
    comprueba(!retirada, '…y la retirada YA NO aparece');

  } finally {
    console.log('\n── limpieza');
    await c.query('delete from foreign_databases where created_by = $1', ['gate-fd1']).catch(() => {});
    if (ids.cr) await c.query('delete from privilege_grants where catalog_role_id = $1', [ids.cr]).catch(() => {});
    if (ids.pr) await c.query('delete from catalog_role_bindings where principal_role_id = $1', [ids.pr]).catch(() => {});
    if (ids.pr) await c.query('delete from principal_role_members where principal_role_id = $1', [ids.pr]).catch(() => {});
    if (ids.cr) await c.query('delete from catalog_roles where id = $1', [ids.cr]).catch(() => {});
    if (ids.pr) await c.query('delete from principal_roles where id = $1', [ids.pr]).catch(() => {});
    for (const k of ['conn', 'connAjena'] as const) {
      if (ids[k]) {
        await c.query('delete from access_events where securable_id = $1', [ids[k]]).catch(() => {});
        await c.query('delete from connections where id = $1', [ids[k]]).catch(() => {});
      }
    }
    await c.end();
  }

  console.log(`\n${fallos === 0 ? '🔒 GATE FD·1 VERDE' : `⛔ GATE FD·1: ${fallos} fallo(s)`}\n`);
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
