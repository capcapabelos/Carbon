#!/usr/bin/env tsx
// ⭐⭐⭐ F·0·c · EL ENDPOINT DE SCAN PLANNING, POR SU RUTA REAL
//
// F·0·b concluyó «lo anuncia y no lo sirve» tras probar 8 variantes de `/plan`. Estaba
// MAL: el jar de Gravitino 1.2.0 registra la ruta como **`{table}/scan`**, mientras su
// `/v1/config` la anuncia como `POST /v1/{prefix}/tables/{table}/plan` (el nombre de la
// spec). El servidor anuncia una ruta y sirve otra.
//
// ⚠️ Sólo LEE.
import { upstreamBase, upstreamToken } from '@/lib/governance/catalog-upstream';
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';
import supabaseAdmin from '@/lib/db/client';

const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const TABLA = process.env.E3_TABLA ?? 'bronze_clientes';
const NIVEL = '\x1F';

async function main(): Promise<void> {
  const base = upstreamBase(), tok = await upstreamToken();
  const cat = prefijoDeCara(WS.replace(/-/g, '').toLowerCase());
  const H = { authorization: `Bearer ${tok}`, 'content-type': 'application/json' };

  const { data } = await supabaseAdmin.from('datasets')
    .select('id, name, iceberg_namespace').eq('workspace_id', WS).eq('name', TABLA).maybeSingle();
  if (!data?.id) { console.log('sin diana'); process.exit(1); }
  const fisico = `ds_${String(data.id).replace(/-/g, '').toLowerCase()}`;
  const ns = String(data.iceberg_namespace).split('.').join(NIVEL);
  console.log(`\n⭐⭐⭐ F·0·c · ${TABLA} → ${fisico} en ${data.iceberg_namespace}\n`);

  for (const [etiqueta, ruta] of [
    ['⭐ /scan (la del JAR)', `/v1/${cat}/namespaces/${encodeURIComponent(ns)}/tables/${fisico}/scan`],
    ['/plan (la ANUNCIADA)', `/v1/${cat}/namespaces/${encodeURIComponent(ns)}/tables/${fisico}/plan`],
  ] as [string, string][]) {
    const r = await fetch(`${base}${ruta}`, { method: 'POST', headers: H, body: JSON.stringify({ select: ['*'] }) });
    const t = (await r.text()).replace(/\s+/g, ' ');
    console.log(`   ${r.status}  ${etiqueta}`);
    if (r.ok) {
      const j = JSON.parse(t);
      const tareas = (j['file-scan-tasks'] ?? []).length;
      console.log(`        ⭐ status=${j.status ?? '(sin campo)'} · file-scan-tasks=${tareas}`);
      console.log(`        ${t.slice(0, 260)}`);
    } else {
      console.log(`        ${t.slice(0, 200)}`);
    }
  }
  console.log('');
}
main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
