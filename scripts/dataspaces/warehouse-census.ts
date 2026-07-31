#!/usr/bin/env tsx
// scripts/dataspaces/warehouse-census.ts
// ═══════════════════════════════════════════════════════════════════════════════
// ¿QUÉ ES, EXACTAMENTE, EL WAREHOUSE? — el censo que precede a cualquier decisión
// de formato o de motor.
//
// La spec de demolición enseñó que el error caro es clasificar por dónde vive una
// cosa en vez de por lo que hace. Aquí el riesgo equivalente es elegir motor por
// reputación —«Spark escala», «DuckDB es rápido»— en vez de por la FORMA REAL de
// las tablas. Un motor no se elige contra un logo: se elige contra un layout.
//
// Se mide lo que decide:
//
//   · CUÁNTAS tablas, y cuántas están vivas (con snapshot) vs. vacías u huérfanas
//   · el TAMAÑO: filas, bytes, y sobre todo bytes/fichero — el small-files problem
//   · los SNAPSHOTS por tabla: cuánta historia se acumula y qué cuesta listarla
//   · el MERGE-ON-READ real: delete files posicionales y de igualdad
//   · la PODA disponible: partition spec y sort order (vacío = scan completo)
//   · la DISPERSIÓN de esquemas: ¿son tablas parecidas o cada una es un mundo?
//
// SÓLO LECTURA. Correr:
//   npx tsx scripts/dataspaces/warehouse-census.ts
// ═══════════════════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

