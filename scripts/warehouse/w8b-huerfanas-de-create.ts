#!/usr/bin/env tsx
// ⭐⭐ W·8·b · ¿DEJA HUÉRFANAS CADA `CREATE` FALLIDO?
//
// El defecto A crea la tabla y contesta 500. La cara, al ver el error, deshace la
// materialización en Index (W4·3) — pero **la tabla ya está en el catálogo**. Si es así,
// cada intento fallido deja una tabla que Index no conoce: exactamente la clase de
// huérfana que el cutover se propuso no arrastrar.
//
// ⚠️ Sólo LEE.

import { upstreamBase, upstreamToken } from '@/lib/governance/catalog-upstream';
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';
import supabaseAdmin from '@/lib/db/client';

const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const NIVEL = '\x1F';

async function main(): Promise<void> {
  const base = upstreamBase();
  const tok = await upstreamToken();
  const cat = prefijoDeCara(WS.replace(/-/g, '').toLowerCase());

  const { data } = await supabaseAdmin.from('datasets')
    .select('id, iceberg_namespace').eq('workspace_id', WS).limit(1000);
  const conocidos = new Set((data ?? []).map((d) => `ds_${String(d.id).replace(/-/g, '').toLowerCase()}`));
  const nss = [...new Set((data ?? []).map((d) => String(d.iceberg_namespace)))].filter((n) => n && n !== 'null');

  console.log(`\n⭐⭐ W·8·b · huérfanas en el catálogo nuevo\n   Index conoce ${conocidos.size} tablas\n`);
  let total = 0; const huerfanas: string[] = [];
  for (const ns of nss) {
    const r = await fetch(`${base}/v1/${cat}/namespaces/${encodeURIComponent(ns.split('.').join(NIVEL))}/tables`,
      { headers: { authorization: `Bearer ${tok}` } });
    if (!r.ok) continue;
    const ids: Array<{ name: string }> = ((await r.json()) as any).identifiers ?? [];
    total += ids.length;
    for (const i of ids) if (!conocidos.has(i.name.toLowerCase())) huerfanas.push(`${ns}.${i.name}`);
  }
  console.log(`   el catálogo tiene ${total} tablas en esos namespaces`);
  console.log(`   ⚠️ SIN dueño en Index: ${huerfanas.length}`);
  for (const h of huerfanas) console.log(`      ${h}`);
  console.log('');
}
main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
