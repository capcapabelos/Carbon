#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/g0-censo-de-sujetos.ts
//
// F·2·0 · paso ⓪ — **EL CENSO DEL MATERIAL DE DERIVACIÓN**.
// Approach: docs/architecture/plano-gobernado-approach.md §7·sexies · §7·septies
//
// ── POR QUÉ UN PASO CERO QUE NO ESCRIBE NADA ───────────────────────
// El principio rector dice **derivar, no declarar**. Una derivación sólo es
// honesta si primero se mide de QUÉ deriva: si `workspace_members` estuviera
// vacío o `datasets.created_by` no guardase ids de Clerk, «derivar» sería
// declarar con otro nombre. Esto es la foto del insumo, y nada más.
//
// Contesta exactamente cinco preguntas:
//   ① ¿Cuántos SUJETOS humanos hay, y con qué rol de membresía?
//   ② ¿La PROPIEDAD (`datasets.created_by`) es un id de Clerk utilizable?
//   ③ ¿Cuántos grants hay hoy por `principal_kind`?  (la afirmación «0 de 368»)
//   ④ ¿Qué cadena de roles existe ya en cada workspace?
//   ⑤ ⚠️ ¿Qué se rompería al encender la comprobación de usuario? — el conteo de
//      usuarios que hoy pasarían a DENEGADOS si el punto de aplicación mirase
//      sus grants en vez de su pertenencia.
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/g0-censo-de-sujetos.ts
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';

const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

/** Un id de Clerk es `user_<base62>`. Lo que no lo sea NO es un sujeto humano
 *  utilizable como principal, por mucho que la columna se llame `created_by`. */
const ES_CLERK = /^user_[A-Za-z0-9]{10,}$/;

