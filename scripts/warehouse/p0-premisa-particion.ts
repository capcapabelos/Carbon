#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ P·0 · LA PREMISA — ¿particionar por la columna de política la vuelve PODABLE?
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/p0-premisa-particion.ts
//
// S·3 dejó la limitación dicha sin maquillar: **la política de fila sólo protege si el
// filtro se resuelve por PODA**. Con residual, Spark lo ignora (medido: `cliente_id = 1`
// → las 3 filas, incluidas las prohibidas) y por eso la cara DENIEGA.
//
// La salida propuesta es particionar la tabla por la columna de la política. La teoría de
// Iceberg dice que con una partición IDENTITY sobre `cliente_id`, el predicado
// `cliente_id = 1` queda **completamente resuelto por la partición**: el catálogo descarta
// los ficheros de las demás y devuelve la superviviente con el residual ya en `true`.
//
// ⚠️ **Eso es teoría hasta que se mide aquí.** Tres cosas pueden romperla, y ninguna es
// improbable:
//   ①  que el `CREATE … PARTITIONED BY` no sobreviva el camino del producto y la tabla
//      nazca SIN partición (la cara materializa el DDL — W4·2);
//   ②  que Gravitino no calcule el residual con el evaluador de Iceberg y devuelva el
//      predicado tal cual, con lo que la poda no serviría de nada;
//   ③  que pode los ficheros pero deje el residual puesto «por si acaso» — mismo efecto:
//      `tieneResidualPendiente` denegaría igual.
//
// ⇒ Este script contesta **si el trabajo siguiente tiene suelo**. No construye nada.
//
// ── LO QUE MIDE ─────────────────────────────────────────────────────────────
//   ①  crea una tabla PARTICIONADA por `cliente_id`, por el camino del producto
//   ②  ⭐ ¿la partición LLEGÓ al catálogo? (si no, lo demás no significa nada)
//   ③  la rellena con filas de tres particiones distintas
//   ④  ⭐⭐⭐ plan con `cliente_id = 1`: ¿poda? ¿y queda residual pendiente?
//   ⑤  el control que distingue: la MISMA medición sobre una tabla SIN particionar
//
// ⑤ es el que impide el falso positivo: si el residual saliera resuelto también sin
// partición, lo medido en S·3 sería otra cosa y la salida sería otra.
//
// ⚠️ **ESCRIBE**: crea `p0_part_clientes` y `p0_plain_clientes` (idempotente: si están,
// las reutiliza). El editor no tiene `TABLE_DROP`, así que **se quedan** — se nombran
// para poder barrerlas.
// ⚠️ NO toca ninguna política: eso es P·1.
// ═══════════════════════════════════════════════════════════════════

import { runQuery, QueryRejectedError } from '../../lib/compute/junction';
import { tieneResidualPendiente } from '../../lib/governance/scan-plan';
import { upstreamBase, upstreamToken } from '../../lib/governance/catalog-upstream';
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';
import supabaseAdmin from '@/lib/db/client';

const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const USER = process.env.E3_USER ?? '00000000-0000-0000-0000-000000000000';
const PARTICIONADA = process.env.P0_TABLA ?? 'p0_part_clientes';
const PLANA = process.env.P0_TABLA_PLANA ?? 'p0_plain_clientes';
const NIVEL = '\x1F';

let fallos = 0;
function check(que: string, ok: boolean, detalle = ''): void {
  console.log(`   ${ok ? '✅' : '⛔'} ${que}${detalle ? ` · ${detalle}` : ''}`);
  if (!ok) fallos++;
}

async function corre(sql: string): Promise<{ ok: boolean; error?: string }> {
  try {
    await runQuery(sql, { userId: USER, workspaceId: WS }, { maxRows: 20 });
    return { ok: true };
  } catch (e) {
    const msg = e instanceof QueryRejectedError ? e.message : (e as Error)?.message ?? String(e);
    return { ok: false, error: msg.replace(/\s+/g, ' ').slice(0, 240) };
  }
}

interface Ubicacion { datasetId: string; fisico: string; ns: string }

