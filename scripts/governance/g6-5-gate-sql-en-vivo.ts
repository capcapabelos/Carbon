#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ G·6·5 · GATE — la gobernanza por SQL, de punta a punta y EN VIVO
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/g6-5-gate-sql-en-vivo.ts
//
// Ejecuta el flujo entero con **el mismo código que la ruta del editor**
// (`ejecutarGobernanza`) y comprueba el efecto con **el mismo motor que decide en
// producción** (`decidePrivilege`). No hay simulación por ningún lado.
//
//   ①  CREATE ROLE
//   ②  GRANT USE CATALOG · USE SCHEMA · SELECT
//   ③  la lectura PASA
//   ④  REVOKE USE SCHEMA
//   ⑤  ⭐ la MISMA lectura FALLA
//
// ── 🪤 POR QUÉ ⑤ ES EL GATE Y NO ③ ─────────────────────────────────
// Que ③ pase sólo dice que se escribieron filas. **Un gate que sólo comprueba el camino
// feliz aprueba siempre** — es lo que salvó al gate del rol dedicado y lo que este
// repositorio lleva pagando cada vez que lo olvida.
//
// Lo que hay que demostrar es que la travesía **CIERRA**: que retirar un solo `USE SCHEMA`
// corta el acceso a lo de dentro. Si ⑤ no falla, el SQL escribe filas decorativas y todo
// G·6 sería una promesa.
//
// ⚠️ Escribe en la base real y **lo deshace al terminar**, pase lo que pase.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { ejecutarGobernanza } from '@/lib/governance/grant-sql-executor';
import { decidePrivilege, isPrivilege, type Grant, type Privilege } from '@/lib/governance/privilege';
import type { SecurableRef } from '@/lib/governance/policy';