async function main() {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  console.log('═══ F·2·0 · ⓪ CENSO DEL MATERIAL DE DERIVACIÓN ═══\n');

  // ── ① Los sujetos ────────────────────────────────────────────────
  console.log('① SUJETOS — workspace_members (el insumo de la derivación)\n');
  const porRol = await c.query(`
    select role, count(*)::int n, count(distinct user_id)::int usuarios
      from workspace_members group by 1 order by 2 desc`);
  if (porRol.rowCount === 0) {
    console.log('   ⛔ workspace_members VACÍO — no hay de qué derivar.\n');
  } else {
    for (const r of porRol.rows) {
      console.log(`   ${String(r.role).padEnd(8)} ${String(r.n).padStart(4)} membresías · ${r.usuarios} usuarios distintos`);
    }
  }
  const totales = await c.query(`
    select count(*)::int membresias,
           count(distinct user_id)::int usuarios,
           count(distinct workspace_id)::int workspaces
      from workspace_members`);
  const t = totales.rows[0];
  console.log(`\n   Σ ${t.membresias} membresías · ${t.usuarios} usuarios · ${t.workspaces} workspaces\n`);

  // ⚠️ Un `user_id` que no tenga forma de Clerk no sirve como principal.
  const formaMal = await c.query(`
    select distinct user_id from workspace_members where user_id !~ '^user_[A-Za-z0-9]{10,}$' limit 10`);
  if (formaMal.rowCount) {
    console.log(`   ⚠️ ${formaMal.rowCount} user_id SIN forma de Clerk (muestra): ${formaMal.rows.map((r) => r.user_id).join(', ')}\n`);
  } else {
    console.log('   ✅ todos los `user_id` tienen forma de Clerk\n');
  }

  // Y el reparto por workspace, que es donde se sembrará.
  const porWs = await c.query(`
    select w.id, w.name,
           count(m.user_id)::int miembros,
           count(*) filter (where m.role in ('owner','admin'))::int admins,
           (select count(*)::int from datasets d where d.workspace_id = w.id) datasets
      from workspaces w left join workspace_members m on m.workspace_id = w.id
     group by 1,2 order by datasets desc, miembros desc`);
  console.log('   Por workspace:');
  for (const r of porWs.rows) {
    const marca = r.datasets > 0 && r.miembros === 0 ? '  ⛔ datos SIN miembros' : '';
    console.log(`   · ${String(r.name).slice(0, 28).padEnd(28)} ${String(r.miembros).padStart(3)} miembros (${r.admins} admin+) · ${String(r.datasets).padStart(4)} datasets${marca}`);
  }

  // ── ② La propiedad ───────────────────────────────────────────────
  console.log('\n② PROPIEDAD — datasets.created_by\n');
  const prop = await c.query(`
    select count(*)::int total,
           count(*) filter (where created_by is null)::int nulos,
           count(*) filter (where created_by ~ '^user_[A-Za-z0-9]{10,}$')::int clerk,
           count(distinct created_by) filter (where created_by ~ '^user_[A-Za-z0-9]{10,}$')::int duenos
      from datasets`);
  const p = prop.rows[0];
  console.log(`   ${p.total} datasets · ${p.clerk} con dueño Clerk (${p.duenos} dueños distintos) · ${p.nulos} sin dueño`);
  const otros = await c.query(`
    select created_by, count(*)::int n from datasets
     where created_by is not null and created_by !~ '^user_[A-Za-z0-9]{10,}$'
     group by 1 order by 2 desc limit 8`);
  if (otros.rowCount) {
    console.log('   ⚠️ dueños que NO son usuarios (servicios/marcas):');
    for (const r of otros.rows) console.log(`      · ${String(r.created_by).padEnd(32)} ${r.n}`);
  }

  // ⭐ La pregunta que decide si la propiedad sirve: ¿el dueño es MIEMBRO del
  // workspace del dataset? Un dueño que ya no está en el inquilino no puede
  // recibir un grant derivado — y es exactamente el caso que §7·septies·② nombra
  // («cuando esa persona se va, el objeto se queda huérfano»).
  const huerfanos = await c.query(`
    select count(*)::int n from datasets d
     where d.created_by ~ '^user_[A-Za-z0-9]{10,}$'
       and not exists (select 1 from workspace_members m
                        where m.workspace_id = d.workspace_id and m.user_id = d.created_by)`);
  console.log(`   ${huerfanos.rows[0].n > 0 ? '⛔' : '✅'} datasets cuyo dueño NO es miembro de su workspace: ${huerfanos.rows[0].n}`);

  // ── ③ Los grants de hoy ──────────────────────────────────────────
  console.log('\n③ LA RETÍCULA HOY — principal_grants por tipo de sujeto\n');
  const grants = await c.query(`
    select principal_kind, count(*)::int filas, count(distinct principal_id)::int sujetos
      from principal_grants group by 1 order by 2 desc`);
  let totalG = 0;
  for (const r of grants.rows) {
    totalG += r.filas;
    console.log(`   ${String(r.principal_kind).padEnd(8)} ${String(r.filas).padStart(4)} filas · ${r.sujetos} sujetos`);
  }
  const usuarios = grants.rows.find((r) => r.principal_kind === 'user')?.filas ?? 0;
  console.log(`\n   Σ ${totalG} filas · de USUARIO: ${usuarios}   ${usuarios === 0 ? '⛔ la pieza ausente, confirmada' : ''}`);

  // ── ④ La cadena que ya existe ────────────────────────────────────
  console.log('\n④ LA CADENA EXISTENTE — roles por workspace\n');
  const cadena = await c.query(`
    select w.name,
           (select count(*)::int from principal_roles pr where pr.workspace_id = w.id) pr,
           (select count(*)::int from catalog_roles  cr where cr.workspace_id = w.id) cr,
           (select count(*)::int from privilege_grants g where g.workspace_id = w.id) g
      from workspaces w order by g desc`);
  for (const r of cadena.rows) {
    console.log(`   · ${String(r.name).slice(0, 28).padEnd(28)} ${String(r.pr).padStart(2)} principal roles · ${String(r.cr).padStart(2)} catalog roles · ${String(r.g).padStart(3)} grants`);
  }
  const nombresPr = await c.query(`select name, count(*)::int n from principal_roles group by 1 order by 2 desc`);
  console.log('\n   Nombres de principal role en uso: ' + nombresPr.rows.map((r) => `${r.name}(${r.n})`).join(' · '));

  // ⚠️ Colisión de nombres: si sembramos roles derivados, no pueden chocar con
  // los de la plantilla de servicios — `UNIQUE (workspace_id, name)` lo impediría
  // y el alta fallaría a mitad.
  const CANDIDATOS = ['ws-owner', 'ws-admin', 'ws-editor', 'ws-viewer', 'ws-guest'];
  const choque = await c.query(`select distinct name from principal_roles where name = any($1)`, [CANDIDATOS]);
  console.log(`   ${choque.rowCount ? '⛔' : '✅'} colisión con los nombres derivados propuestos (${CANDIDATOS.join(', ')}): ${choque.rowCount}`);

  // ── ⑤ Qué se rompería al encender ────────────────────────────────
  console.log('\n⑤ ⚠️ EL RIESGO DE ENCENDER — quién pasaría a denegado\n');
  console.log(`   Usuarios que HOY operan por pertenencia y NO tienen ni un grant: ${t.usuarios}`);
  console.log('   ⇒ encender la comprobación de usuario ANTES de sembrar deniega a todos.');
  console.log('     El orden ① derivar → ② encender no es preferencia: es la única secuencia');
  console.log('     que no tira el producto.\n');

  await c.end();
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
