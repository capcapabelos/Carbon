#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ G·6·2 · LA TRAVESÍA, MEDIDA CON EL MOTOR DE VERDAD
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/g6-2-travesia-en-vivo.ts [--aplicar]
//
// ── POR QUÉ ESTE SCRIPT Y NO EL DE LA PREMISA ──────────────────────
// `g6-0` estimó el radio de daño con una **lista escrita a mano** de qué agregados
// implican travesía, y con una consulta que sólo traía seis privilegios. Sirvió para
// decidir —y para eso estaba bien—, pero tiene dos formas de mentir:
//
//   · un privilegio que NO pidió (p. ej. `SCHEMA_LIST`, que sí implica travesía) hace
//     que un sujeto salga como perdedor sin serlo;
//   · si mañana cambia una implicación en `privilege.ts`, la lista se queda atrás.
//
// ⇒ Esto pregunta a **`decidePrivilege`**, el mismo código que decide en producción,
// sobre la **cadena real** de un dataset real. No hay estimación: es el veredicto.
//
// 🪤 La lección general: **un instrumento que reimplementa lo que mide, mide su propia
//    reimplementación.** Ya pasó con los reconocedores privados de la route (M3·F0).
//
// ── LO QUE SIEMBRA, SI HACE FALTA ──────────────────────────────────
// La travesía que falte, en el catalog_role que ya lleva el grant de datos, a nivel de
// WORKSPACE (que es donde cubre todo el inquilino de una vez).
//
// ⚠️ Aquí sí se escribe en un paquete COMPARTIDO, y es correcto: **la travesía no
//    concede nada por sí sola** —está probado: `expandPrivilege('CATALOG_USE').size === 1`—
//    así que no hay arrastre que temer. Lo que no se puede compartir es un permiso de
//    datos; un permiso de paso, sí.
//
// ⚠️ Sin `--aplicar` sólo mide.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { decidePrivilege, isPrivilege, type Grant, type Privilege } from '@/lib/governance/privilege';
import type { SecurableRef } from '@/lib/governance/policy';

const APLICAR = process.argv.includes('--aplicar');
const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

/** Los privilegios de datos que importan: si uno de éstos se cae, alguien deja de trabajar. */
const DE_DATOS: Privilege[] = ['TABLE_READ_DATA', 'TABLE_WRITE_DATA'];

