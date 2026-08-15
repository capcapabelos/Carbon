#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ G·5·2 · GATE — conceder en el rol DEDICADO no arrastra a nadie
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/g5-2-gate-rol-dedicado.ts
//
// El handoff del 08-15 dejó §3·1 como el hallazgo más peligroso: sólo 2 de 7
// catalog_roles son exclusivos, así que **un GRANT escala privilegios en silencio**.
// Este gate prueba que el mecanismo dedicado lo resuelve — y, sobre todo, prueba
// que el problema era REAL, concediendo también por el camino compartido.
//
// ── 🪤 LA TRAMPA QUE ESTE GATE EVITA ───────────────────────────────
// Un gate que sólo comprueba «el dedicado alcanza a uno» **aprueba siempre**,
// incluso si el arrastre nunca hubiera existido. Es la misma forma del gate de
// concurrencia que aprobaba sin conflicto. Por eso hay CONTROL NEGATIVO: se
// concede lo mismo en el catalog_role COMPARTIDO y se comprueba que ESE sí
// alcanza a varios. Si el control negativo no arrastra, el gate no vale y lo dice.
//
// ⚠️ Escribe dentro de una transacción que **siempre** se deshace. No deja rastro.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';

const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
const PREFIJO = 'dedicated:';

interface Fila { [k: string]: unknown }

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  console.log('\n⭐⭐⭐ G·5·2 · gate del rol dedicado\n');
  let verde = true;
  const fallo = (m: string) => { verde = false; console.log(`   ⛔ ${m}`); };

  // ── Un workspace con material suficiente: un principal_role, un securable y
  //    un catalog_role COMPARTIDO con el que hacer el control negativo.
  //
  // ⚠️ Las TRES condiciones se exigen en la MISMA consulta. Elegir primero el
  // catalog_role más compartido y comprobar después si su workspace tiene datasets
  // descarta el gate entero por un workspace vacío, teniendo otros que servían —
  // que es justo lo que pasó la primera vez que corrió esto.
  const { rows: cand } = await c.query<Fila>(`
    select b.workspace_id,
           b.catalog_role_id,
           count(distinct b.principal_role_id)::int as roles
      from catalog_role_bindings b
     where exists (select 1 from datasets        d where d.workspace_id = b.workspace_id)
       and exists (select 1 from principal_roles p where p.workspace_id = b.workspace_id)
     group by 1,2
    having count(distinct b.principal_role_id) > 1
     order by 3 desc
     limit 1`);
  if (cand.length === 0) {
    console.log('   ⚠️ ningún workspace tiene a la vez catalog_role compartido, principal_role y dataset');
    console.log('      ⇒ sin control negativo este gate no probaría nada. No se aprueba: se ABSTIENE.');
    await c.end();
    process.exit(4);
  }
  const wsId = String(cand[0]!.workspace_id);
  const compartidoId = String(cand[0]!.catalog_role_id);
  const compartidoRoles = Number(cand[0]!.roles);

  const { rows: pr } = await c.query<Fila>(
    `select id, name from principal_roles where workspace_id = $1 order by name limit 1`, [wsId]);
  const { rows: sec } = await c.query<Fila>(
    `select id from datasets where workspace_id = $1 order by created_at limit 1`, [wsId]);
  if (pr.length === 0 || sec.length === 0) {
    console.log('   ⚠️ falta principal_role o dataset en ese workspace');
    await c.end();
    process.exit(4);
  }
  const prId = String(pr[0]!.id);
  const prName = String(pr[0]!.name);
  const dsId = String(sec[0]!.id);
  const dedicadoNombre = `${PREFIJO}${prName}`;

  console.log(`   workspace   ${wsId}`);
  console.log(`   destinatario  ${prName}`);
  console.log(`   securable     dataset ${dsId}`);
  console.log(`   compartido    ${compartidoId} (${compartidoRoles} principal_roles)\n`);

  // ⭐ El privilegio del ensayo NO puede ser uno que el rol ya tenga por otra vía,
  // o «alcanza a N» sería verdad antes de escribir nada y el gate mediría el
  // estado previo en vez de su propio efecto.
  const PRIV = 'TABLE_DETACH_POLICY';
  const alcance = async (): Promise<string[]> => {
    const { rows } = await c.query<Fila>(
      `select distinct principal_role from principal_grants
        where workspace_id = $1 and privilege = $2
          and securable_kind = 'dataset' and securable_id = $3
        order by 1`, [wsId, PRIV, dsId]);
    return rows.map((r) => String(r.principal_role));
  };

  const previo = await alcance();
  if (previo.length > 0) {
    fallo(`el privilegio de ensayo ${PRIV} ya alcanza a ${previo.join(', ')} — elige otro`);
  }

  await c.query('begin');
  try {
    // ── ① El camino DEDICADO ───────────────────────────────────────
    const { rows: cr } = await c.query<Fila>(
      `insert into catalog_roles (workspace_id, name, description, created_by)
       values ($1, $2, 'ensayo del gate G·5·2', 'g5-2-gate')
       on conflict (workspace_id, name) do update set name = excluded.name
       returning id`, [wsId, dedicadoNombre]);
    const dedicadoId = String(cr[0]!.id);
    await c.query(
      `insert into catalog_role_bindings (principal_role_id, catalog_role_id, created_by)
       values ($1, $2, 'g5-2-gate') on conflict do nothing`, [prId, dedicadoId]);

    const { rows: bind } = await c.query<Fila>(
      `select count(*)::int as n from catalog_role_bindings where catalog_role_id = $1`, [dedicadoId]);
    const nBind = Number(bind[0]!.n);
    if (nBind !== 1) fallo(`el dedicado tiene ${nBind} bindings, no 1`);
    else console.log('   ✅ el catalog_role dedicado tiene EXACTAMENTE un binding');

    await c.query(
      `insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id)
       values ($1, $2, 'dataset', $3, $4)`, [dedicadoId, PRIV, dsId, wsId]);

    const porDedicado = await alcance();
    if (porDedicado.length === 1 && porDedicado[0] === prName) {
      console.log(`   ✅ conceder en el dedicado alcanza SÓLO a ${prName}`);
    } else {
      fallo(`el dedicado alcanzó a [${porDedicado.join(', ')}] — se esperaba sólo ${prName}`);
    }

    // ── ② 🪤 CONTROL NEGATIVO — el camino compartido ──────────────
    // Sin esto, ① aprobaría aunque el arrastre no existiese.
    await c.query(
      `delete from privilege_grants
        where catalog_role_id = $1 and privilege = $2 and securable_kind='dataset' and securable_id = $3`,
      [dedicadoId, PRIV, dsId]);
    await c.query(
      `insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id)
       values ($1, $2, 'dataset', $3, $4)`, [compartidoId, PRIV, dsId, wsId]);

    const porCompartido = await alcance();
    console.log(`\n   control negativo: el mismo GRANT en el compartido alcanza a ${porCompartido.length}`);
    console.log(`      ↳ ${porCompartido.join(', ')}`);
    if (porCompartido.length > 1) {
      console.log('   ✅ el arrastre es REAL — el gate mide algo');
    } else {
      fallo('el control negativo NO arrastró: este gate no prueba nada, arréglalo antes de creerle');
    }

    // ── ⚠️⚠️ Y LO QUE ESE NÚMERO NO DICE ─────────────────────────
    // `principal_grants` pasa por `principal_role_members`: un principal_role SIN
    // miembros no produce filas, así que **no aparece en el alcance aunque el
    // grant sea suyo**. El arrastre medido es el de hoy; el del grafo de bindings
    // es mayor, y se materializa solo en cuanto alguien entre en esos roles.
    // ⇒ Leer «alcanza a 2» como «el daño es 2» sería quedarse corto por la unidad
    //    que se cuenta — la misma trampa que infló el censo de superficie.
    const { rows: atados } = await c.query<Fila>(
      `select p.name from catalog_role_bindings b
         join principal_roles p on p.id = b.principal_role_id
        where b.catalog_role_id = $1 order by p.name`, [compartidoId]);
    const nombresAtados = atados.map((r) => String(r.name));
    if (nombresAtados.length > porCompartido.length) {
      const vacios = nombresAtados.filter((n) => !porCompartido.includes(n));
      console.log(`   ⚠️ pero el compartido está atado a ${nombresAtados.length}: ${nombresAtados.join(', ')}`);
      console.log(`      ↳ ${vacios.join(', ')} no aparece(n) por estar SIN MIEMBROS, no por estar a salvo`);
      console.log(`      ⇒ el arrastre LATENTE es ${nombresAtados.length}, no ${porCompartido.length}`);
    }
  } finally {
    await c.query('rollback');   // ⚠️ siempre. El ensayo no deja rastro.
  }

  // Y que el rollback funcionó: un gate que ensucia la base es peor que no tenerlo.
  const { rows: resto } = await c.query<Fila>(
    `select count(*)::int as n from catalog_roles where workspace_id = $1 and name like $2`,
    [wsId, `${PREFIJO}%`]);
  console.log(`\n   catalog_roles \`${PREFIJO}\` que quedan en la base: ${Number(resto[0]!.n)}`);

  await c.end();
  console.log(`\n🔒 gate del rol dedicado: ${verde ? 'VERDE' : 'ROJO'}\n`);
  process.exit(verde ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
