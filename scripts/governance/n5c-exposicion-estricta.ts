#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ N·5·c — ¿A QUIÉN ROMPE EL RÉGIMEN ESTRICTO?
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/n5c-exposicion-estricta.ts
//
// ── POR QUÉ SE MIDE ANTES DE ENCENDER ───────────────────────────────────────
//
// `estricta` **rompe queries que hoy funcionan**, y eso no es un efecto colateral: es
// el punto. Pero «rompe algunas» no es una decisión — hay que saber CUÁNTAS y CUÁLES.
//
// El riesgo real no son las coordenadas inventadas (ésas deben fallar): es que **una
// tabla no tenga clave cualificada** en el catálogo. Si un dataset sólo se registra por
// su nombre pelado, `estricta` haría fallar TODO write cualificado contra él —
// incluido el correcto. Ése sería el daño, y es el que hay que descartar.
//
//   ① ¿cuántos datasets tienen clave CUALIFICADA en el catálogo?
//   ② ⭐ los que NO la tienen — ésos son los que romperían
//   ③ los homónimos: cuántos quedan desambiguados por su coordenada
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '../../lib/db/client';
import { buildWarehouseCatalog, resolveCatalogRef } from '../../lib/warehouse/query/catalog';

async function main(): Promise<void> {
  const { data: refs } = (await supabaseAdmin
    .from('datasets').select('workspace_id, created_by')
    .not('created_by', 'is', null).limit(1)) as any;
  const ref = (refs ?? [])[0];
  if (!ref) { console.error('⛔ sin identidad'); process.exit(3); }

  console.log(`\n⭐⭐ N·5·c · ¿a quién rompe el régimen estricto?   ws=${String(ref.workspace_id).slice(0, 8)}\n`);

  const cat = await buildWarehouseCatalog({ userId: ref.created_by, workspaceId: ref.workspace_id });

  // Las claves del catálogo: las cualificadas llevan al menos dos puntos.
  const claves = [...(cat as Map<string, any>).keys()];
  const cualificadas = claves.filter((k) => k.split('.').length >= 3);
  const porId = new Map<string, string[]>();
  for (const k of cualificadas) {
    const e = (cat as Map<string, any>).get(k);
    if (e?.id) porId.set(e.id, [...(porId.get(e.id) ?? []), k]);
  }

  const { data: ds } = (await supabaseAdmin
    .from('datasets').select('id, name, iceberg_namespace, schema_id')
    .eq('workspace_id', ref.workspace_id)) as any;

  // ⚠️⚠️ «Sin clave cualificada» NO es lo mismo que «se rompería». Hay que separar:
  //   · el dataset **no está en el catálogo** ⇒ hoy YA no resuelve por ningún nombre,
  //     así que `estricta` no le quita nada;
  //   · el dataset **está** pero sólo por su nombre pelado ⇒ ÉSE es el que rompería.
  // Contarlos juntos daría un número alarmante y falso — la primera versión lo hacía.
  const idsEnCatalogo = new Set([...(cat as Map<string, any>).values()].map((e: any) => e?.id).filter(Boolean));
  const fuera = (ds ?? []).filter((d: any) => !idsEnCatalogo.has(d.id));
  const sinCualificar = (ds ?? []).filter((d: any) => idsEnCatalogo.has(d.id) && !porId.has(d.id));
  console.log(`  ① datasets en INDEX .................. ${(ds ?? []).length}`);
  console.log(`  ① de ésos, EN EL CATÁLOGO ............ ${idsEnCatalogo.size}   (${fuera.length} fuera: hoy ya no resuelven)`);
  console.log(`  ① con clave CUALIFICADA .............. ${porId.size}`);
  console.log(`  ② ⭐ SIN clave cualificada ............ ${sinCualificar.length}${sinCualificar.length ? '   ⚠️ éstos romperían' : '   ✅'}`);
  for (const d of sinCualificar.slice(0, 12)) {
    console.log(`       ${String(d.name).slice(0, 30).padEnd(32)} ns=${JSON.stringify(d.iceberg_namespace)} schema_id=${d.schema_id ? 'sí' : 'NO'}`);
  }

  // ③ los homónimos: ¿los desambigua su coordenada?
  const porNombre = new Map<string, any[]>();
  for (const d of ds ?? []) {
    const k = String(d.name).toLowerCase();
    porNombre.set(k, [...(porNombre.get(k) ?? []), d]);
  }
  const homonimos = [...porNombre].filter(([, v]) => v.length > 1);
  console.log(`\n  ③ nombres con homónimo ............... ${homonimos.length}`);
  let desambiguados = 0;
  for (const [nombre, lista] of homonimos) {
    // ⭐ La prueba real: ¿resuelve cada uno por SU clave cualificada, y a SÍ MISMO?
    const ok = lista.every((d: any) => {
      const claves = porId.get(d.id) ?? [];
      return claves.some((k) => resolveCatalogRef(cat as any, k, 'estricta')?.id === d.id);
    });
    if (ok) desambiguados++;
    console.log(`       ${nombre.padEnd(24)} ${lista.length}×  ${ok ? '✅ cada uno por su coordenada' : '⛔ NO se desambiguan'}`);
  }

  console.log(`\n${'─'.repeat(72)}`);
  const seguro = sinCualificar.length === 0;
  console.log(seguro
    ? `  🏁 SEGURO — los ${porId.size} datasets tienen clave cualificada, y ${desambiguados}/${homonimos.length}\n     homónimos quedan desambiguados por su coordenada. Estricta no rompe lo correcto.`
    : `  ⚠️ ${sinCualificar.length} datasets NO tienen clave cualificada: un write cualificado\n     contra ellos fallaría AUNQUE la coordenada fuera la buena.`);
  console.log(`${'─'.repeat(72)}\n`);
  process.exit(seguro ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(2); });
