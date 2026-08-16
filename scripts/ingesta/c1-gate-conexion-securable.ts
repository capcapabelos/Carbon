#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ GATE C·1 · LA CONEXIÓN COMO SECURABLE — EN VIVO, contra la base.
//
//   npx dotenv -e .env.local -- npx tsx scripts/ingesta/c1-gate-conexion-securable.ts
//
// ── QUÉ MIDE QUE LOS TESTS EN FRÍO NO PUEDEN ───────────────────────
// `connection-securable.test.ts` prueba la DECISIÓN con cadenas escritas a mano. Aquí se
// prueba lo que sólo la base puede contestar:
//
//   ① que `resolveSecurableChain('connection', …)` devuelva `[workspace, connection]`
//      leyendo la tabla de verdad;
//   ② ⭐ que el **CHECK de Postgres ACEPTE** los privilegios nuevos. Es el caso que
//      `20261281_ownership.sql` documentó como el que se escapa: TypeScript lo admite,
//      `assertGrantable` lo admite, la API devuelve 201 — y Postgres mata con `23514`;
//   ③ que la decisión sobre la cadena REAL conceda… y **DENIEGUE** (control negativo).
//
// ⚠️ ESCRIBE DE VERDAD y limpia en el `finally`. No vale una transacción con rollback:
// `resolveSecurableChain` va por OTRA conexión (`supabaseAdmin`) y no vería una fila sin
// commitear — mediría «no existe» y aprobaría por el motivo equivocado.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { decidePrivilege, type Grant } from '../../lib/governance/privilege';
import type { SecurableRef } from '../../lib/governance/policy';

let fallos = 0;
const comprueba = (ok: boolean, que: string, detalle = ''): void => {
  console.log(`   ${ok ? '✅' : '⛔'} ${que}${detalle ? ` · ${detalle}` : ''}`);
  if (!ok) fallos++;
};

