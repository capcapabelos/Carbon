#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ GATE C·3 · EL VENDING DE LA CREDENCIAL — EN VIVO.
//
//   npx dotenv -e .env.local -- npx tsx scripts/ingesta/c3-gate-vending.ts
//
// `connection-credential.test.ts` prueba en frío que **el secreto no se filtra al
// serializar**. Aquí se prueba lo que sólo la base puede contestar:
//
//   ① ⛔ **el CONTROL NEGATIVO que importa**: un principal SIN `CONNECTION_USE` no
//      obtiene credencial, y el motivo lo da el PLANO DE PERMISOS, no el driver;
//   ② con el grant —montando la cadena entera: principal_role → member → binding →
//      catalog_role → grant— sí la obtiene;
//   ③ ⭐ y el resultado, serializado como viajaría por HTTP, **no contiene el secreto**.
//
// ⚠️ La cadena se monta ENTERA a propósito: `principal_grants` JOINea
// `principal_role_members`, así que un rol sin miembros no produce ni una fila — y el
// gate aprobaría el caso negativo por el motivo equivocado (no por falta de permiso,
// sino porque nadie estaba en el rol).
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import crypto from 'crypto';
import { vendConnectionCredential } from '../../lib/governance/connection-credential';

const SECRETO = `hunter2-${Date.now().toString(36)}-XYZZY`;
const USUARIO = 'lector_de_prueba';

let fallos = 0;
const comprueba = (ok: boolean, que: string, detalle = ''): void => {
  console.log(`   ${ok ? '✅' : '⛔'} ${que}${detalle ? ` · ${detalle}` : ''}`);
  if (!ok) fallos++;
};

/** Cifra como lo hace la app (`lib/services/credentials.ts`): aes-256-gcm + sobre. */
function cifrar(obj: unknown): Record<string, string> {
  const key = process.env.CREDENTIALS_ENCRYPTION_KEY
    || process.env.NEXTAUTH_SECRET
    || 'default-dev-key-32-chars-long!!';
  const keyBuffer = crypto.scryptSync(key, 'salt', 32);
  const iv = crypto.randomBytes(16);
  const c = crypto.createCipheriv('aes-256-gcm', keyBuffer, iv);
  let data = c.update(JSON.stringify(obj), 'utf8', 'hex');
  data += c.final('hex');
  return { iv: iv.toString('hex'), authTag: c.getAuthTag().toString('hex'), data };
}

