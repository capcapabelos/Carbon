/**
 * F3.3 · EQUIVALENCE HARNESS — el gate de correctitud de Junction.
 *
 * Dos trabajos, ambos contra los servicios REALES:
 *
 *   A) CROSS-ENGINE  — para cada dataset: ¿DuckDB (SQL, duck-server) y ml-runner
 *      (ops estructuradas, pyiceberg) devuelven LO MISMO leyendo LA MISMA tabla
 *      física Iceberg? Es la validación de la tesis central de Junction: motores
 *      plurales sobre una cintura estrecha. Si discrepan, la cintura no es cintura.
 *
 *   B) FEATURE PROBES — corre `SQL_FEATURE_PROBES` contra DuckDB y DERIVA la
 *      whitelist de features que se escribe en `capabilities().features`
 *      (`lib/compute/engines/duckdb.ts`), hoy vacía A PROPÓSITO. La lista blanca
 *      sale de una EJECUCIÓN, nunca escrita a mano.
 *
 * NO reimplementa la comparación: usa `lib/compute/equivalence.ts` (el núcleo puro
 * de F3.0, con sort-before-compare, tolerancia relativa de floats, coerción del
 * formato de cable y guard de no-determinismo). Este script solo aporta la I/O.
 *
 * Eje COMPLEMENTARIO al de `f1-differential-parity.ts`, que compara el SUBSTRATO
 * (PG `dataset_rows` ↔ DuckDB sobre Iceberg). Aquí el substrato es el mismo y lo
 * que se compara son los MOTORES.
 *
 * Es de solo LECTURA: no escribe, no crea ni borra nada.
 *
 * Correr:
 *   DUCK_SERVER_URL=https://duck-production-ef4a.up.railway.app \
 *   DUCK_JWT_SECRET=<el de Railway/Vercel> \
 *   dotenv -e .env.local -- tsx scripts/duckdb/f3-equivalence-harness.ts [dataset...]
 *
 *   · sin argumentos → solo las sondas de features (no necesita datasets).
 *   · con nombres/ids de dataset → además el diferencial cross-engine de cada uno.
 */
import supabaseAdmin from '../../lib/db/client';
import { duckQuery, DuckQueryError } from '../../lib/warehouse/query/duck-client';
import { datasetFqn } from '../../lib/warehouse/query/fqn';
import { readDatasetPage } from '../../lib/lakehouse/read-client';
import {
  compareResults,
  type TabularResult,
  type EquivalenceReport,
} from '../../lib/compute/equivalence';
import { SQL_FEATURE_PROBES, type SqlFeature } from '../../lib/compute/feature-probes';

const ROW_LIMIT = Number(process.env.F3_ROW_LIMIT ?? 200);

let failures = 0;
const supported: SqlFeature[] = [];
const unsupported: Array<{ feature: SqlFeature; why: string }> = [];
/** Datasets que "coincidieron" con 0 filas en ambos motores — evidencia NULA. */
const vacuous: string[] = [];

