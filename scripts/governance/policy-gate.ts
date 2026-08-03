#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/policy-gate.ts
//
// C1 · El gate de la entidad Policy — contra la BD VIVA.
//
// El resolvedor ya está probado sin infraestructura (lib/governance/policy.test.ts,
// 26 casos). Lo que este harness comprueba es lo OTRO: que los invariantes que
// la migración dice sellar, los sella de verdad.
//
//   ① las dos tablas y sus guardas existen
//   ② el trigger ESTAMPA workspace_id y policy_type (no los cree el llamante)
//   ③ «un tipo, un securable, una política» — el UNIQUE rechaza el segundo
//   ④ un adjunto CROSS-WORKSPACE es rechazado  ← la brecha que un FK no cierra
//   ⑤ un securable inexistente es rechazado
//   ⑥ el tipo de una política con adjuntos vivos está CONGELADO
//   ⑦ la herencia resuelve de verdad sobre una cadena real del warehouse
//
// TODO ocurre dentro de UNA transacción que termina en ROLLBACK: se ejercitan
// las guardas con escrituras reales y no queda ni una fila. «Una guarda que no
// se ha visto fallar no es una guarda» — así que aquí se la ve fallar.
//
// Correr:  npx dotenv -e .env.local -- npx tsx scripts/governance/policy-gate.ts
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { resolveEffectivePolicies, type AttachedPolicy, type SecurableRef } from '../../lib/governance/policy';

let pass = 0;
let fail = 0;

function ok(label: string, detail = ''): void {
  pass++;
  console.log(`   ✅ ${label}${detail ? ` — ${detail}` : ''}`);
}
function ko(label: string, detail = ''): void {
  fail++;
  console.log(`   ❌ ${label}${detail ? ` — ${detail}` : ''}`);
}

/** Ejecuta algo que DEBE fallar. Verde si el error casa con el patrón. */
async function mustReject(c: Client, label: string, sql: string, params: unknown[], pattern: RegExp): Promise<void> {
  await c.query('SAVEPOINT sp');
  try {
    await c.query(sql, params as never[]);
    await c.query('ROLLBACK TO SAVEPOINT sp');
    ko(label, 'NO falló — la guarda no está aplicando');
  } catch (e) {
    await c.query('ROLLBACK TO SAVEPOINT sp');
    const msg = (e as Error).message;
    if (pattern.test(msg)) ok(label, msg.split('\n')[0]!.slice(0, 90));
    else ko(label, `falló por otra razón: ${msg.slice(0, 120)}`);
  }
}

