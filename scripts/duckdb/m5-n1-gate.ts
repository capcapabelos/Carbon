/**
 * M5 · N1 · EL GATE — dos preguntas, las dos con número.
 *
 *   ① ¿CUÁNTO TARDA AHORA? Se cronometra `buildInfoSchemaRows` — la función de
 *      PRODUCCIÓN, no una copia. Antes: 65,7 s (medido el 2026-08-01, con el motor
 *      reteniendo su lock único todo ese rato). Objetivo: < 1 s.
 *
 *   ② ¿HEMOS PERDIDO ALGO? Se compara columna a columna contra la verdad de
 *      referencia —el motor, vía la sonda del harness— y se cuenta:
 *        · columnas del lago que ya no publicamos (deben ser 0, salvo las sintéticas)
 *        · columnas cuyo TIPO publicado no describe el tipo físico real
 *        · columnas cuya PRECISIÓN derivada difiere de la que devolvía el motor
 *
 * Lo segundo es lo que convierte «cortamos la llamada» en «cortamos la llamada y
 * seguimos diciendo la verdad». Sin esto, N1 sería sólo más rápido.
 *
 * SÓLO LECTURA.
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/duckdb/m5-n1-gate.ts
 */
import supabaseAdmin from '../../lib/db/client';
import { buildInfoSchemaRows } from '../../lib/warehouse/catalog-sql/handlers';
import { leerWarehouse } from '../../lib/warehouse/catalog-sql/relations';
import { datasetFqn, datasetTableName } from '../../lib/warehouse/query/fqn';
import { duckColumns } from './duck-columns-probe';

/** Identidad sintética del writer: nunca estuvo en Index. No es pérdida. */
const SINTETICAS = new Set(['__row_index', '__row_id', '__created_at']);

/**
 * Tipo que devuelve DuckDB → vocabulario de Carbon. Vive AQUÍ, en el harness, y no en
 * producción: es la traducción que permite PREGUNTAR si lo que publicamos describe la
 * tabla física. Producción deriva del token Iceberg (`types.ts`); esto viene del otro
 * extremo, y que ambos coincidan es justo lo que el gate comprueba.
 */
function duckACarbon(t: string): string {
  const u = t.toUpperCase();
  if (u.startsWith('DECIMAL') || u.startsWith('NUMERIC')) return 'DECIMAL';
  if (u.startsWith('VARCHAR') || u === 'TEXT' || u === 'STRING' || u === 'UUID' || u === 'JSON') return 'STRING';
  if (u === 'INTEGER' || u === 'INT' || u === 'INT4' || u === 'SMALLINT' || u === 'TINYINT') return 'INT';
  if (u === 'BIGINT' || u === 'INT8' || u === 'HUGEINT') return 'BIGINT';
  if (u === 'DOUBLE') return 'DOUBLE';
  if (u === 'FLOAT' || u === 'REAL') return 'FLOAT';
  if (u === 'BOOLEAN') return 'BOOLEAN';
  if (u === 'DATE') return 'DATE';
  if (u.startsWith('TIME WITH') || u === 'TIME') return 'TIME';
  if (u.includes('TIMESTAMP') && u.includes('TIME ZONE')) return 'TIMESTAMP';
  if (u.startsWith('TIMESTAMP')) return 'TIMESTAMP_NTZ';
  if (u === 'BLOB') return 'BINARY';
  return `?${u}`;
}