async function main(): Promise<void> {
  const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
  if (!conn) { console.log('⛔ sin DATABASE_URL_DIRECT'); process.exit(3); }

  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();
  console.log('\n⭐⭐ GATE C·3 · el vending de la credencial, en vivo\n');

  const marca = Date.now().toString(36);
  const PRINCIPAL = { kind: 'user' as const, id: `user_c3_gate_${marca}` };
  const ids: Record<string, string | null> = { conn: null, cred: null, pr: null, cr: null };
  let WS = '';

  try {
    const { rows: ws } = await c.query<{ id: string; slug: string }>(
      `select id, slug from workspaces where deleted_at is null order by created_at limit 1`);
    WS = ws[0]!.id;
    console.log(`── inquilino: ${ws[0]!.slug}\n`);

    // La credencial CIFRADA, con un secreto imposible de confundir.
    const { rows: cr } = await c.query<{ id: string }>(
      `insert into user_credentials (created_by, service_type, credential_type, encrypted_data, workspace_id)
       values ($1,'postgresql','postgresApi',$2,$3) returning id`,
      [PRINCIPAL.id, JSON.stringify(cifrar({ user: USUARIO, password: SECRETO })), WS]);
    ids.cred = cr[0]!.id;

    const { rows: cn } = await c.query<{ id: string }>(
      `insert into connections (workspace_id, name, type, host, port, database, credential_id, created_by)
       values ($1,$2,'postgresql','origen.example',5432,'ventas',$3,'gate-c3') returning id`,
      [WS, `c3_gate_${marca}`, ids.cred]);
    ids.conn = cn[0]!.id;
    const NOMBRE = `c3_gate_${marca}`;

    // ── ① CONTROL NEGATIVO ──────────────────────────────────────────
    const sinGrant = await vendConnectionCredential(NOMBRE, { principal: PRINCIPAL, workspaceId: WS });
    comprueba(!sinGrant.ok, '⛔ CONTROL NEGATIVO · sin CONNECTION_USE, NO entrega credencial');
    if (!sinGrant.ok) {
      comprueba(/CONNECTION_USE/.test(sinGrant.motivo),
        '⭐ …y el motivo lo da el PLANO DE PERMISOS, no el driver', sinGrant.motivo.slice(0, 60));
      comprueba(!sinGrant.motivo.includes(SECRETO), '⛔ el motivo no filtra el secreto');
    }

    // ── ② la cadena ENTERA, para que el positivo signifique algo ────
    const { rows: pr } = await c.query<{ id: string }>(
      `insert into principal_roles (workspace_id, name, created_by) values ($1,$2,'gate-c3') returning id`,
      [WS, `c3_pr_${marca}`]);
    ids.pr = pr[0]!.id;
    const { rows: cro } = await c.query<{ id: string }>(
      `insert into catalog_roles (workspace_id, name, created_by) values ($1,$2,'gate-c3') returning id`,
      [WS, `c3_cr_${marca}`]);
    ids.cr = cro[0]!.id;
    await c.query(
      `insert into principal_role_members (principal_role_id, principal_kind, principal_id, workspace_id, created_by)
       values ($1,$2,$3,$4,'gate-c3')`, [ids.pr, PRINCIPAL.kind, PRINCIPAL.id, WS]);
    await c.query(
      `insert into catalog_role_bindings (principal_role_id, catalog_role_id, workspace_id, created_by)
       values ($1,$2,$3,'gate-c3')`, [ids.pr, ids.cr, WS]);
    await c.query(
      `insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id, created_by)
       values ($1,'CONNECTION_USE','connection',$2,$3,'gate-c3')`, [ids.cr, ids.conn, WS]);

    const conGrant = await vendConnectionCredential(NOMBRE, { principal: PRINCIPAL, workspaceId: WS });
    comprueba(conGrant.ok, 'con CONNECTION_USE, entrega la credencial',
      conGrant.ok ? `usuario=${conGrant.usuario}` : (conGrant as { motivo: string }).motivo.slice(0, 70));

    if (conGrant.ok) {
      comprueba(conGrant.secreto.revelar() === SECRETO,
        'el secreto descifrado es el correcto (el vending SIRVE, no sólo niega)');

      // ── ③ ⭐ lo que el approach exige: BUSCAR el secreto ───────────
      const comoViajaria = JSON.stringify(conGrant);
      comprueba(!comoViajaria.includes(SECRETO),
        '⭐⭐ el resultado serializado (como viajaría por HTTP) NO contiene el secreto');
      comprueba(!`${conGrant.secreto}`.includes(SECRETO),
        '⭐ ni la interpolación en un mensaje o en un DSN');
      comprueba(conGrant.secreto.expiraEn > Date.now(),
        'el material entregado CADUCA', `en ${Math.round((conGrant.secreto.expiraEn - Date.now()) / 1000)} s`);
    }

    // ── el evento quedó anotado ──────────────────────────────────────
    //
    // ⚠️ La telemetría de accesos es INERTE por defecto (`ENABLE_ACCESS_EVENTS`), como el
    // resto de superficies de gobernanza. Un gate que contara 0 eventos y dijera «roto»
    // estaría midiendo un interruptor apagado — y uno que lo diera por bueno aprobaría sin
    // significar nada. Se DISTINGUE, que es lo único honesto.
    const auditoriaEncendida = process.env.ENABLE_ACCESS_EVENTS === 'true';
    const { rows: ev } = await c.query<{ n: string }>(
      `select count(*) n from access_events where securable_id = $1`, [ids.conn]);
    if (!auditoriaEncendida) {
      console.log(`   ⚪ auditoría APAGADA (ENABLE_ACCESS_EVENTS≠true) — no se mide, no se aprueba`);
      console.log(`      para medirla: ENABLE_ACCESS_EVENTS=true npx dotenv -e .env.local -- npx tsx ${'scripts/ingesta/c3-gate-vending.ts'}`);
    } else {
      comprueba(Number(ev[0]!.n) >= 2,
        'quedó registrado quién la pidió — el permitido Y el denegado', `${ev[0]!.n} eventos`);
    }
    const { rows: fuga } = await c.query<{ n: string }>(
      `select count(*) n from access_events where securable_id = $1 and (denied_reason ilike $2)`,
      [ids.conn, `%${SECRETO}%`]);
    comprueba(Number(fuga[0]!.n) === 0, '⛔ y el LEDGER de accesos no contiene el secreto');
  } finally {
    // Limpieza garantizada, en orden inverso a las dependencias.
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

  console.log(`\n${fallos === 0 ? '🔒 GATE C·3 VERDE' : `⛔ GATE C·3: ${fallos} fallo(s)`}\n`);
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