async function main(): Promise<void> {
  const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
  if (!conn) { console.log('⛔ sin DATABASE_URL_DIRECT'); process.exit(3); }

  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();
  console.log('\n⭐⭐ GATE C·1 · la conexión como securable, en vivo\n');

  let CONN: string | null = null;
  let ROL: string | null = null;
  try {
    // Un workspace REAL: la conexión cuelga de un inquilino que existe, no de un uuid
    // inventado — si no, la FK no probaría nada.
    const { rows: ws } = await c.query<{ id: string; slug: string }>(
      `select id, slug from workspaces where deleted_at is null order by created_at limit 1`);
    if (!ws[0]) throw new Error('no hay ningún workspace');
    const WS = ws[0].id;
    console.log(`── inquilino de prueba: ${ws[0].slug}\n`);

    // ── ① la fila y su cadena ───────────────────────────────────────
    const { rows: cn } = await c.query<{ id: string }>(
      `insert into connections (workspace_id, name, type, host, port, database, created_by)
       values ($1, $2, 'postgresql', 'origen.example', 5432, 'ventas', 'gate-c1')
       returning id`, [WS, `c1_gate_${Date.now().toString(36)}`]);
    CONN = cn[0]!.id;
    comprueba(true, 'la conexión NACE en el inquilino', CONN.slice(0, 8));

    // ⭐ El secreto no cabe: no hay columna donde ponerlo.
    const { rows: cols } = await c.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_name='connections' and table_schema='public'`);
    const sospechosas = cols.map((x) => x.column_name)
      .filter((n) => /pass|secret|token|key|options|config/i.test(n));
    comprueba(sospechosas.length === 0,
      '⭐ NO hay dónde escribir un secreto en la fila',
      sospechosas.length ? `⛔ sospechosas: ${sospechosas.join(', ')}` : 'ni password, ni options jsonb');

    // La cadena, resuelta contra la base por el mismo código que usa la puerta.
    const { resolveSecurableChain } = await import('../../lib/governance/policy-queries');
    const cadena = await resolveSecurableChain('connection', CONN) as SecurableRef[];
    comprueba(
      cadena.length === 2 && cadena[0]!.kind === 'workspace' && cadena[0]!.id === WS && cadena[1]!.kind === 'connection',
      'la cadena es [workspace, connection] — cuelga del inquilino, no del catálogo',
      cadena.map((s) => s.kind).join(' › '),
    );

    // ── ② ⭐ el CHECK de Postgres ───────────────────────────────────
    const { rows: rol } = await c.query<{ id: string }>(
      `insert into catalog_roles (workspace_id, name, created_by)
       values ($1, $2, 'gate-c1') returning id`, [WS, `c1_gate_rol_${Date.now().toString(36)}`]);
    ROL = rol[0]!.id;

    for (const p of ['CONNECTION_USE', 'CONNECTION_CREATE', 'CONNECTION_MANAGE_ACCESS']) {
      const kind = p === 'CONNECTION_CREATE' ? 'workspace' : 'connection';
      const id = p === 'CONNECTION_CREATE' ? WS : CONN;
      try {
        await c.query(
          `insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id, created_by)
           values ($1,$2,$3,$4,$5,'gate-c1')`, [ROL, p, kind, id, WS]);
        comprueba(true, `el CHECK ACEPTA '${p}'`, `sobre ${kind}`);
      } catch (e) {
        comprueba(false, `el CHECK ACEPTA '${p}'`, (e as Error).message.slice(0, 90));
      }
    }
    // Y que sigue discriminando: un CHECK que acepta todo no vigila nada.
    try {
      await c.query(
        `insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id, created_by)
         values ($1,'CONNECTION-USE','connection',$2,$3,'gate-c1')`, [ROL, CONN, WS]);
      comprueba(false, '⛔ CONTROL NEGATIVO · el CHECK rechaza un nombre inválido', 'lo ACEPTÓ');
    } catch {
      comprueba(true, '⛔ CONTROL NEGATIVO · el CHECK rechaza un nombre inválido', "'CONNECTION-USE' rechazado");
    }

    // ── ③ la decisión sobre la cadena REAL ──────────────────────────
    const g = (privilege: Grant['privilege'], securable: SecurableRef): Grant =>
      ({ privilege, securable, viaCatalogRole: ROL ?? undefined });

    comprueba(
      decidePrivilege(cadena, [g('CONNECTION_USE', { kind: 'connection', id: CONN })], 'CONNECTION_USE').allowed,
      'con el grant, PERMITE usar la conexión',
    );
    comprueba(
      !decidePrivilege(cadena, [], 'CONNECTION_USE').allowed,
      '⛔ CONTROL NEGATIVO · sin grant, DENIEGA',
    );
    comprueba(
      !decidePrivilege(cadena, [g('CONNECTION_USE', { kind: 'connection', id: WS })], 'CONNECTION_USE').allowed,
      '⛔ CONTROL NEGATIVO · un grant sobre OTRA conexión no vale',
    );
    comprueba(
      !decidePrivilege(cadena, [g('CATALOG_MANAGE_CONTENT', { kind: 'workspace', id: WS })], 'CONNECTION_USE').allowed,
      '⛔ CONTROL NEGATIVO · administrar CATÁLOGOS no da acceso a las conexiones',
    );
  } finally {
    // ⭐ SIEMPRE se limpia, pase o falle. Un gate que deja residuo contamina la
    // siguiente medición y acaba midiéndose a sí mismo.
    if (ROL) await c.query('delete from privilege_grants where catalog_role_id = $1', [ROL]).catch(() => {});
    if (ROL) await c.query('delete from catalog_roles where id = $1', [ROL]).catch(() => {});
    if (CONN) await c.query('delete from connections where id = $1', [CONN]).catch(() => {});
    const { rows: resto } = await c.query('select count(*)::int n from connections');
    console.log(`
── limpieza · conexiones que quedan: ${resto[0]!.n}`);
    await c.end();
  }

  console.log(`\n${fallos === 0 ? '🔒 GATE C·1 VERDE' : `⛔ GATE C·1: ${fallos} fallo(s)`}\n`);
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