interface FilaGrant {
  principal_kind: string;
  principal_id: string;
  principal_role: string;
  catalog_role: string;
  privilege: string;
  securable_kind: string;
  securable_id: string;
}

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  console.log('\n⭐⭐⭐ G·6·2 · la travesía, con el motor de verdad');
  console.log(`   modo: ${APLICAR ? '⚠️  APLICAR' : 'en seco'}\n`);

  // ── ① Una cadena REAL, resuelta contra la base ──────────────────
  // No una inventada: la herencia se comprueba sobre la jerarquía que existe.
  const { rows: ds } = await c.query<{ id: string; workspace_id: string; schema_id: string }>(
    `select d.id, d.workspace_id, d.schema_id from datasets d
      where d.schema_id is not null order by d.created_at limit 1`);
  if (ds.length === 0) { console.log('   ⚠️ no hay datasets con schema: nada que medir'); await c.end(); return; }
  const { id: datasetId, workspace_id: ws, schema_id: schemaId } = ds[0]!;

  const { rows: sch } = await c.query<{ catalog_id: string | null }>(
    `select catalog_id from schemas where id = $1`, [schemaId]);
  const catalogId = sch[0]?.catalog_id ?? null;

  const chain: SecurableRef[] = [{ kind: 'workspace', id: ws }];
  if (catalogId) chain.push({ kind: 'catalog', id: catalogId });
  chain.push({ kind: 'schema', id: schemaId }, { kind: 'dataset', id: datasetId });

  console.log(`── ① cadena real: ${chain.map((s) => s.kind).join(' → ')}`);
  console.log(`   dataset ${datasetId}`);

  // ── ② Los grants de cada principal de ese workspace ─────────────
  const { rows } = await c.query<FilaGrant>(
    `select principal_kind, principal_id, principal_role, catalog_role,
            privilege, securable_kind, securable_id
       from principal_grants where workspace_id = $1`, [ws]);

  const porPrincipal = new Map<string, FilaGrant[]>();
  for (const r of rows) {
    const k = `${r.principal_kind}:${r.principal_id}`;
    porPrincipal.set(k, [...(porPrincipal.get(k) ?? []), r]);
  }
  console.log(`── ② principals con grants en el workspace: ${porPrincipal.size}\n`);

  // ── ③ ⭐ El veredicto del motor, uno a uno ──────────────────────
  interface Falta { principal: string; privilegio: Privilege; travesia: Privilege; catalogRole: string }
  const faltan: Falta[] = [];
  let conservan = 0;

  for (const [k, fs] of porPrincipal) {
    const grants: Grant[] = fs
      .filter((f) => isPrivilege(f.privilege))
      .map((f) => ({
        privilege: f.privilege as Privilege,
        securable: { kind: f.securable_kind as SecurableRef['kind'], id: f.securable_id },
        viaCatalogRole: f.catalog_role,
      }));

    const lineas: string[] = [];
    let perdio = false;
    for (const p of DE_DATOS) {
      const d = decidePrivilege(chain, grants, p);
      if (d.allowed) { lineas.push(`      ✅ ${p}`); continue; }
      if (d.missingTraversal) {
        // ⭐ Sólo cuenta como PÉRDIDA si le falta la travesía: si simplemente no tenía el
        // privilegio, no está perdiendo nada — nunca lo tuvo.
        perdio = true;
        const cr = fs.find((f) => f.privilege === p)?.catalog_role ?? '(?)';
        lineas.push(`      ⛔ ${p} — falta ${d.missingTraversal.privilege} sobre ${d.missingTraversal.on.kind}`);
        faltan.push({ principal: k, privilegio: p, travesia: d.missingTraversal.privilege, catalogRole: cr });
      }
    }
    if (perdio) {
      console.log(`   ⛔ ${k}`);
      for (const l of lineas) console.log(l);
    } else if (lineas.some((l) => l.includes('✅'))) {
      conservan++;
    }
  }

  console.log(`\n── ③ VEREDICTO DEL MOTOR`);
  console.log(`   conservan acceso a datos : ${conservan}`);
  console.log(`   ⛔ pierden por travesía  : ${new Set(faltan.map((f) => f.principal)).size}`);

  if (faltan.length === 0) {
    console.log('\n🔒 nadie pierde acceso: la travesía se puede desplegar tal cual.\n');
    await c.end();
    return;
  }

  // ── ④ Lo que habría que sembrar ─────────────────────────────────
  const siembra = new Map<string, Set<Privilege>>();   // catalog_role → travesías
  for (const f of faltan) {
    siembra.set(f.catalogRole, (siembra.get(f.catalogRole) ?? new Set()).add(f.travesia));
  }
  console.log(`\n── ④ SIEMBRA (a nivel de workspace, que cubre todo el inquilino)`);
  for (const [cr, privs] of siembra) console.log(`   · ${cr} ← ${[...privs].join(', ')}`);

  if (!APLICAR) {
    console.log('\n   (en seco) con `--aplicar` se sembraría y se RE-MEDIRÍA con el motor.\n');
    await c.end();
    return;
  }

  console.log('\n── APLICANDO');
  for (const [cr, privs] of siembra) {
    const { rows: idr } = await c.query<{ id: string }>(
      `select id from catalog_roles where workspace_id = $1 and name = $2`, [ws, cr]);
    if (idr.length === 0) { console.log(`   ⛔ el catalog_role '${cr}' no existe`); continue; }
    for (const p of privs) {
      await c.query(
        `insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id, created_by)
         values ($1, $2, 'workspace', $3, $3, 'g6-2')
         on conflict do nothing`, [idr[0]!.id, p, ws]);
      console.log(`   ➕ ${cr} ← ${p} sobre workspace`);
    }
  }

  // ── ⑤ RE-MEDIR con el motor, no dar por hecho el INSERT ─────────
  const { rows: despues } = await c.query<FilaGrant>(
    `select principal_kind, principal_id, principal_role, catalog_role,
            privilege, securable_kind, securable_id
       from principal_grants where workspace_id = $1`, [ws]);
  const rehecho = new Map<string, Grant[]>();
  for (const r of despues) {
    if (!isPrivilege(r.privilege)) continue;
    const k = `${r.principal_kind}:${r.principal_id}`;
    rehecho.set(k, [...(rehecho.get(k) ?? []), {
      privilege: r.privilege as Privilege,
      securable: { kind: r.securable_kind as SecurableRef['kind'], id: r.securable_id },
      viaCatalogRole: r.catalog_role,
    }]);
  }
  const siguenSin = [...new Set(faltan.map((f) => f.principal))].filter((k) =>
    DE_DATOS.some((p) => decidePrivilege(chain, rehecho.get(k) ?? [], p).missingTraversal));

  console.log(`\n── ⑤ VERIFICACIÓN (el motor, otra vez)`);
  console.log(`   ${siguenSin.length === 0 ? '✅' : '⛔'} principals que siguen sin travesía: ${siguenSin.length}`);
  for (const s of siguenSin) console.log(`      · ${s}`);

  await c.end();
  console.log('');
  process.exit(siguenSin.length === 0 ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