async function main(): Promise<void> {
  const { data: unaFila } = await supabaseAdmin
    .from('datasets').select('created_by, workspace_id').limit(1).single();
  const principal = {
    userId: (unaFila as any)?.created_by as string,
    workspaceId: (unaFila as any)?.workspace_id as string,
  };

  console.log('═'.repeat(76));
  console.log('M5 · N1 · GATE');
  console.log('═'.repeat(76));

  // ── ① el reloj, sobre la función de producción ────────────────────────────
  const t0 = Date.now();
  const filas = await buildInfoSchemaRows(principal, 'columns');
  const ms = Date.now() - t0;
  console.log(`\n① information_schema.columns → ${ms} ms · ${filas.length} filas`);
  console.log(`   antes: 65.656 ms  ⇒  ×${(65656 / Math.max(ms, 1)).toFixed(0)} más rápido`);
  console.log(`   ${ms < 1000 ? '✅' : '❌'} objetivo < 1.000 ms`);

  // ── ② la verdad de referencia ─────────────────────────────────────────────
  const objs = await leerWarehouse(principal);
  const tablas = objs.filter((o) => !o.isView && o.namespace);
  const ws = tablas.find((t) => t.workspaceId)?.workspaceId ?? 'gate';
  console.log(`\n② contrastando con el motor (${tablas.length} tablas, en lotes)…`);

  const cols = await duckColumns(tablas.map((t) => datasetFqn('lake', t.namespace, t.datasetId)), ws);

  // ⚠️ LA CLAVE LLEVA LA COORDENADA, y no es un detalle: hay DOS `bronze_customers`
  // (main.test con 99.441 filas y main.default con 30 — el hallazgo de M4). Con la
  // clave sólo por nombre, uno pisaba al otro y el gate comparaba las columnas de una
  // tabla contra el esquema de la OTRA: daba un falso positivo de «tipo publicado ≠
  // tipo físico» que apuntaba a producción cuando el error era del instrumento.
  const fisicoALogico = new Map(
    tablas.map((t) => [datasetTableName(t.datasetId), `${t.catalog}.${t.schemaName}::${t.name}`]),
  );

  const publicado = new Map(
    filas.map((f: any) => [`${f.table_catalog}.${f.table_schema}::${f.table_name}::${f.column_name}`, f]),
  );

  let perdidas = 0, tipoOk = 0, tipoMal = 0, precOk = 0, precMal = 0, sinteticas = 0, sinMapa = 0;
  let declaradas = 0;
  const ejemplos: string[] = [];
  const malTipo: string[] = [];

  for (const c of cols) {
    if (SINTETICAS.has(c.column_name)) { sinteticas++; continue; }
    const logico = fisicoALogico.get(c.table_name);
    if (!logico) continue;
    const f: any = publicado.get(`${logico}::${c.column_name}`);   // `logico` YA lleva la coordenada
    if (!f) {
      perdidas++;
      if (ejemplos.length < 8) ejemplos.push(`PERDIDA  ${logico}.${c.column_name} (${c.data_type})`);
      continue;
    }
    const esperado = duckACarbon(c.data_type);
    if (esperado.startsWith('?')) { sinMapa++; continue; }
    if (esperado === f.data_type) tipoOk++;
    else {
      tipoMal++;
      malTipo.push(`${logico}.${c.column_name}: publicamos ${f.data_type}, el lago tiene ${c.data_type}`);
    }
    if (c.numeric_precision != null || f.numeric_precision != null) {
      if (c.numeric_precision === f.numeric_precision && c.numeric_scale === f.numeric_scale) precOk++;
      // DIVERGENCIA DECLARADA, no defecto. Databricks: «NUMERIC_SCALE — for integral
      // numeric types 0, for DECIMAL the digits to the right, **NULL otherwise**».
      // FLOAT y DOUBLE no son integrales ni DECIMAL ⇒ escala NULL. DuckDB devuelve 0,
      // apartándose también de ANSI. Publicamos el CONTRATO, que es lo que declaramos.
      else if ((f.data_type === 'DOUBLE' || f.data_type === 'FLOAT')
               && c.numeric_precision === f.numeric_precision
               && f.numeric_scale === null && c.numeric_scale === 0) {
        declaradas++;
      } else {
        precMal++;
        if (ejemplos.length < 8) {
          ejemplos.push(
            `PRECIS.  ${logico}.${c.column_name}: publicamos ${f.numeric_precision}/${f.numeric_scale}, ` +
            `el motor daba ${c.numeric_precision}/${c.numeric_scale}`,
          );
        }
      }
    }
  }

  console.log(`\n   columnas del lago contrastadas : ${cols.length - sinteticas} (+${sinteticas} sintéticas, no son de Index)`);
  console.log(`   ${perdidas === 0 ? '✅' : '❌'} columnas PERDIDAS               : ${perdidas}`);
  console.log(`   ${tipoMal === 0 ? '✅' : '❌'} tipo publicado ≠ tipo físico    : ${tipoMal}   (coinciden: ${tipoOk})`);
  console.log(`   ${precMal === 0 ? '✅' : '❌'} precisión derivada ≠ la del motor: ${precMal}   (coinciden: ${precOk})`);
  if (declaradas) console.log(`   ℹ️  divergencias DECLARADAS (escala de FLOAT/DOUBLE, regla Databricks): ${declaradas}`);
  if (sinMapa) console.log(`   ⚠️  tipos del motor sin traducción en la sonda: ${sinMapa}`);
  if (malTipo.length) {
    console.log('\n   TIPOS que no casan (todos):');
    for (const e of malTipo) console.log(`     · ${e}`);
  }
  if (ejemplos.length) {
    console.log('\n   muestras:');
    for (const e of ejemplos) console.log(`     · ${e}`);
  }

  const verde = ms < 1000 && perdidas === 0 && tipoMal === 0 && precMal === 0;
  console.log(`\n${'═'.repeat(76)}`);
  console.log(verde ? '✅ GATE VERDE' : '❌ GATE ROJO');
  process.exit(verde ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