async function main(): Promise<void> {
  const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  console.log('═══ C1 · GATE DE LA ENTIDAD POLICY ═══\n');

  // ── ① existencia ──────────────────────────────────────────────
  console.log('① Las tablas y sus guardas');
  const objs = await c.query(`
    select
      (select count(*) from information_schema.tables
        where table_schema='public' and table_name in ('policies','policy_attachments'))::int as tablas,
      (select count(*) from pg_indexes
        where schemaname='public' and indexname='policy_attachments_one_per_type')::int as uniq,
      (select count(*) from pg_trigger
        where tgname in ('policy_attachments_stamp','policies_type_frozen'))::int as triggers`);
  const o = objs.rows[0];
  o.tablas === 2 ? ok('las 2 tablas existen') : ko('faltan tablas', `${o.tablas}/2 — ¿migración 20261266 sin aplicar?`);
  o.uniq === 1 ? ok('el UNIQUE por tipo existe') : ko('falta policy_attachments_one_per_type');
  o.triggers === 2 ? ok('los 2 triggers existen') : ko('faltan triggers', `${o.triggers}/2`);
  if (o.tablas !== 2) { await c.end(); process.exit(1); }

  // ── material real del warehouse ───────────────────────────────
  const seed = await c.query(`
    select d.id as dataset_id, d.workspace_id, s.id as schema_id, s.catalog_id
      from datasets d join schemas s on s.id = d.schema_id
     limit 1`);
  if (seed.rowCount === 0) { console.log('\n(sin datasets con schema — no hay cadena que probar)'); await c.end(); return; }
  const { dataset_id, workspace_id, schema_id, catalog_id } = seed.rows[0];

  const otherWs = await c.query('select id from workspaces where id <> $1 limit 1', [workspace_id]);

  console.log('\n   cadena de prueba:');
  console.log(`   workspace ${workspace_id}\n   └ catalog ${catalog_id}\n     └ schema ${schema_id}\n       └ dataset ${dataset_id}`);

  // ── todo lo que sigue, dentro de una transacción que se deshace ──
  await c.query('BEGIN');

  const P = async (name: string, type: string, content: object, enabled = true): Promise<string> => {
    const r = await c.query(
      `insert into policies (workspace_id, name, type, content, enabled, created_by)
       values ($1,$2,$3,$4::jsonb,$5,'policy-gate') returning id`,
      [workspace_id, name, type, JSON.stringify(content), enabled],
    );
    return r.rows[0].id as string;
  };
  const A = async (policyId: string, kind: string, id: string) =>
    c.query(
      `insert into policy_attachments (policy_id, securable_kind, securable_id, policy_type, workspace_id, created_by)
       values ($1,$2,$3,'SE-DEBE-SOBREESCRIBIR','00000000-0000-0000-0000-000000000000','policy-gate')`,
      [policyId, kind, id],
    );

  const catRet = await P('gate-cat-retention', 'retention', { softDeleteDays: 90 });
  const dsRet = await P('gate-ds-retention', 'retention', { softDeleteDays: 7 });
  const wsEg = await P('gate-ws-egress', 'egress', { mode: 'audit', allow: [{ kind: 'region', value: 'eu' }] });

  // ── ② el trigger estampa ──────────────────────────────────────
  console.log('\n② El trigger estampa lo denormalizado');
  await A(catRet, 'catalog', catalog_id);
  const stamped = await c.query(
    'select policy_type, workspace_id from policy_attachments where policy_id=$1', [catRet]);
  const s0 = stamped.rows[0];
  s0.policy_type === 'retention'
    ? ok('policy_type estampado', `el llamante mandó basura y quedó 'retention'`)
    : ko('policy_type NO estampado', String(s0.policy_type));
  s0.workspace_id === workspace_id
    ? ok('workspace_id estampado desde la política')
    : ko('workspace_id NO estampado', String(s0.workspace_id));

  // ── ③ un tipo, un securable, una política ─────────────────────
  console.log('\n③ Un tipo, un securable, UNA política');
  const dup = await P('gate-cat-retention-2', 'retention', { softDeleteDays: 1 });
  await mustReject(c, 'rechaza una 2ª retention en el mismo catálogo',
    `insert into policy_attachments (policy_id, securable_kind, securable_id, policy_type, workspace_id)
     values ($1,'catalog',$2,'x','${workspace_id}')`,
    [dup, catalog_id], /policy_attachments_one_per_type|duplicate key/i);

  // ── ④ cross-workspace ─────────────────────────────────────────
  console.log('\n④ La brecha de tenencia que un FK no puede cerrar');
  if (otherWs.rowCount === 0) {
    ko('no hay un segundo workspace — la guarda de tenencia NO se ha visto fallar');
  } else {
    // El securable ajeno preferido es un dataset; si el otro workspace no tiene
    // ninguno, se usa EL WORKSPACE MISMO, que siempre existe y también es
    // securable. Esta guarda no se puede dejar sin ejercitar: es la única que
    // separa inquilinos, y una guarda que no se ha visto fallar no es una guarda.
    const foreignDs = await c.query(
      'select id from datasets where workspace_id=$1 limit 1', [otherWs.rows[0].id]);
    const [kind, id] = foreignDs.rowCount
      ? ['dataset', foreignDs.rows[0].id as string]
      : ['workspace', otherWs.rows[0].id as string];
    await mustReject(c, `rechaza adjuntar a un ${kind} de OTRO workspace`,
      `insert into policy_attachments (policy_id, securable_kind, securable_id, policy_type, workspace_id)
       values ($1,$2,$3,'x','${workspace_id}')`,
      [dsRet, kind, id], /cross-workspace/i);
  }

  // ── ⑤ securable inexistente ───────────────────────────────────
  console.log('\n⑤ Securable inexistente');
  await mustReject(c, 'rechaza un dataset que no existe',
    `insert into policy_attachments (policy_id, securable_kind, securable_id, policy_type, workspace_id)
     values ($1,'dataset','00000000-0000-0000-0000-0000000000ff','x','${workspace_id}')`,
    [dsRet], /no existe/i);

  // ── ⑥ el tipo congelado ───────────────────────────────────────
  console.log('\n⑥ El tipo, congelado mientras haya adjuntos');
  await mustReject(c, 'rechaza cambiar el tipo de una política adjuntada',
    `update policies set type='compaction' where id=$1`, [catRet], /no se puede cambiar el tipo/i);

  // ── ⑦ la herencia, sobre la cadena real ───────────────────────
  console.log('\n⑦ La herencia resuelve sobre una cadena real');
  await A(dsRet, 'dataset', dataset_id);
  await A(wsEg, 'workspace', workspace_id);

  const chain: SecurableRef[] = [
    { kind: 'workspace', id: workspace_id },
    { kind: 'catalog', id: catalog_id },
    { kind: 'schema', id: schema_id },
    { kind: 'dataset', id: dataset_id },
  ];
  const rows = await c.query(
    `select a.securable_kind, a.securable_id, p.id, p.workspace_id, p.name, p.description, p.type, p.content, p.enabled
       from policy_attachments a join policies p on p.id = a.policy_id
      where a.securable_id = any($1::uuid[])`,
    [chain.map((s) => s.id)],
  );
  const attached: AttachedPolicy[] = rows.rows.map((r: any) => ({
    securable: { kind: r.securable_kind, id: r.securable_id },
    policy: {
      id: r.id, workspaceId: r.workspace_id, name: r.name,
      description: r.description ?? '', type: r.type, content: r.content, enabled: r.enabled,
    },
  }));
  const eff = resolveEffectivePolicies(chain, attached);

  const ret = eff.find((e) => e.type === 'retention');
  ret && ret.policy.id === dsRet && !ret.inherited
    ? ok('retention: gana la del DATASET (7d) sobre la del catálogo (90d)')
    : ko('retention mal resuelta', JSON.stringify(ret?.policy.content));

  const eg = eff.filter((e) => e.type === 'egress');
  eg.length === 1 && eg[0]!.inherited
    ? ok('egress: se HEREDA del workspace', `source=${eg[0]!.source.kind}`)
    : ko('egress mal resuelta', `${eg.length} efectivas`);

  // el enmascarado, en vivo
  await c.query('update policies set enabled=false where id=$1', [dsRet]);
  const rows2 = await c.query(
    `select a.securable_kind, a.securable_id, p.id, p.workspace_id, p.name, p.description, p.type, p.content, p.enabled
       from policy_attachments a join policies p on p.id = a.policy_id
      where a.securable_id = any($1::uuid[])`,
    [chain.map((s) => s.id)],
  );
  const eff2 = resolveEffectivePolicies(chain, rows2.rows.map((r: any) => ({
    securable: { kind: r.securable_kind, id: r.securable_id },
    policy: {
      id: r.id, workspaceId: r.workspace_id, name: r.name,
      description: r.description ?? '', type: r.type, content: r.content, enabled: r.enabled,
    },
  })));
  eff2.some((e) => e.type === 'retention')
    ? ko('el enmascarado NO funciona — sigue habiendo retention efectiva')
    : ok('enabled:false en el dataset ENMASCARA la retención heredada');

  // ── deshacer ──────────────────────────────────────────────────
  await c.query('ROLLBACK');
  const left = await c.query('select count(*)::int n from policies');
  left.rows[0].n === 0
    ? ok('\n   el ROLLBACK no dejó ni una fila')
    : ko('\n   quedaron filas tras el rollback', String(left.rows[0].n));

  await c.end();
  console.log(`\n═══ ${pass} verdes · ${fail} rojos ═══`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
