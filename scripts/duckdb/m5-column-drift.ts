/**
 * M5 · ¿MIENTE LA COPIA? — deriva entre el esquema que guarda Index (`datasets.schema`)
 * y el que tiene el LAGO de verdad.
 *
 * El plan de M5 dice «borra `duckColumns`», dando por hecho que Index puede contestar
 * lo mismo. Esto lo COMPRUEBA sobre una muestra: por tabla, qué columnas conoce cada
 * uno y con qué tipo. Si la copia deriva, cortar el motor **sin cambiar la fuente** no
 * sería servir metadata desde el catálogo: sería publicar una copia rancia.
 *
 * SÓLO LECTURA. Muestra pequeña a propósito: cada tabla cuesta ~700 ms de lock del
 * motor (ver `m5-columns-cost.ts`).
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/duckdb/m5-column-drift.ts [N]
 */
import supabaseAdmin from '../../lib/db/client';
import { duckColumns } from './duck-columns-probe';
import { datasetFqn, datasetTableName } from '../../lib/warehouse/query/fqn';

/** Columnas de identidad sintética que estampa el writer: NO son deriva. */
const SINTETICAS = new Set(['__row_index', '__row_id', '__created_at']);

async function main(): Promise<void> {
  const N = parseInt(process.argv[2] || '15', 10);

  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name, iceberg_namespace, workspace_id, schema, view_definition')
    .is('view_definition', null)
    .order('updated_at', { ascending: false })
    .limit(5000);
  if (error) { console.error(error.message); process.exit(1); }

  const tablas = (data ?? [])
    .filter((d: any) => d.iceberg_namespace && Array.isArray(d.schema) && d.schema.length > 0)
    .slice(0, N);
  const ws = tablas.find((t: any) => t.workspace_id)?.workspace_id as string;
  const fqns = tablas.map((t: any) => datasetFqn('lake', t.iceberg_namespace, t.id));

  console.log('═'.repeat(76));
  console.log(`M5 · DERIVA Index ↔ LAGO (muestra de ${tablas.length} tablas)`);
  console.log('═'.repeat(76));

  const cols = await duckColumns(fqns, ws);
  const porTablaFisica = new Map<string, Array<{ column_name: string; data_type: string }>>();
  for (const c of cols) {
    if (!porTablaFisica.has(c.table_name)) porTablaFisica.set(c.table_name, []);
    porTablaFisica.get(c.table_name)!.push({ column_name: c.column_name, data_type: c.data_type });
  }

  let tablasConDeriva = 0, faltanEnIndex = 0, sobranEnIndex = 0, tiposDistintos = 0, comparadas = 0;
  const paresTipo = new Map<string, number>();

  for (const t of tablas as any[]) {
    const fisico = datasetTableName(t.id);
    const reales = porTablaFisica.get(fisico);
    if (!reales) { console.log(`  ⚠️  ${t.name}: el motor no devolvió columnas`); continue; }
    comparadas++;

    const enIndex = new Map<string, string>(
      (t.schema as Array<{ name: string; type?: string }>).map((c) => [c.name, (c.type ?? '').toUpperCase()]),
    );
    const enLago = new Map(reales.filter((r) => !SINTETICAS.has(r.column_name)).map((r) => [r.column_name, r.data_type]));

    const faltan = [...enLago.keys()].filter((k) => !enIndex.has(k));
    const sobran = [...enIndex.keys()].filter((k) => !enLago.has(k));
    const distintos: string[] = [];
    for (const [k, tipoLago] of enLago) {
      const tipoIndex = enIndex.get(k);
      if (tipoIndex == null) continue;
      if (tipoIndex !== tipoLago.toUpperCase()) {
        distintos.push(`${k}: Index=${tipoIndex} ≠ lago=${tipoLago}`);
        const par = `${tipoIndex} → ${tipoLago}`;
        paresTipo.set(par, (paresTipo.get(par) ?? 0) + 1);
      }
    }

    faltanEnIndex += faltan.length; sobranEnIndex += sobran.length; tiposDistintos += distintos.length;
    if (faltan.length || sobran.length || distintos.length) {
      tablasConDeriva++;
      console.log(`\n  ${t.name}  (Index ${enIndex.size} cols · lago ${enLago.size})`);
      if (faltan.length) console.log(`    ← en el LAGO y no en Index : ${faltan.join(', ')}`);
      if (sobran.length) console.log(`    → en INDEX y no en el lago : ${sobran.join(', ')}`);
      if (distintos.length) console.log(`    ≠ tipo distinto            : ${distintos.slice(0, 6).join(' · ')}${distintos.length > 6 ? ` … (+${distintos.length - 6})` : ''}`);
    }
  }

  console.log(`\n${'─'.repeat(76)}`);
  console.log(`tablas comparadas          : ${comparadas}`);
  console.log(`tablas CON deriva          : ${tablasConDeriva} (${comparadas ? ((tablasConDeriva / comparadas) * 100).toFixed(0) : 0}%)`);
  console.log(`columnas que Index no sabe : ${faltanEnIndex}`);
  console.log(`columnas que Index inventa : ${sobranEnIndex}`);
  console.log(`tipos que NO coinciden     : ${tiposDistintos}`);
  if (paresTipo.size) {
    console.log('\ntraducciones de tipo observadas (Index → lago):');
    for (const [p, n] of [...paresTipo.entries()].sort((a, b) => b[1] - a[1])) {
      console.log(`  ${p.padEnd(46)} ${String(n).padStart(4)}`);
    }
  }
  console.log('═'.repeat(76));
}

main().catch((e) => { console.error(e); process.exit(1); });