function loadEnv(key: string): string | undefined {
  if (process.env[key]) return process.env[key];
  for (const f of ['.env.local', '.env']) {
    try {
      const env = readFileSync(join(__dirname, '..', '..', f), 'utf-8');
      for (const line of env.split('\n')) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
        if (m && m[1] === key) return m[2].replace(/^["']|["']$/g, '');
      }
    } catch { /* noop */ }
  }
  return undefined;
}

interface TableStatus {
  dataset_id: string;
  name: string;
  table_exists: boolean;
  identifier?: string;
  total_records?: number;
  total_files_size?: number;
  total_data_files?: number;
  total_delete_files?: number;
  total_position_deletes?: number;
  total_equality_deletes?: number;
  snapshot_count?: number;
  column_count?: number;
  columns?: string[];
  partition_spec?: string[];
  sort_order?: string[];
  error?: string;
}

const MB = 1024 * 1024;
const fmtBytes = (n: number): string =>
  n >= 1024 * MB ? `${(n / (1024 * MB)).toFixed(2)} GB`
  : n >= MB ? `${(n / MB).toFixed(1)} MB`
  : `${(n / 1024).toFixed(0)} KB`;

const pct = (n: number, total: number): string =>
  total === 0 ? '—' : `${((n / total) * 100).toFixed(0)}%`;

/** Cuantiles sobre una muestra ya ordenada — más honestos que la media cuando la
 *  distribución tiene cola larga, que es exactamente lo que se espera aquí. */
function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? sorted[lo]! : sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

async function main(): Promise<void> {
  const dbUrl = loadEnv('SUPABASE_DB_URL');
  const mlUrl = loadEnv('ML_RUNNER_URL');
  const mlToken = loadEnv('ML_RUNNER_TOKEN');
  // ⚠️ El namespace NO se toma de `.env.local` sin más: el entorno local apunta a
  // `main.test` y el ml-runner DESPLEGADO sirve `main.default`. Medir el warehouse
  // con el namespace de tu portátil es medir otro warehouse. Se pregunta al servicio
  // cuál sirve él, y sólo se acepta un override explícito por argumento.
  const argNs = process.argv[2];
  let ns = argNs ?? loadEnv('LAKEHOUSE_NAMESPACE') ?? 'datasets';
  if (!argNs) {
    try {
      const cfg = await fetch(`${loadEnv('ML_RUNNER_URL')}/lakehouse/config`, {
        headers: { Authorization: `Bearer ${loadEnv('ML_RUNNER_TOKEN')}` },
      }).then((r) => r.json() as Promise<{ namespace?: string }>);
      if (cfg.namespace && cfg.namespace !== ns) {
        console.log(`ℹ namespace: el servicio sirve "${cfg.namespace}", tu .env.local dice "${ns}" → se usa el del servicio\n`);
        ns = cfg.namespace;
      }
    } catch { /* si no responde, seguimos con lo que haya */ }
  }
  if (!dbUrl || !mlUrl || !mlToken) {
    console.error('❌ faltan SUPABASE_DB_URL / ML_RUNNER_URL / ML_RUNNER_TOKEN');
    process.exit(1);
  }

  console.log('═══ CENSO DEL WAREHOUSE ═══');
  console.log(`catálogo: Lakekeeper (REST) · storage: R2 · namespace: ${ns}\n`);

  // ── El Index dice QUÉ tablas debería haber. El catálogo dice cuáles hay. ──
  const c = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const ds = await c.query<{ id: string; name: string; content_type: string | null }>(
    `SELECT id::text, name, content_type FROM datasets ORDER BY created_at`,
  );
  await c.end();
  console.log(`Index declara ${ds.rows.length} datasets. Preguntando al catálogo…\n`);

  // ── Estado real, tabla a tabla ──
  const results: TableStatus[] = [];
  const CONC = 8;
  for (let i = 0; i < ds.rows.length; i += CONC) {
    const chunk = ds.rows.slice(i, i + CONC);
    const batch = await Promise.all(chunk.map(async (d): Promise<TableStatus> => {
      try {
        const r = await fetch(`${mlUrl}/lakehouse/table-status`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${mlToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ dataset_id: d.id, namespace: ns }),
        });
        if (!r.ok) return { dataset_id: d.id, name: d.name, table_exists: false, error: `HTTP ${r.status}` };
        const j = await r.json() as Record<string, unknown>;
        const num = (k: string): number | undefined => {
          const v = j[k];
          return v === null || v === undefined ? undefined : Number(v);
        };
        return {
          dataset_id: d.id,
          name: d.name,
          table_exists: !!j.table_exists,
          identifier: j.identifier as string | undefined,
          total_records: num('total_records'),
          total_files_size: num('total_files_size'),
          total_data_files: num('total_data_files'),
          total_delete_files: num('total_delete_files'),
          total_position_deletes: num('total_position_deletes'),
          total_equality_deletes: num('total_equality_deletes'),
          snapshot_count: num('snapshot_count'),
          column_count: num('column_count'),
          columns: j.columns as string[] | undefined,
          partition_spec: j.partition_spec as string[] | undefined,
          sort_order: j.sort_order as string[] | undefined,
        };
      } catch (e) {
        return { dataset_id: d.id, name: d.name, table_exists: false, error: (e as Error).message };
      }
    }));
    results.push(...batch);
    process.stdout.write(`\r  … ${Math.min(i + CONC, ds.rows.length)}/${ds.rows.length}`);
  }
  console.log('\n');

  const existing = results.filter((r) => r.table_exists);
  const missing = results.filter((r) => !r.table_exists && !r.error);
  const errored = results.filter((r) => r.error);
  const live = existing.filter((r) => (r.total_records ?? 0) > 0);
  const empty = existing.filter((r) => (r.total_records ?? 0) === 0);

  // ── ① Cuántas tablas, y en qué estado ──
  console.log('① EL INVENTARIO');
  console.log(`   datasets en Index              ${results.length}`);
  console.log(`   · con tabla en el catálogo     ${existing.length}  (${pct(existing.length, results.length)})`);
  console.log(`     · con datos                  ${live.length}`);
  console.log(`     · vacías (0 registros)       ${empty.length}`);
  console.log(`   · SIN tabla                    ${missing.length}  ← Index los declara y el catálogo no los tiene`);
  if (errored.length) console.log(`   · error al consultar           ${errored.length}`);
  console.log('');

  if (live.length === 0) {
    console.log('No hay tablas con datos: no hay forma que caracterizar.');
    return;
  }

  // ── ② El tamaño, y la forma del tamaño ──
  const rows = live.map((r) => r.total_records ?? 0);
  const bytes = live.map((r) => r.total_files_size ?? 0);
  const files = live.map((r) => r.total_data_files ?? 0);
  const totalRows = rows.reduce((a, b) => a + b, 0);
  const totalBytes = bytes.reduce((a, b) => a + b, 0);
  const totalFiles = files.reduce((a, b) => a + b, 0);
  const rowsSorted = [...rows].sort((a, b) => a - b);

  console.log('② EL TAMAÑO');
  console.log(`   filas totales                  ${totalRows.toLocaleString('es')}`);
  console.log(`   bytes totales                  ${fmtBytes(totalBytes)}`);
  console.log(`   ficheros de datos              ${totalFiles.toLocaleString('es')}`);
  console.log(`   filas por tabla   p50 ${Math.round(quantile(rowsSorted, 0.5)).toLocaleString('es')} · p90 ${Math.round(quantile(rowsSorted, 0.9)).toLocaleString('es')} · máx ${Math.max(...rows).toLocaleString('es')}`);
  console.log('');

  // ── ③ El layout: EL número que decide ──
  console.log('③ EL LAYOUT FÍSICO — donde se decide el motor');
  if (totalFiles === 0) {
    console.log('   ⚠ el ml-runner desplegado aún no expone `total_data_files`');
    console.log('     (redesplegar para medir el tamaño medio de fichero)\n');
  } else {
    const avg = totalBytes / totalFiles;
    const perTable = live
      .filter((r) => (r.total_data_files ?? 0) > 0)
      .map((r) => ({ name: r.name, avg: (r.total_files_size ?? 0) / (r.total_data_files ?? 1), files: r.total_data_files ?? 0 }));
    const avgSorted = perTable.map((t) => t.avg).sort((a, b) => a - b);
    console.log(`   tamaño MEDIO de fichero        ${fmtBytes(avg)}`);
    console.log(`   por tabla   p50 ${fmtBytes(quantile(avgSorted, 0.5))} · p90 ${fmtBytes(quantile(avgSorted, 0.9))}`);
    const tiny = perTable.filter((t) => t.avg < 1 * MB);
    console.log(`   tablas con ficheros < 1 MB     ${tiny.length}/${perTable.length}  (${pct(tiny.length, perTable.length)})`);
    console.log(`   tablas con > 10 ficheros       ${perTable.filter((t) => t.files > 10).length}`);
    console.log('');
    console.log('   ── Lectura: el objetivo habitual son ficheros de 128–512 MB. Por');
    console.log('      debajo de ~1 MB el coste no es leer, es ABRIR: cada Parquet');
    console.log('      cuesta un round-trip a R2 para su footer antes de servir un byte.');
    console.log('');
  }

  // ── ④ Historia acumulada ──
  const snaps = live.map((r) => r.snapshot_count ?? 0);
  const snapsSorted = [...snaps].sort((a, b) => a - b);
  console.log('④ LA HISTORIA (snapshots por tabla)');
  console.log(`   total                          ${snaps.reduce((a, b) => a + b, 0).toLocaleString('es')}`);
  console.log(`   por tabla   p50 ${Math.round(quantile(snapsSorted, 0.5))} · p90 ${Math.round(quantile(snapsSorted, 0.9))} · máx ${Math.max(...snaps)}`);
  const heavy = live.filter((r) => (r.snapshot_count ?? 0) > 20).sort((a, b) => (b.snapshot_count ?? 0) - (a.snapshot_count ?? 0));
  if (heavy.length) {
    console.log(`   tablas con > 20 snapshots      ${heavy.length}`);
    for (const h of heavy.slice(0, 5)) console.log(`     · ${h.name.slice(0, 40).padEnd(42)} ${h.snapshot_count}`);
  }
  console.log('');

  // ── ⑤ Merge-on-read real ──
  const withDeletes = live.filter((r) => (r.total_delete_files ?? 0) > 0);
  const posDel = live.reduce((a, r) => a + (r.total_position_deletes ?? 0), 0);
  const eqDel = live.reduce((a, r) => a + (r.total_equality_deletes ?? 0), 0);
  console.log('⑤ MERGE-ON-READ');
  console.log(`   tablas con delete files        ${withDeletes.length}/${live.length}`);
  console.log(`   position deletes               ${posDel.toLocaleString('es')}`);
  console.log(`   equality deletes               ${eqDel.toLocaleString('es')}`);
  console.log('');

  // ── ⑥ Poda disponible ──
  const partitioned = live.filter((r) => (r.partition_spec?.length ?? 0) > 0);
  const sorted = live.filter((r) => (r.sort_order?.length ?? 0) > 0);
  console.log('⑥ LA PODA DISPONIBLE');
  console.log(`   tablas PARTICIONADAS           ${partitioned.length}/${live.length}`);
  console.log(`   tablas con SORT ORDER          ${sorted.length}/${live.length}`);
  if (partitioned.length === 0) {
    console.log('   ⇒ ninguna tabla está particionada: toda lectura filtrada es un');
    console.log('     SCAN COMPLETO podado sólo por estadísticas de fichero.');
  }
  console.log('');

  // ── ⑦ Dispersión de esquemas ──
  const cols = live.map((r) => r.column_count ?? 0);
  const colsSorted = [...cols].sort((a, b) => a - b);
  const allCols = new Map<string, number>();
  for (const r of live) for (const cn of r.columns ?? []) allCols.set(cn, (allCols.get(cn) ?? 0) + 1);
  const shared = [...allCols.entries()].filter(([, n]) => n > live.length * 0.5);
  console.log('⑦ LOS ESQUEMAS');
  console.log(`   columnas por tabla  p50 ${Math.round(quantile(colsSorted, 0.5))} · p90 ${Math.round(quantile(colsSorted, 0.9))} · máx ${Math.max(...cols)}`);
  console.log(`   columnas distintas en total    ${allCols.size}`);
  console.log(`   columnas comunes a >50% tablas ${shared.length}${shared.length ? ' → ' + shared.map(([n]) => n).slice(0, 6).join(', ') : ''}`);
  console.log('   ⇒ cada dataset es un esquema propio: el warehouse es ANCHO (muchas');
  console.log('     tablas pequeñas y heterogéneas), no PROFUNDO (pocas tablas enormes).');
  console.log('');

  // ── ⑧ Las mayores, para tener caras ──
  console.log('⑧ LAS 10 MAYORES');
  const top = [...live].sort((a, b) => (b.total_records ?? 0) - (a.total_records ?? 0)).slice(0, 10);
  console.log(`   ${'tabla'.padEnd(34)} ${'filas'.padStart(11)} ${'bytes'.padStart(10)} ${'fich'.padStart(5)} ${'snap'.padStart(5)}`);
  for (const t of top) {
    console.log(`   ${t.name.slice(0, 32).padEnd(34)} ${(t.total_records ?? 0).toLocaleString('es').padStart(11)} ${fmtBytes(t.total_files_size ?? 0).padStart(10)} ${String(t.total_data_files ?? '—').padStart(5)} ${String(t.snapshot_count ?? '—').padStart(5)}`);
  }
  console.log('');

  if (missing.length) {
    console.log(`⚠ ${missing.length} dataset(s) que Index declara y el catálogo NO tiene.`);
    console.log('  Son de esperar tras la demolición: borrar un dataset dejaba su tabla');
    console.log('  huérfana, y un dataset file-backed nunca tuvo tabla.\n');
  }
}

main().catch((e) => { console.error('❌', e); process.exit(1); });
