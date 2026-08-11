#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ N·5 — ¿GOBIERNA ALGUIEN LA COORDENADA LÓGICA?
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/n5-coordenada-gobernada.ts
//
// Approach: docs/architecture/namespace-paradigm-approach.md §5 (N·5).
//
// ── POR QUÉ ES LA FASE QUE MÁS IMPORTA A LARGO PLAZO ────────────────────────
//
// Con N·3 cerrado, el namespace físico ya NO espeja la taxonomía. Eso es lo que se
// quería… y tiene una consecuencia que hay que mirar de frente: **la coordenada
// `catalog.schema` se queda sin respaldo físico**. Antes, escribir la coordenada
// equivocada fallaba de rebote (el namespace no existía); ahora todas las coordenadas
// de un workspace apuntan al mismo namespace opaco.
//
// ⇒ Si Index no la valida, `catalog.schema` es **un adorno con aspecto de frontera**,
// que es peor que no tenerlo: da una sensación de aislamiento que no existe.
//
// ── LO QUE MIDE ─────────────────────────────────────────────────────────────
//   ① una tabla creada en `test.test1` resuelve por SU coordenada          (debe ✅)
//   ② ⭐ la MISMA tabla nombrada con OTRA coordenada .....................  ¿resuelve?
//   ③ ⭐ y con una coordenada que NO EXISTE en Index ......................  ¿resuelve?
//
// ⚠️ ② y ③ son el defecto: si resuelven, el tercer nivel del nombre no gobierna nada.
// Este gate NO arregla: **mide**, y su salida dice si N·5 hace falta y cuánto.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '../../lib/db/client';
import { runQuery, QueryRejectedError } from '../../lib/compute/junction';

const CAT = process.env.N5_CATALOGO ?? 'test';
const SCH = process.env.N5_ESQUEMA ?? 'test1';

async function intenta(sql: string, principal: { userId: string; workspaceId: string }): Promise<string> {
  try {
    const r = await runQuery(sql, principal, { maxRows: 1 });
    return `RESUELVE (${r.totalRows} filas)`;
  } catch (e) {
    const m = e instanceof QueryRejectedError ? `${e.code}` : (e as Error).message.split('\n')[0];
    return `rechaza · ${String(m).slice(0, 90)}`;
  }
}