function line(ok: boolean, label: string, detail = ''): void {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

/** Resume un veredicto en una línea legible (la causa raíz, no el volcado). */
function describe(r: EquivalenceReport): string {
  if (r.verdict === 'MATCH') return `${r.rowsA} filas idénticas`;
  if (r.verdict === 'UNCOMPARABLE') return `no comparable: ${r.nonDeterminism?.join('; ')}`;
  const d = r.diff!;
  switch (d.kind) {
    case 'column-set':
      return `columnas: solo en ${r.a}=[${d.onlyInA}] · solo en ${r.b}=[${d.onlyInB}]`;
    case 'row-count':
      return `filas: ${r.a}=${r.rowsA} vs ${r.b}=${r.rowsB}`;
    case 'cell-value':
      return `fila ${d.rowIndex} col "${d.column}": ${r.a}=${JSON.stringify(d.valueA)} vs ${r.b}=${JSON.stringify(d.valueB)} (${d.mismatchedCells} celdas)`;
    default:
      return d.message;
  }
}

// ── B · SONDAS DE FEATURES (deriva la whitelist) ──────────────────────────────

async function runFeatureProbes(workspaceId: string): Promise<void> {
  console.log(`\n▶ B · Sondas de features contra DuckDB (${SQL_FEATURE_PROBES.length})\n`);

  for (const probe of SQL_FEATURE_PROBES) {
    let actual: TabularResult;
    try {
      const r = await duckQuery({ sql: probe.sql, workspaceId, maxRows: 100 });
      actual = { columns: r.columns, rows: r.rows };
    } catch (err) {
      const msg = err instanceof DuckQueryError ? err.info.message : String(err);
      unsupported.push({ feature: probe.feature, why: `rechazada: ${msg.slice(0, 120)}` });
      console.log(`  ✗ ${probe.feature} — no soportada (${msg.slice(0, 90)})`);
      continue; // una feature no soportada NO es un fallo del harness: es el dato.
    }

    // Las sondas son deterministas por construcción (ver feature-probes.test.ts),
    // así que el orden del resultado ES parte de lo que se comprueba cuando la
    // sonda trae ORDER BY; sin él, el comparador ordena canónicamente.
    const rep = compareResults(actual, probe.expected, {
      labelA: 'duckdb',
      labelB: 'esperado',
      orderSignificant: /\border\s+by\b/i.test(probe.sql),
    });

    if (rep.verdict === 'MATCH') {
      supported.push(probe.feature);
      console.log(`  ✓ ${probe.feature}`);
    } else {
      // Parsea pero computa distinto: el fallo MÁS caro, y por eso cuenta como
      // fallo del harness (a diferencia de "no soportada").
      unsupported.push({ feature: probe.feature, why: `resultado distinto: ${describe(rep)}` });
      line(false, `${probe.feature} — SINTAXIS OK pero RESULTADO DISTINTO`, describe(rep));
    }
  }
}

// ── A · DIFERENCIAL CROSS-ENGINE (DuckDB ↔ ml-runner) ─────────────────────────

interface DatasetRow {
  id: string;
  name: string;
  workspace_id: string | null;
  iceberg_namespace: string | null;
  schema: Array<{ name: string; type?: string }> | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function resolveDataset(nameOrId: string): Promise<DatasetRow | null> {
  // Se RAMIFICA por forma en vez de usar un `.or(id.eq.…,name.eq.…)`: `datasets.id`
  // es `uuid`, así que comparar un nombre contra él hace fallar la consulta ENTERA
  // en PostgREST — y con un `.or()` el fallo se lleva por delante también la rama
  // por nombre. (Es exactamente lo que ocurrió en la 1ª ejecución del harness.)
  const base = supabaseAdmin.from('datasets').select('id, name, workspace_id, iceberg_namespace, schema');
  const { data, error } = UUID_RE.test(nameOrId)
    ? await base.eq('id', nameOrId).limit(1).maybeSingle()
    : await base.eq('name', nameOrId).limit(1).maybeSingle();
  // El error NO se traga: un fallo de lookup que se reporta como "no existe" manda
  // a depurar el dataset equivocado.
  if (error) throw new Error(`lookup "${nameOrId}": ${error.message}`);
  return (data as DatasetRow | null) ?? null;
}

function q(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

async function crossEngineDiff(nameOrId: string): Promise<void> {
  console.log(`\n  ── ${nameOrId}`);
  let ds: DatasetRow | null;
  try {
    ds = await resolveDataset(nameOrId);
  } catch (err) {
    return line(false, nameOrId, `lookup falló: ${String(err).slice(0, 140)}`);
  }
  if (!ds) return line(false, nameOrId, 'no existe en `datasets` (control-plane)');

  const schema = Array.isArray(ds.schema) ? ds.schema : [];
  const cols = schema.map((c) => c.name).filter(Boolean);
  if (cols.length === 0) return line(false, ds.name, 'sin `datasets.schema` — nada que proyectar');

  const fqn = datasetFqn('lake', ds.iceberg_namespace, ds.id);
  const projection = cols.map(q).join(', ');

  // La proyección EXPLÍCITA a las columnas de negocio es lo que hace comparable a
  // los dos motores: `SELECT *` en DuckDB arrastraría __row_index/__row_id, que
  // read-client retira salvo `includeIdentity` → daría un column-set falso.
  // Se ordena por __row_index para que ambos lados recorran las MISMAS filas; si
  // la tabla aún no tiene identidad backfilled, se cae a orden libre.
  let duckRes: TabularResult;
  let ordered = true;
  try {
    const r = await duckQuery({
      sql: `SELECT ${projection} FROM ${fqn} ORDER BY "__row_index" LIMIT ${ROW_LIMIT}`,
      workspaceId: ds.workspace_id ?? 'f3-harness',
      overlaySchema: schema,
      maxRows: ROW_LIMIT,
    });
    duckRes = { columns: r.columns, rows: r.rows };
  } catch {
    ordered = false;
    try {
      const r = await duckQuery({
        sql: `SELECT ${projection} FROM ${fqn} LIMIT ${ROW_LIMIT}`,
        workspaceId: ds.workspace_id ?? 'f3-harness',
        overlaySchema: schema,
        maxRows: ROW_LIMIT,
      });
      duckRes = { columns: r.columns, rows: r.rows };
    } catch (err) {
      const msg = err instanceof DuckQueryError ? err.info.message : String(err);
      return line(false, ds.name, `DuckDB no pudo leer ${fqn}: ${msg.slice(0, 120)}`);
    }
  }

  let runnerRes: TabularResult;
  try {
    const page = await readDatasetPage(ds.id, {
      schema,
      namespace: ds.iceberg_namespace ?? undefined,
      columns: cols,
      afterRowIndex: ordered ? -1 : undefined,
      orderByRowIndex: ordered,
      limit: ROW_LIMIT,
    });
    runnerRes = { columns: cols.map((name) => ({ name })), rows: page.rows };
  } catch (err) {
    return line(false, ds.name, `ml-runner no pudo leer: ${String(err).slice(0, 120)}`);
  }

  // Sin orden común, comparar posicionalmente sería un falso MISMATCH garantizado:
  // se delega en el sort-before-compare canónico del comparador.
  const rep = compareResults(duckRes, runnerRes, {
    labelA: 'duckdb',
    labelB: 'mlrunner',
    orderSignificant: ordered,
  });

  const label = `${ds.name} (${cols.length} cols${ordered ? '' : ', sin identidad → orden libre'})`;

  // MATCH VACUO: si AMBOS motores devuelven 0 filas, coincidir no prueba NADA sobre
  // su equivalencia — y un ✓ ahí hace que el harness mienta por omisión. Además
  // suele delatar otra cosa: el control-plane afirmando filas que ya no existen en
  // ningún substrato (visto en vivo con `logs_sistema`: row_count=5000, 0 en
  // Iceberg y 0 en PG). Se marca aparte y NO cuenta como evidencia.
  if (rep.verdict === 'MATCH' && rep.rowsA === 0 && rep.rowsB === 0) {
    vacuous.push(ds.name);
    console.log(`  ⚠ ${label} — VACUO: los dos motores devolvieron 0 filas (no prueba equivalencia)`);
    return;
  }

  line(rep.verdict === 'MATCH', label, describe(rep));
}

// ── main ──────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const names = process.argv.slice(2);

  console.log('═══ F3 · Equivalence harness (Junction) ═══');
  console.log(`duck-server: ${process.env.DUCK_SERVER_URL ?? '(sin configurar)'}`);
  console.log(`ml-runner:   ${process.env.ML_RUNNER_URL ?? '(sin configurar)'}`);

  if (!process.env.DUCK_SERVER_URL) {
    console.error('\n✗ DUCK_SERVER_URL no configurada — el harness no puede correr.');
    process.exit(2);
  }

  if (names.length > 0) {
    console.log(`\n▶ A · Diferencial cross-engine DuckDB ↔ ml-runner (${names.length} datasets)`);
    if (!process.env.ML_RUNNER_URL) {
      console.log('  ⚠ ML_RUNNER_URL no configurada — se omite el eje cross-engine.');
    } else {
      for (const n of names) await crossEngineDiff(n);
    }
  } else {
    console.log('\n▶ A · (omitido: sin datasets en argv)');
  }

  // Las sondas no tocan el catálogo → cualquier workspace sirve para firmar el JWT.
  await runFeatureProbes(process.env.F3_WORKSPACE_ID ?? 'f3-harness');

  // ── El entregable: la whitelist DERIVADA ──
  console.log('\n═══ WHITELIST DERIVADA (motor duckdb) ═══');
  console.log(`soportadas: ${supported.length} · no soportadas: ${unsupported.length}`);
  if (unsupported.length) {
    console.log('\nno soportadas:');
    for (const u of unsupported) console.log(`  · ${u.feature} — ${u.why}`);
  }
  console.log('\n→ Pegar en `capabilities().features` de lib/compute/engines/duckdb.ts:\n');
  console.log(`    features: [${supported.map((f) => `'${f}'`).join(', ')}],`);

  if (vacuous.length) {
    console.log('\n⚠ MATCHES VACUOS (0 filas en ambos motores — NO son evidencia):');
    for (const n of vacuous) console.log(`  · ${n}`);
    console.log('  → revisar deriva del control-plane: `datasets.row_count` puede estar');
    console.log('    afirmando filas que ya no existen en ningún substrato.');
  }

  console.log(`\n${failures === 0 ? '✅ SIN DIVERGENCIAS' : `❌ ${failures} FALLO(S)`}`);
  console.log('(una feature "no soportada" NO es un fallo: es el dato que se busca.');
  console.log(' Un fallo = dos motores que discrepan, o una sonda que computa mal.)');
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('\n✗ harness abortado:', err);
  process.exit(2);
});
