#!/usr/bin/env tsx
// ⭐⭐ W·6·b · SONDA — ¿dónde vive cada tabla del inquilino, y en qué catálogo?
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/w6b-sonda-prefijo.ts
//
// ── LO QUE ESTA SONDA DESCUBRIÓ, Y POR QUÉ EXISTE ───────────────────────────
// W·6 en seco censaba 0 tablas en el catálogo nuevo. Tres causas encadenadas, y las
// tres son la misma equivocación —dar por hecho que el catálogo se deja recorrer—:
//
//   ①  el separador de niveles en la URL es **0x1F**, no un punto;
//   ②  Gravitino **no enumera hijos**: `?parent=prod` devuelve `[["prod"]]`, el propio
//      namespace. Contra Lakekeeper el mismo código descubre 174 tablas. Un recorrido
//      que dependa de `parent` no baja nunca, y sale **0 sin un solo error**;
//   ③  y las tablas del inquilino **no están todas en un sitio**: `prod.w_<hex>` tiene
//      7, pero 84 viven en `main.default` — el namespace de antes del paradigma opaco.
//
// ⇒ **La lista de namespaces no se descubre: se PREGUNTA A INDEX**, que es quien la
// gobierna (`datasets.iceberg_namespace`). Es la coordenada que la cara usa para
// reenviar, así que censar por ella es censar por donde de verdad se busca.
//
// ⚠️ Sólo LEE.

import { upstreamBase, upstreamToken } from '@/lib/governance/catalog-upstream';
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';
import supabaseAdmin from '@/lib/db/client';

const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const BUSCADA = process.env.E3_TABLA ?? 'bronze_clientes';
/** El separador de niveles de la spec en la URL. Invisible: por eso va escapado. */
const NIVEL = '\x1F';

async function main(): Promise<void> {
  const base = upstreamBase();
  const tok = await upstreamToken();
  const cat = prefijoDeCara(WS.replace(/-/g, '').toLowerCase());
  const H = { authorization: `Bearer ${tok}` };
  console.log(`\n⭐⭐ W·6·b · catálogo del inquilino = ${cat}\n`);

  // ── ① lo que Index dice ─────────────────────────────────────────────────────
  const { data } = await supabaseAdmin
    .from('datasets')
    .select('id, name, iceberg_namespace')
    .eq('workspace_id', WS)
    .limit(1000);
  const filas = data ?? [];

  const porNs = new Map<string, number>();
  for (const d of filas) porNs.set(String(d.iceberg_namespace), (porNs.get(String(d.iceberg_namespace)) ?? 0) + 1);

  console.log('── ① los namespaces que INDEX gobierna para este inquilino');
  for (const [ns, n] of [...porNs].sort((a, b) => b[1] - a[1])) {
    console.log(`   ${String(n).padStart(4)}  ${ns}`);
  }

  const diana = filas.find((d) => d.name === BUSCADA);
  const fisico = diana ? `ds_${String(diana.id).replace(/-/g, '').toLowerCase()}` : '';
  console.log(`\n   diana: ${BUSCADA} → ${fisico || '(no está en Index)'} en ${diana?.iceberg_namespace ?? '—'}`);

  // ── ② ¿están de verdad ahí, en el catálogo nuevo? ───────────────────────────
  console.log('\n── ② el catálogo NUEVO, namespace a namespace (los de Index)');
  let total = 0;
  for (const ns of porNs.keys()) {
    if (!ns || ns === 'null') continue;
    const url = `${base}/v1/${cat}/namespaces/${encodeURIComponent(ns.split('.').join(NIVEL))}/tables`;
    const r = await fetch(url, { headers: H });
    if (!r.ok) { console.log(`   ${r.status}  ${ns}`); continue; }
    const ids: Array<{ name: string }> = (await r.json()).identifiers ?? [];
    total += ids.length;
    const hit = fisico && ids.some((i) => i.name?.toLowerCase() === fisico.toLowerCase());
    console.log(`   200  ${ns.padEnd(34)} ${String(ids.length).padStart(4)} tablas${hit ? '   ⭐ AQUÍ ESTÁ LA DIANA' : ''}`);
  }
  console.log(`\n   total en el catálogo nuevo: ${total}`);
  console.log('');
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