async function main(): Promise<void> {
  console.log('\n⭐⭐⭐ N·5 · ¿gobierna alguien la coordenada lógica?\n');

  const { data: refs } = (await supabaseAdmin
    .from('datasets').select('workspace_id, created_by')
    .not('created_by', 'is', null).limit(1)) as any;
  const ref = (refs ?? [])[0];
  if (!ref) { console.error('⛔ no hay dataset del que tomar identidad'); process.exit(3); }
  const principal = { userId: ref.created_by, workspaceId: ref.workspace_id };

  // Se REUSA una tabla que N·3 ya dejó en `test.test1`: crear otra sólo para medir
  // añadiría una huérfana más al censo, y el editor no puede soltarlas.
  const { data: ds } = (await supabaseAdmin
    .from('datasets').select('name, iceberg_namespace, schema_id')
    .eq('workspace_id', ref.workspace_id).like('name', 'n3_item_%')
    .order('created_at', { ascending: false }).limit(1)) as any;
  const tabla = (ds ?? [])[0];
  if (!tabla) { console.error(`⛔ no hay tabla de N·3 que reusar — corre antes n3-namespace-nuevo.ts`); process.exit(3); }

  console.log(`  tabla        : ${tabla.name}`);
  console.log(`  su coordenada: ${CAT}.${SCH}`);
  console.log(`  su namespace : ${tabla.iceberg_namespace}\n`);

  const casos: Array<[string, string]> = [
    ['① su propia coordenada', `SELECT * FROM ${CAT}.${SCH}.${tabla.name}`],
    ['② ⭐ OTRA coordenada existente', `SELECT * FROM main.default.${tabla.name}`],
    ['③ ⭐ una coordenada INVENTADA', `SELECT * FROM noexiste.tampoco.${tabla.name}`],
    ['④ el nombre PELADO', `SELECT * FROM ${tabla.name}`],
  ];
  const resultados: string[] = [];
  for (const [etiqueta, sql] of casos) {
    const r = await intenta(sql, principal);
    resultados.push(r);
    console.log(`  ${etiqueta.padEnd(34)} ${r}`);
  }

  // ── ⭐ Y AHORA EL OTRO RÉGIMEN, en la MISMA corrida ──────────────────────
  //
  // Medir sólo el actual diría «está roto» sin decir qué se gana al cambiarlo. Con
  // los dos lados en la misma salida, la decisión del owner deja de ser un salto de
  // fe: se ve exactamente qué query pasa a fallar y cuál sigue funcionando.
  console.log('');
  process.env.NS_COORDENADA = 'estricta';
  const estrictos: string[] = [];
  for (const [etiqueta, sql] of casos) {
    const r = await intenta(sql, principal);
    estrictos.push(r);
    console.log(`  [estricta] ${etiqueta.padEnd(34)} ${r}`);
  }
  delete process.env.NS_COORDENADA;

  const [e1, e2, e3, e4] = estrictos;
  const estrictaBien = e1!.startsWith('RESUELVE') && e4!.startsWith('RESUELVE')
    && !e2!.startsWith('RESUELVE') && !e3!.startsWith('RESUELVE');
  console.log(`
  ⇒ en ESTRICTA la coordenada gobierna: ${estrictaBien ? 'SÍ ✅' : 'NO ⛔'}`);

  // ── ⭐⭐⭐ Y LA PREGUNTA QUE SEPARA «NO FUNCIONA» DE «NO SE CONSULTA» ─────
  //
  // La estricta no cambió NADA en vivo mientras sus tests en frío pasan. Eso no es
  // «el régimen está roto»: es que **a la resolución no le llega la coordenada**.
  // `rewriteDottedFromRefs` la colapsa al último segmento en `duck-plan.ts:214`,
  // ANTES de que `resolveCatalogRef` vea nada — el propio código lo dice: *«colapsa
  // TODA coordenada al último segmento»*.
  //
  // ⇒ Distinguir las dos cosas es el trabajo de este bloque. Sin él, el gate diría
  // «la estricta no sirve» y mandaría a arreglar el sitio equivocado (§12·30: el
  // silencio no es evidencia).
  const { rewriteDottedFromRefs } = await import('../../lib/warehouse/query/sql-parse');
  const antes = `SELECT * FROM noexiste.tampoco.${tabla.name}`;
  const despues = rewriteDottedFromRefs(antes, 'spark' as never);
  const sobrevive = despues.includes('noexiste.tampoco.');
  console.log(`
  ⑤ ¿sobrevive la coordenada a la reescritura? ... ${sobrevive ? 'SÍ' : 'NO ⛔'}`);
  console.log(`       antes : ${antes}`);
  console.log(`       después: ${despues}`);

  const [uno, dos, tres] = resultados;
  console.log(`\n${'─'.repeat(72)}`);
  const gobernada = uno!.startsWith('RESUELVE') && !dos!.startsWith('RESUELVE') && !tres!.startsWith('RESUELVE');
  if (gobernada) {
    console.log('  🏁 GOBERNADA — sólo la coordenada correcta resuelve.');
  } else {
    console.log('  ⛔ NO GOBERNADA — el tercer nivel del nombre es DECORATIVO:');
    if (dos!.startsWith('RESUELVE')) console.log('     · una coordenada ajena resuelve a la misma tabla');
    if (tres!.startsWith('RESUELVE')) console.log('     · una coordenada que NO EXISTE resuelve igual');
    console.log('\n     Con el namespace ya opaco (N·3), esto es lo único que separaba');
    console.log('     `catalog.schema` de un comentario. Es la deuda que N·5 salda.');
  }
  console.log(`${'─'.repeat(72)}\n`);
  process.exit(gobernada ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(2); });