/** Dónde vive la tabla, según Index — que es quien lo sabe (los namespaces no se descubren). */
async function ubicar(tabla: string): Promise<Ubicacion | null> {
  const { data } = await supabaseAdmin
    .from('datasets').select('id, iceberg_namespace')
    .eq('workspace_id', WS).eq('name', tabla).maybeSingle();
  if (!data?.id || !data.iceberg_namespace) return null;
  return {
    datasetId: String(data.id),
    fisico: `ds_${String(data.id).replace(/-/g, '').toLowerCase()}`,
    ns: String(data.iceberg_namespace).split('.').join(NIVEL),
  };
}

function urlTabla(u: Ubicacion): string {
  const cat = prefijoDeCara(WS.replace(/-/g, '').toLowerCase());
  return `${upstreamBase()}/v1/${cat}/namespaces/${encodeURIComponent(u.ns)}/tables/${u.fisico}`;
}

interface Medicion { status: number; tareas: Record<string, unknown>[]; residuales: unknown[] }

/** Un plan contra el CATÁLOGO directo: aquí se mide lo que el catálogo sabe hacer, sin la cara en medio. */
async function planea(u: Ubicacion, tok: string, cuerpo: unknown): Promise<Medicion> {
  const r = await fetch(`${urlTabla(u)}/scan`, {
    method: 'POST',
    headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' },
    body: JSON.stringify(cuerpo),
  });
  const plan = (await r.json()) as { 'plan-tasks'?: string[]; 'file-scan-tasks'?: unknown[] };
  const crudas = plan['plan-tasks'] ?? [];
  const tareas = crudas
    .map((t) => { try { return JSON.parse(t) as Record<string, unknown>; } catch { return null; } })
    .filter((t): t is Record<string, unknown> => t !== null);
  return { status: r.status, tareas, residuales: tareas.map((t) => t['residual-filter']) };
}

/** Crea la tabla si no está, y la rellena con tres particiones. Idempotente. */
async function preparar(tabla: string, particionada: boolean): Promise<Ubicacion | null> {
  let u = await ubicar(tabla);
  if (!u) {
    const sql = `CREATE TABLE ${tabla} (cliente_id BIGINT, nombre STRING, importe DOUBLE)`
      + (particionada ? ' PARTITIONED BY (cliente_id)' : '');
    const r = await corre(sql);
    console.log(`   ${r.ok ? '✅' : '⛔'} \`${sql}\``);
    if (!r.ok) console.log(`        ${r.error}`);
    // ⚠️ Un 500 de este catálogo NO significa que no se haya escrito: se MIRA, no se cree.
    u = await ubicar(tabla);
  } else {
    console.log(`   ↺ \`${tabla}\` ya existe — se reutiliza`);
  }
  if (!u) return null;

  // Tres filas, tres particiones. `INSERT … VALUES` sigue vetado en Junction ⇒ MERGE.
  const m = await corre(
    `MERGE INTO ${tabla} t USING (` +
    `SELECT 1L AS cliente_id, 'ana' AS nombre, 10.0 AS importe UNION ALL ` +
    `SELECT 2L, 'bea', 20.0 UNION ALL SELECT 3L, 'cai', 30.0` +
    `) s ON t.cliente_id = s.cliente_id WHEN NOT MATCHED THEN INSERT *`,
  );
  console.log(`   ${m.ok ? '✅' : '⛔'} relleno por MERGE${m.ok ? '' : ` · ${m.error}`}`);
  return u;
}

/** El bloque de medición que se repite en la particionada y en la plana. */
async function medir(u: Ubicacion, tok: string, etiqueta: string): Promise<{ poda: boolean; limpio: boolean }> {
  const sin = await planea(u, tok, { select: ['*'] });
  const con = await planea(u, tok, { select: ['*'], filter: { type: 'eq', term: 'cliente_id', value: 1 } });

  console.log(`\n   ${etiqueta}`);
  console.log(`      sin filtro:            ${sin.tareas.length} tarea(s)`);
  console.log(`      con \`cliente_id = 1\`:  ${con.tareas.length} tarea(s)`);
  console.log(`      residuales:            ${JSON.stringify(con.residuales)}`);

  const poda = con.tareas.length < sin.tareas.length;
  // ⭐ La pregunta que de verdad decide, y se le hace al MISMO código que deniega en
  // producción — no a una reimplementación que podría ser más indulgente.
  const limpio = con.tareas.length > 0 && !tieneResidualPendiente(con.tareas);
  console.log(`      ⇒ poda: ${poda ? 'SÍ' : 'no'} · residual pendiente: ${limpio ? 'NO ⭐' : 'sí'}`);
  return { poda, limpio };
}

