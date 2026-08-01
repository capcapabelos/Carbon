/**
 * M5 · N4 · LOS HUECOS DE METADATA — ¿qué objeto LEGIBLE no tiene columnas?
 *
 * El gate de N4 dice: *«las vistas salen en `information_schema.columns` · 0 objetos
 * sin columnas, o MARCADOS y contados»*. Esto cuenta cuáles son, distinguiendo lo que
 * es un hueco de verdad (un objeto legible sin esquema) de lo que es correcto (un
 * objeto sin materializar no tiene columnas porque no hay tabla — N3 ya lo marca).
 *
 * SÓLO LECTURA.
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/m5-n4-huecos.ts
 */
import supabaseAdmin from '../../lib/db/client';

async function main(): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('name, iceberg_namespace, schema, view_definition, view_version_id');
  if (error) { console.error(error.message); process.exit(1); }
  const rows = (data ?? []) as any[];

  const tiene = (d: any) => Array.isArray(d.schema) && d.schema.length > 0;
  const vistas = rows.filter((d) => d.view_definition != null);
  const tablas = rows.filter((d) => d.view_definition == null);
  const tablasLegibles = tablas.filter((d) => d.iceberg_namespace);
  const tablasNoLegibles = tablas.filter((d) => !d.iceberg_namespace);

  console.log('═'.repeat(72));
  console.log(`M5 · N4 · HUECOS DE METADATA  (${rows.length} objetos)`);
  console.log('═'.repeat(72));
  console.log(`\ntablas LEGIBLES        : ${tablasLegibles.length}  ·  sin columnas: ${tablasLegibles.filter((d) => !tiene(d)).length}`);
  for (const d of tablasLegibles.filter((d) => !tiene(d))) console.log(`   ⚠️  ${d.name}`);
  console.log(`tablas NO legibles     : ${tablasNoLegibles.length}  ·  sin columnas: ${tablasNoLegibles.filter((d) => !tiene(d)).length}`);
  console.log('   ℹ️  correcto: sin tabla detrás no hay columnas que listar (N3 las marca)');
  console.log(`\nVISTAS                 : ${vistas.length}  ·  sin columnas: ${vistas.filter((d) => !tiene(d)).length}`);
  for (const v of vistas) {
    console.log(`   ${tiene(v) ? '✅' : '❌'} ${v.name}  (v${v.view_version_id ?? '∅'}) · ${tiene(v) ? `${v.schema.length} columnas` : 'SIN esquema de salida'}`);
  }

  const huecos = tablasLegibles.filter((d) => !tiene(d)).length + vistas.filter((d) => !tiene(d)).length;
  console.log(`\n${'─'.repeat(72)}`);
  console.log(`HUECOS REALES (objeto legible sin columnas): ${huecos}`);
  console.log('═'.repeat(72));
  process.exit(huecos === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
