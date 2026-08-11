#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ N·3·d — EL CONTROL NEGATIVO DEL CANARY
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/n3d-control-negativo.ts
//
// N·3·c dejó VERDE el régimen opaco para UN workspace. Eso, solo, no demuestra que
// el canary sea un canary: demuestra que el camino nuevo funciona. Falta la otra
// mitad —**que el camino VIEJO siga intacto para todos los demás**—, y sin ella no se
// puede distinguir «canary» de «cambio global que resultó bien».
//
// Es la misma regla que hizo verde a P·6: sin el control ③ («el defecto es real»),
// el ① sólo probaba que la puerta rechaza *algo*.
//
// ── LO QUE AFIRMA, SIN ESCRIBIR NADA ────────────────────────────────────────
//   ① el acuñador ACUÑA para el workspace del canary
//   ② el acuñador NO acuña para cualquier otro                    ← el control
//   ③ los datasets YA EXISTENTES conservan su namespace (el canary no los toca)
//   ④ sin `LAKEHOUSE_ENV`, no acuña para NADIE — ni para el del canary
//
// ⚠️ En frío a propósito: crear una tabla en un workspace ajeno para probar un
// control dejaría una huérfana en el inquilino de otro. El acuñador es una función
// PURA de (workspace, entorno), así que se le puede preguntar sin escribir.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '../../lib/db/client';
import { opaqueNamespaceFor } from '../../lib/lakehouse/opaque-namespace';

const CANARY = process.env.N3D_CANARY ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
/** El entorno TAL COMO LO TIENE LA CARA, no el mío: el que estampa es el desplegado. */
const ENTORNO_CARA = { LAKEHOUSE_ENV: 'prod', LAKEHOUSE_OPAQUE_NS_WORKSPACES: CANARY } as never;

async function main(): Promise<void> {
  console.log('\n⭐⭐ N·3·d · el control negativo del canary\n');
  const fallos: string[] = [];

  // ① y ② — el acuñador discrimina
  const delCanary = opaqueNamespaceFor(CANARY, ENTORNO_CARA);
  console.log(`  ① acuña para el canary ............ ${delCanary ? `SÍ ✅  ${delCanary}` : 'NO ⛔'}`);
  if (!delCanary) fallos.push('① el canary no acuña: N·3·c no estaría activo');

  const { data: otros } = (await supabaseAdmin
    .from('workspaces').select('id, name').neq('id', CANARY).limit(5)) as any;
  if (!(otros ?? []).length) { console.error('⛔ no hay otro workspace con el que controlar'); process.exit(3); }

  let contaminados = 0;
  for (const w of otros ?? []) {
    const ns = opaqueNamespaceFor(w.id, ENTORNO_CARA);
    if (ns) contaminados++;
    console.log(`  ② ${String(w.name ?? '').slice(0, 20).padEnd(22)} ${ns ? `⛔ ACUÑA ${ns}` : 'no acuña ✅'}`);
  }
  if (contaminados) fallos.push(`② el canary alcanza a ${contaminados} workspaces que no lo pidieron`);

  // ③ — lo ya escrito no se toca. El canary decide dónde NACE una tabla, no dónde
  //     vive una que ya nació: `datasets.iceberg_namespace` está pineado.
  const { data: viejos } = (await supabaseAdmin
    .from('datasets').select('iceberg_namespace')
    .eq('workspace_id', CANARY)
    .not('iceberg_namespace', 'is', null)
    .limit(500)) as any;
  const cuenta = new Map<string, number>();
  for (const d of viejos ?? []) cuenta.set(d.iceberg_namespace, (cuenta.get(d.iceberg_namespace) ?? 0) + 1);
  const espejo = [...cuenta].filter(([ns]) => ns !== delCanary).reduce((a, [, n]) => a + n, 0);
  console.log(`\n  ③ datasets del canary que conservan el ESPEJO ... ${espejo}   ${espejo > 0 ? '✅ (no se tocaron)' : '⚠️ ninguno: el control no discrimina'}`);
  for (const [ns, n] of [...cuenta].sort((a, b) => b[1] - a[1]).slice(0, 5)) {
    console.log(`       ${String(n).padStart(4)}  ${ns}${ns === delCanary ? '   ← nacidos con el canary' : ''}`);
  }
  if (espejo === 0) fallos.push('③ sin datasets en el régimen viejo, el control no demuestra nada');

  // ④ — el fail-safe manda sobre el canary
  const sinEntorno = opaqueNamespaceFor(CANARY, { LAKEHOUSE_OPAQUE_NS_WORKSPACES: CANARY } as never);
  console.log(`\n  ④ sin LAKEHOUSE_ENV no acuña ni el canary ....... ${sinEntorno === null ? 'SÍ ✅' : `NO ⛔ (${sinEntorno})`}`);
  if (sinEntorno !== null) fallos.push('④ el fail-safe no manda sobre el canary');

  console.log(`\n${'─'.repeat(72)}`);
  console.log(fallos.length
    ? `  ⛔ el canary NO está acotado:\n${fallos.map((f) => `     · ${f}`).join('\n')}`
    : '  🏁 ACOTADO — el régimen nuevo alcanza sólo al canary, y lo ya escrito no se toca.');
  console.log(`${'─'.repeat(72)}\n`);
  process.exit(fallos.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