async function main(): Promise<void> {
  const tok = await upstreamToken();
  console.log('\n⭐⭐⭐ P·0 · ¿particionar por la columna de política la vuelve PODABLE?\n');

  // ── ① y ② · la tabla PARTICIONADA ─────────────────────────────────────────
  console.log('── ① la tabla PARTICIONADA por `cliente_id`');
  const part = await preparar(PARTICIONADA, true);
  if (!part) { console.log('\n⛔ no se pudo crear ni encontrar la tabla particionada.\n'); process.exit(1); }

  console.log('\n── ② ⭐ ¿la partición LLEGÓ al catálogo? (si no, lo demás no significa nada)');
  const meta = await fetch(urlTabla(part), { headers: { authorization: `Bearer ${tok}` } });
  const cuerpo = (await meta.json()) as { metadata?: Record<string, unknown> };
  const specs = (cuerpo.metadata?.['partition-specs'] ?? []) as Array<{ fields?: unknown[] }>;
  const campos = specs.flatMap((s) => s.fields ?? []) as Array<{ name?: string; transform?: string; 'source-id'?: number }>;
  console.log(`      partition-specs: ${JSON.stringify(campos)}`);
  check('⭐ la tabla nace PARTICIONADA en el catálogo', campos.length > 0,
    campos.length > 0
      ? campos.map((f) => `${f.transform}(${f.name})`).join(', ')
      : '⛔ el `PARTITIONED BY` se PERDIÓ por el camino — la salida no es viable tal cual');

  // ── ③ y ④ · la medición que importa ───────────────────────────────────────
  console.log('\n── ③·④ ⭐⭐⭐ el plan con el filtro de la política');
  const rPart = await medir(part, tok, 'PARTICIONADA por `cliente_id`:');
  check('⭐⭐⭐ el filtro queda RESUELTO (sin residual pendiente)', rPart.limpio,
    rPart.limpio ? 'la cara lo serviría gobernado' : 'la cara DENEGARÍA igual que hoy');

  // ── ⑤ · el control que distingue ──────────────────────────────────────────
  //
  // Sin esto, un ④ verde no diría que la partición sea la causa. Es la regla 80 de esta
  // casa: un control negativo que DISTINGA, no que sólo mire «¿no falló?».
  console.log('\n── ⑤ ⭐⭐ el control que distingue: la MISMA tabla, SIN particionar');
  const plana = await preparar(PLANA, false);
  let rPlana = { poda: false, limpio: false };
  if (plana) {
    rPlana = await medir(plana, tok, 'SIN particionar:');
    check('⭐⭐ sin partición SÍ queda residual (la partición es la causa)', !rPlana.limpio,
      rPlana.limpio
        ? '⛔ también sale limpia sin particionar ⇒ lo que deniega no es la partición: volver a S·3'
        : 'como en S·3');
  } else {
    console.log('   ⚠️ no se pudo preparar la tabla plana — el control queda SIN medir');
  }

  console.log('\n── VEREDICTO');
  if (fallos === 0 && rPart.limpio && !rPlana.limpio) {
    console.log('\n⭐⭐⭐ LA PREMISA SE SOSTIENE: particionar por la columna de política convierte');
    console.log('   un filtro que hoy DENIEGA en un plan servido y gobernado.');
    console.log('   ⇒ El trabajo siguiente tiene suelo: declarar la partición al crear, y');
    console.log('      saber decir de una tabla si su política es servible ANTES de leerla.');
  } else if (campos.length === 0) {
    console.log('\n⛔ El `PARTITIONED BY` no llega al catálogo. Antes de nada hay que arreglar');
    console.log('   el camino de creación — sin partición no hay poda que valga.');
  } else {
    console.log(`\n⛔ ${fallos} comprobación(es). Particionar NO basta por sí solo:`);
    console.log('   ⇒ la salida sería la A (aplicar el filtro en el motor), no ésta.');
  }
  console.log(`\n⚠️ Quedan \`${PARTICIONADA}\` y \`${PLANA}\` (el editor no tiene \`TABLE_DROP\`).\n`);
  process.exit(fallos === 0 && rPart.limpio ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
