#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ P·0·b · ¿VALE CUALQUIER PARTICIÓN, O SÓLO `identity`?
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/p0b-que-transformacion-resuelve.ts
//
// P·0 midió que `identity(cliente_id)` deja el residual en `true`. De ahí se puede caer
// en la generalización cómoda —«basta con particionar por esa columna»— y **es falsa por
// construcción**: una transformación no inyectiva mete valores distintos en la misma
// partición, así que saber la partición NO decide el predicado.
//
//   identity(cliente_id)  ·  cliente_id = 1  →  la partición ES el valor      ⇒ decidible
//   bucket(4, cliente_id) ·  cliente_id = 1  →  en el bucket 3 hay más ids    ⇒ NO decidible
//
// La diferencia importa **para lo que se le dirá al usuario**: si el diagnóstico dice
// «particiona por `cliente_id`» y alguien lo hace con `bucket`, la tabla seguirá sin
// servirse y el consejo habrá sido peor que no darlo.
//
// ⇒ Esto mide cuál de las dos afirmaciones se puede escribir en el código.
//
// ⚠️ **ESCRIBE**: crea `p0_bucket_clientes` (idempotente). Se queda: no hay `TABLE_DROP`.
// ═══════════════════════════════════════════════════════════════════

import { runQuery, QueryRejectedError } from '../../lib/compute/junction';
import { tieneResidualPendiente } from '../../lib/governance/scan-plan';
import { upstreamBase, upstreamToken } from '../../lib/governance/catalog-upstream';
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';
import supabaseAdmin from '@/lib/db/client';

const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const USER = process.env.E3_USER ?? '00000000-0000-0000-0000-000000000000';
const TABLA = process.env.P0B_TABLA ?? 'p0_bucket_clientes';
const NIVEL = '\x1F';

async function corre(sql: string): Promise<{ ok: boolean; error?: string }> {
  try {
    await runQuery(sql, { userId: USER, workspaceId: WS }, { maxRows: 20 });
    return { ok: true };
  } catch (e) {
    const msg = e instanceof QueryRejectedError ? e.message : (e as Error)?.message ?? String(e);
    return { ok: false, error: msg.replace(/\s+/g, ' ').slice(0, 240) };
  }
}

async function main(): Promise<void> {
  const tok = await upstreamToken();
  console.log('\n⭐⭐ P·0·b · ¿vale cualquier partición, o sólo `identity`?\n');

  const { data: previo } = await supabaseAdmin
    .from('datasets').select('id').eq('workspace_id', WS).eq('name', TABLA).maybeSingle();
  if (!previo?.id) {
    const sql = `CREATE TABLE ${TABLA} (cliente_id BIGINT, nombre STRING) PARTITIONED BY (bucket(4, cliente_id))`;
    const r = await corre(sql);
    console.log(`   ${r.ok ? '✅' : '⛔'} \`${sql}\``);
    if (!r.ok) console.log(`        ${r.error}`);
  } else {
    console.log(`   ↺ \`${TABLA}\` ya existe — se reutiliza`);
  }

  // Ocho clientes: con 4 buckets, alguno comparte partición con otro — que es el punto.
  const m = await corre(
    `MERGE INTO ${TABLA} t USING (` +
    [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `SELECT ${i}L AS cliente_id, 'c${i}' AS nombre`).join(' UNION ALL ') +
    `) s ON t.cliente_id = s.cliente_id WHEN NOT MATCHED THEN INSERT *`,
  );
  console.log(`   ${m.ok ? '✅' : '⛔'} relleno por MERGE${m.ok ? '' : ` · ${m.error}`}`);

  const { data } = await supabaseAdmin
    .from('datasets').select('id, iceberg_namespace')
    .eq('workspace_id', WS).eq('name', TABLA).maybeSingle();
  if (!data?.id) { console.log('\n⛔ la tabla no está en Index\n'); process.exit(1); }

  const cat = prefijoDeCara(WS.replace(/-/g, '').toLowerCase());
  const ns = encodeURIComponent(String(data.iceberg_namespace).split('.').join(NIVEL));
  const url = `${upstreamBase()}/v1/${cat}/namespaces/${ns}/tables/ds_${String(data.id).replace(/-/g, '').toLowerCase()}`;

  const meta = await fetch(url, { headers: { authorization: `Bearer ${tok}` } });
  const spec = ((await meta.json()) as any).metadata?.['partition-specs'] ?? [];
  console.log(`\n   partition-specs: ${JSON.stringify(spec.flatMap((s: any) => s.fields ?? []))}`);

  const plan = async (cuerpo: unknown) => {
    const r = await fetch(`${url}/scan`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' },
      body: JSON.stringify(cuerpo),
    });
    const j = (await r.json()) as { 'plan-tasks'?: string[] };
    const tareas = (j['plan-tasks'] ?? [])
      .map((t) => { try { return JSON.parse(t) as Record<string, unknown>; } catch { return null; } })
      .filter((t): t is Record<string, unknown> => t !== null);
    return tareas;
  };

  const sin = await plan({ select: ['*'] });
  const con = await plan({ select: ['*'], filter: { type: 'eq', term: 'cliente_id', value: 1 } });
  const pendiente = tieneResidualPendiente(con);

  console.log(`\n   con \`bucket(4, cliente_id)\` y \`cliente_id = 1\`:`);
  console.log(`      ${sin.length} tarea(s) → ${con.length} tarea(s)`);
  console.log(`      residuales: ${JSON.stringify(con.map((t) => t['residual-filter']))}`);
  console.log(`      ⇒ residual pendiente: ${pendiente ? 'SÍ' : 'NO'}`);

  console.log('\n── VEREDICTO');
  if (pendiente) {
    console.log('\n⭐⭐ SÓLO `identity` RESUELVE. `bucket` poda pero deja residuo, porque la');
    console.log('   partición no determina el valor. ⇒ El diagnóstico tiene que exigir');
    console.log('   `identity(columna)`, no «alguna partición sobre esa columna».');
  } else {
    console.log('\n🟡 `bucket` también resuelve — la regla puede ser más laxa de lo previsto.');
    console.log('   ⚠️ Comprobar por qué antes de relajarla: puede ser que con 8 filas cada');
    console.log('      bucket tenga un solo valor y el residual salga limpio por accidente.');
  }
  console.log(`\n⚠️ Queda \`${TABLA}\`.\n`);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