const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
const ROL = 'g6_gate_analistas';

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  console.log('\n⭐⭐⭐ G·6·5 · gate de la gobernanza por SQL\n');
  let verde = true;
  const check = (ok: boolean, t: string): void => { if (!ok) verde = false; console.log(`   ${ok ? '✅' : '⛔'} ${t}`); };

  // ── El escenario, del dato real ─────────────────────────────────
  const { rows: ds } = await c.query<{ id: string; name: string; workspace_id: string; schema_id: string }>(
    `select d.id, d.name, d.workspace_id, d.schema_id from datasets d
      where d.schema_id is not null order by d.created_at limit 1`);
  if (ds.length === 0) { console.log('   ⚠️ sin datasets: nada que probar'); await c.end(); process.exit(4); }
  const { id: datasetId, name: tabla, workspace_id: ws, schema_id: schemaId } = ds[0]!;

  const { rows: sch } = await c.query<{ name: string; catalog_id: string | null }>(
    `select name, catalog_id from schemas where id = $1`, [schemaId]);
  const schemaName = sch[0]!.name;
  const catalogId = sch[0]!.catalog_id;
  const { rows: cat } = await c.query<{ name: string }>(
    `select name from catalogs where id = $1`, [catalogId]);
  const catalogName = cat[0]?.name ?? '';

  // Quien ejecuta: alguien con autoridad de verdad en este workspace.
  const { rows: own } = await c.query<{ user_id: string }>(
    `select user_id from workspace_members where workspace_id = $1 and role = 'owner' limit 1`, [ws]);
  if (own.length === 0) { console.log('   ⚠️ el workspace no tiene owner'); await c.end(); process.exit(4); }
  const actor = { kind: 'user' as const, id: own[0]!.user_id };

  const chain: SecurableRef[] = [
    { kind: 'workspace', id: ws },
    ...(catalogId ? [{ kind: 'catalog' as const, id: catalogId }] : []),
    { kind: 'schema', id: schemaId },
    { kind: 'dataset', id: datasetId },
  ];

  console.log(`   actor    ${actor.id}`);
  console.log(`   objeto   ${catalogName}.${schemaName}.${tabla}\n`);

  /**
   * Los grants EFECTIVOS del rol de prueba, leídos de la vista.
   *
   * 🪤 `principal_grants` JOINea `principal_role_members`: **un rol sin miembros no
   * produce ni una fila**, por muchos grants que tenga. La primera versión de este gate
   * no metía a nadie en el rol, así que ③ no leía nunca y ⑤ «pasaba» sin significar nada
   * — el gate que aprueba por el motivo equivocado, cazado por su propio control.
   *
   * ⚠️ Y se filtra por `principal_role`: el sujeto que se mete es el owner, que ya tiene
   * de todo por otras vías. Sin ese filtro leeríamos SUS permisos y no los DEL ROL, y el
   * gate volvería a aprobar por lo que no era.
   */
  const grantsDelRol = async (): Promise<Grant[]> => {
    const { rows } = await c.query<{ privilege: string; securable_kind: string; securable_id: string; catalog_role: string }>(
      `select privilege, securable_kind, securable_id, catalog_role
         from principal_grants where workspace_id = $1 and principal_role = $2`, [ws, ROL]);
    return rows.filter((r) => isPrivilege(r.privilege)).map((r) => ({
      privilege: r.privilege as Privilege,
      securable: { kind: r.securable_kind as SecurableRef['kind'], id: r.securable_id },
      viaCatalogRole: r.catalog_role,
    }));
  };

  const correr = async (sql: string): Promise<boolean> => {
    const r = await ejecutarGobernanza(sql, { principal: actor, workspaceId: ws });
    console.log(`   ${r.ok ? '·' : '⛔'} ${sql}`);
    if (!r.ok) console.log(`        ${r.error}`);
    return r.ok;
  };

  try {
    // ── ① y ② ────────────────────────────────────────────────────
    console.log('── ① y ② · crear el rol y concederle la cadena');
    check(await correr(`CREATE ROLE ${ROL}`), 'CREATE ROLE');
    check(await correr(`GRANT USE CATALOG ON CATALOG ${catalogName} TO ROLE ${ROL}`), 'GRANT USE CATALOG');
    check(await correr(`GRANT USE SCHEMA ON SCHEMA ${schemaName} TO ROLE ${ROL}`), 'GRANT USE SCHEMA');
    check(await correr(`GRANT SELECT ON TABLE ${tabla} TO ROLE ${ROL}`), 'GRANT SELECT');

    // ⭐ Y meter a alguien DENTRO del rol — la otra mitad del modelo, y la sentencia que
    // completa el flujo. Sin miembros, un rol es un contenedor de permisos que no alcanza
    // a nadie: la vista `principal_grants` no devuelve una sola fila.
    check(await correr(`GRANT ROLE ${ROL} TO '${actor.id}'`), 'GRANT ROLE … TO la persona');

    // ── ③ ────────────────────────────────────────────────────────
    console.log('\n── ③ · ¿lee?');
    const antes = decidePrivilege(chain, await grantsDelRol(), 'TABLE_READ_DATA');
    check(antes.allowed, `el rol LEE la tabla (vía ${antes.grantedBy?.privilege ?? '—'})`);

    // ── ④ y ⑤ ⭐ EL GATE ─────────────────────────────────────────
    console.log('\n── ④ y ⑤ · retirar SOLO la travesía del schema');
    check(await correr(`REVOKE USE SCHEMA ON SCHEMA ${schemaName} FROM ROLE ${ROL}`), 'REVOKE USE SCHEMA');

    const despues = decidePrivilege(chain, await grantsDelRol(), 'TABLE_READ_DATA');
    console.log('');
    check(!despues.allowed, '⭐⭐ la MISMA lectura ya NO pasa — la travesía cierra de verdad');
    check(despues.missingTraversal?.privilege === 'SCHEMA_USE',
      `y el motivo nombra la travesía que falta (${despues.missingTraversal?.privilege ?? 'ninguno'})`);

    // ⚠️ Control: el `SELECT` sigue concedido. Si se hubiera borrado, ⑤ pasaría por el
    // motivo equivocado y el gate estaría aprobando otra cosa.
    const { rows: sigue } = await c.query<{ n: number }>(
      `select count(*)::int n from principal_grants
        where workspace_id = $1 and principal_role = $2 and privilege = 'TABLE_READ_DATA'`, [ws, ROL]);
    check(Number(sigue[0]!.n) > 0, 'el SELECT sigue concedido: lo que cerró fue la TRAVESÍA, no el permiso');
  } finally {
    // ── Limpieza, pase lo que pase ──────────────────────────────
    console.log('\n── limpieza');
    const { rows: rol } = await c.query<{ id: string }>(
      `select id from principal_roles where workspace_id = $1 and name = $2`, [ws, ROL]);
    if (rol.length) {
      // El paquete dedicado y sus grants se van con el rol por `ON DELETE CASCADE` del
      // binding; el catalog_role hay que quitarlo a mano porque no cuelga del principal.
      await c.query(`delete from catalog_roles where workspace_id = $1 and name = $2`, [ws, `dedicated:${ROL}`]);
      await c.query(`delete from principal_roles where id = $1`, [rol[0]!.id]);
      console.log(`   ➖ ${ROL} y su paquete dedicado, retirados`);
    }
    const { rows: resto } = await c.query<{ n: number }>(
      `select count(*)::int n from principal_grants where workspace_id = $1 and principal_role = $2`, [ws, ROL]);
    console.log(`   grants que quedan del rol de prueba: ${resto[0]!.n}`);
    await c.end();
  }

  console.log(`\n🔒 gate de la gobernanza por SQL: ${verde ? 'VERDE' : 'ROJO'}\n`);
  process.exit(verde ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
