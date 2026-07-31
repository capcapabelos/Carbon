/**
 * N·2b · LA SOMBRA — ¿coincide lo que el CATÁLOGO dice con lo que los ESCRITORES
 * reportaron?
 *
 * NO CORRIGE NADA. Sólo mide la deriva. Ese es el punto: antes de dejar de copiar
 * hechos a Postgres hay que saber si lo derivado y lo copiado dicen lo mismo, y
 * saberlo con datos y no con un argumento.
 *
 * Los tres hechos que se comparan son exactamente los que hoy obligan a cada
 * escritor a acordarse de reportar:
 *
 *   · `datasets.row_count`     ↔  `total-records` del snapshot vigente
 *   · `datasets.size_bytes`    ↔  `total-files-size`
 *   · `datasets.column_count`  ↔  nº de columnas del esquema del catálogo
 *
 * Y de paso mide lo que NO se puede derivar sin más: cuántas tablas llevan delete
 * files (merge-on-read), donde `total-records` puede divergir del conteo visible.
 *
 * SÓLO LECTURA. Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/n2b-shadow.ts [limite]
 */
import supabaseAdmin from '../../lib/db/client';
import { getTableStatus } from '../../lib/lakehouse/table-status-client';

interface Row {
  id: string;
  name: string | null;
  row_count: number | null;
  size_bytes: number | null;
  column_count: number | null;
  iceberg_namespace: string | null;
}

/** Las columnas de identidad no son del usuario: el catálogo las cuenta y
 *  `datasets.column_count` no. Se descuentan para comparar lo comparable. */
// D-4 - Las columnas de identidad reservadas se retiraron: no queda ninguna que filtrar.
const IDENTITY = new Set<string>();

type Verdict = 'MATCH' | 'MISMATCH' | 'SIN_TABLA' | 'SIN_PUBLICAR' | 'ERROR';

async function main(): Promise<void> {
  const limit = Number(process.argv[2] ?? 25);
  console.log('═══ N·2b · SOMBRA — catálogo vs control-plane (no corrige nada) ═══\n');

  // Los datasets NATIVOS son los que tienen tabla propia en el catálogo: el mismo
  // sello que usa el poller del espejo para no republicarlos.
  const { data: txns } = await supabaseAdmin
    .from('dataset_transactions')
    .select('dataset_id')
    .eq('metadata->>sink', 'iceberg_native')
    .limit(2000);
  const nativeIds = Array.from(new Set((txns ?? []).map((t: any) => t.dataset_id))).slice(0, limit);
  if (nativeIds.length === 0) {
    console.log('No hay datasets nativos que muestrear.');
    return;
  }
  console.log(`Muestra: ${nativeIds.length} datasets nativos\n`);

  const { data: rows } = await supabaseAdmin
    .from('datasets')
    .select('id, name, row_count, size_bytes, column_count, iceberg_namespace')
    .in('id', nativeIds);
  const byId = new Map<string, Row>((rows ?? []).map((r: any) => [r.id, r as Row]));

  const tally: Record<Verdict, number> = {
    MATCH: 0, MISMATCH: 0, SIN_TABLA: 0, SIN_PUBLICAR: 0, ERROR: 0,
  };
  const drift = { rows: 0, size: 0, cols: 0 };
  let deleteFiles = 0;

  for (const id of nativeIds) {
    const ds = byId.get(id);
    const label = `${ds?.name ?? '(sin fila)'} ${id.slice(0, 8)}`;
    let st;
    try {
      st = await getTableStatus(id);
    } catch (e: any) {
      tally.ERROR++;
      console.log(`  ⚠ ERROR        ${label} — ${String(e?.message).slice(0, 90)}`);
      continue;
    }
    if (!st.tableExists) {
      tally.SIN_TABLA++;
      console.log(`  · SIN TABLA    ${label} — ${st.identifier}`);
      continue;
    }
    if (st.currentSnapshotId === null) {
      tally.SIN_PUBLICAR++;
      console.log(`  · SIN PUBLICAR ${label}`);
      continue;
    }
    if (st.hasDeleteFiles) deleteFiles++;

    const catCols = st.columns.filter((c) => !IDENTITY.has(c)).length;
    const diffs: string[] = [];
    if (ds && ds.row_count !== null && st.totalRecords !== null && ds.row_count !== st.totalRecords) {
      diffs.push(`row_count PG=${ds.row_count} cat=${st.totalRecords}`); drift.rows++;
    }
    if (ds && ds.size_bytes !== null && st.totalFilesSize !== null && ds.size_bytes !== st.totalFilesSize) {
      diffs.push(`size PG=${ds.size_bytes} cat=${st.totalFilesSize}`); drift.size++;
    }
    if (ds && ds.column_count !== null && ds.column_count !== catCols) {
      diffs.push(`cols PG=${ds.column_count} cat=${catCols}`); drift.cols++;
    }

    if (diffs.length === 0) {
      tally.MATCH++;
      console.log(`  ✓ MATCH        ${label} — ${st.totalRecords} filas`);
    } else {
      tally.MISMATCH++;
      console.log(`  ✗ MISMATCH     ${label} — ${diffs.join(' · ')}`);
    }
  }

  console.log('\n── veredicto ──');
  for (const [k, v] of Object.entries(tally)) if (v) console.log(`  ${k.padEnd(13)} ${v}`);
  console.log(`\n  deriva por hecho: row_count ${drift.rows} · size ${drift.size} · column_count ${drift.cols}`);
  console.log(`  tablas con delete files (merge-on-read): ${deleteFiles}`);
  console.log(
    '\n  Recordatorio: esto NO corrige nada. Derivar sólo es seguro cuando la deriva' +
      '\n  se explique — un MISMATCH puede ser el catálogo teniendo razón.\n',
  );
}

main().catch((e) => {
  console.error('\n✗', e?.message ?? e, '\n');
  process.exit(1);
});
