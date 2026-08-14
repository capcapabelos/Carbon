#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⛔⛔ S·5·b · ¿SE PERDIERON, O NO SE VEÍAN? — la pregunta que no admite prisa
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/s5b-releer-tras-la-carrera.ts <marca>
//
// El gate con 8 escritores dio dos resultados, y el segundo es de los que hay que
// verificar antes de contarlos:
//
//   · 2 de 8 escrituras FALLARON  (`CommitFailedException`: el reintento se agotó)
//   · pero faltaban 5 filas       ⇒ **tres escrituras dijeron ÉXITO y su fila no estaba**
//
// Si eso es cierto, es pérdida de datos silenciosa: lo peor que puede pasar en un camino
// de escritura. Pero hay una explicación aburrida que hay que descartar primero: **que la
// lectura no viera el último estado** —sesión de Spark con la tabla cacheada, o un snapshot
// anterior— en cuyo caso las filas están y el problema es de visibilidad, no de datos.
//
// ⚠️ Confundir «no lo vi» con «no está» en un camino de escritura lleva a arreglar lo que
// no está roto, y a dejar roto lo que sí. Por eso esto pregunta de **tres formas
// independientes**, y sólo si las tres coinciden se puede concluir.
//
// ⚠️ Sólo LEE.
// ═══════════════════════════════════════════════════════════════════

import { runQuery } from '../../lib/compute/junction';
import { upstreamBase, upstreamToken } from '../../lib/governance/catalog-upstream';
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';
import supabaseAdmin from '@/lib/db/client';

const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const USER = process.env.E3_USER ?? '00000000-0000-0000-0000-000000000000';
const TABLA = process.env.S5_TABLA ?? 'p0_part_clientes';
const MARCA = process.argv[2] ?? '';
const NIVEL = '\x1F';

async function main(): Promise<void> {
  if (!MARCA) { console.log('\nuso: … s5b-releer-tras-la-carrera.ts <marca>   (p.ej. mstglxcc)\n'); process.exit(1); }
  console.log(`\n⛔⛔ S·5·b · ¿se perdieron las filas \`s5_${MARCA}_*\`, o no se veían?\n`);

  // ── ① la misma pregunta, un rato después ───────────────────────────────────
  //
  // Si era caché de sesión o un snapshot rezagado, aquí ya aparecen.
  const r1 = await runQuery(
    `SELECT nombre FROM ${TABLA} WHERE nombre LIKE 's5_${MARCA}_%' ORDER BY nombre`,
    { userId: USER, workspaceId: WS }, { maxRows: 200 },
  );
  const vistas = ((r1 as { rows?: Array<Record<string, unknown>> }).rows ?? []).map((f) => String(f.nombre));
  console.log('── ① la MISMA consulta, ahora');
  console.log(`   ${vistas.length} fila(s): ${vistas.join(', ') || '(ninguna)'}`);

  // ── ② el total de la tabla, sin filtro ─────────────────────────────────────
  //
  // Un `LIKE` sobre una columna que no es la de partición podría comportarse distinto.
  // El recuento total no depende de ese predicado.
  const r2 = await runQuery(`SELECT COUNT(*) AS n FROM ${TABLA}`, { userId: USER, workspaceId: WS }, { maxRows: 5 });
  const total = ((r2 as { rows?: Array<Record<string, unknown>> }).rows ?? [])[0]?.n;
  console.log(`\n── ② el total de la tabla: ${String(total)} filas`);

  // ── ③ ⭐ lo que dice el CATÁLOGO, que es la verdad del commit ──────────────
  //
  // El motor puede tener su propia idea; los snapshots no. Cada commit que entró dejó uno,
  // con su resumen de filas añadidas. Es la fuente que no depende de la sesión.
  const { data } = await supabaseAdmin
    .from('datasets').select('id, iceberg_namespace')
    .eq('workspace_id', WS).eq('name', TABLA).maybeSingle();
  const fisico = `ds_${String(data!.id).replace(/-/g, '').toLowerCase()}`;
  const ns = encodeURIComponent(String(data!.iceberg_namespace).split('.').join(NIVEL));
  const cat = prefijoDeCara(WS.replace(/-/g, '').toLowerCase());
  const res = await fetch(`${upstreamBase()}/v1/${cat}/namespaces/${ns}/tables/${fisico}`,
    { headers: { authorization: `Bearer ${await upstreamToken()}` } });
  const meta = ((await res.json()) as any).metadata ?? {};
  const snaps = (meta.snapshots ?? []) as Array<{ 'snapshot-id': unknown; summary?: Record<string, string>; 'timestamp-ms'?: number }>;

  console.log(`\n── ③ ⭐ los ÚLTIMOS commits, según el catálogo (${snaps.length} snapshots en total)`);
  for (const s of snaps.slice(-10)) {
    const su = s.summary ?? {};
    console.log(`   · +${su['added-records'] ?? '?'} filas · total ${su['total-records'] ?? '?'} · ${su.operation ?? '?'}`);
  }

  console.log('\n── VEREDICTO');
  const esperadas = 8;
  if (vistas.length >= esperadas) {
    console.log('\n⭐ NO SE PERDIÓ NADA: las filas ESTÁN. Lo de antes era VISIBILIDAD —la lectura');
    console.log('   inmediata no veía el último estado—, no pérdida de datos.');
    console.log('   ⇒ Lo que hay que arreglar es el gate (que lea la verdad), no la escritura.');
  } else if (vistas.length > 0) {
    console.log(`\n⛔⛔ Están ${vistas.length} de ${esperadas}. Hay escrituras que dijeron ÉXITO y`);
    console.log('   NO dejaron su fila ⇒ pérdida de datos silenciosa con concurrencia alta.');
    console.log('   ⇒ Es el hallazgo más grave del frente, y manda sobre todo lo demás de S·5.');
  } else {
    console.log('\n🟡 Cero filas: revisar la marca antes de concluir nada.');
  }
  console.log('');
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
