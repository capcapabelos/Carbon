/**
 * F3-RETIRO · Harness e2e de VISTAS + EXPLAIN sobre el motor REAL (duck-server).
 *
 * Es el GATE del borrado físico del shim (Fase B): verifica que el SQL que
 * `buildDuckReadPlan` genera para vistas (CTEs) y para EXPLAIN corre de verdad
 * sobre Iceberg, con paridad contra la query directa equivalente. NO persiste
 * nada — construye un catálogo SINTÉTICO (base real + vistas en memoria), así
 * que no toca `datasets`.
 *
 * Correr (mismo control-plane del que se sincronizó el Warehouse + env duck):
 *   DUCK_SERVER_URL=https://duck-production-ef4a.up.railway.app \
 *   DUCK_JWT_SECRET=<el de Railway/Vercel> \
 *   dotenv -e .env.local -- tsx scripts/duckdb/f3-views-explain-harness.ts animal_events
 */
import supabaseAdmin from '../../lib/db/client';
import { duckQuery, DuckQueryError } from '../../lib/warehouse/query/duck-client';
import { buildDuckReadPlan, duckExplainPrefix, type DuckCatalogEntry } from '../../lib/warehouse/query/duck-plan';

interface DatasetRow {
  id: string;
  name: string;
  workspace_id: string | null;
  iceberg_namespace: string | null;
  schema: Array<{ name: string; type?: string }> | null;
}

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

/** Ejecuta un plan (ya cualificado) en duck-server; devuelve filas/columnas o lanza. */
async function runPlan(sql: string, workspaceId: string, overlaySchema: DatasetRow['schema']) {
  return duckQuery({ sql, workspaceId: workspaceId ?? 'f3-harness', maxRows: 50, overlaySchema: overlaySchema ?? [] });
}

async function harness(name: string): Promise<void> {
  console.log(`\n=== ${name} ===`);
  // Queremos una TABLA base (no una vista) por nombre, la más reciente.
  const { data: rows, error: err2 } = await supabaseAdmin
    .from('datasets')
    .select('id, name, workspace_id, iceberg_namespace, schema, view_definition')
    .ilike('name', name)
    .is('view_definition', null)
    .order('updated_at', { ascending: false })
    .limit(1);
  if (err2) { console.error(`  ✗ lookup: ${err2.message}`); failures++; return; }
  const ds = (rows ?? [])[0] as (DatasetRow & { view_definition: null }) | undefined;
  if (!ds) { console.error(`  ✗ no existe una TABLA base llamada "${name}"`); failures++; return; }

  const schema = ds.schema ?? [];
  const ws = ds.workspace_id ?? 'f3-harness';
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const base = ds.name;
  const firstCol = schema[0]?.name;
  console.log(`  · id=${ds.id} ns=${ds.iceberg_namespace ?? 'datasets(default)'} cols=${schema.length} col0=${firstCol ?? '—'}`);

  // Catálogo SINTÉTICO: la base real + 3 vistas en memoria (no se persisten).
  const cat = new Map<string, DuckCatalogEntry>();
  const baseEntry: DuckCatalogEntry = {
    id: ds.id, schema, iceberg_namespace: ds.iceberg_namespace ?? null, workspace_id: ds.workspace_id ?? null,
  };
  cat.set(base.toLowerCase(), baseEntry);
  cat.set('v_simple', { id: 'v_simple', viewSql: `SELECT * FROM ${q(base)}` });
  cat.set('v_nested', { id: 'v_nested', viewSql: `SELECT * FROM v_simple` });
  if (firstCol) {
    cat.set('v_agg', { id: 'v_agg', viewSql: `SELECT ${q(firstCol)}, count(*) AS n FROM ${q(base)} GROUP BY ${q(firstCol)}` });
  }

  // ── 1 · Vista simple corre sobre el motor + paridad con la query directa ──
  try {
    const planV = buildDuckReadPlan(`SELECT * FROM v_simple LIMIT 5`, cat);
    const planD = buildDuckReadPlan(`SELECT * FROM ${q(base)} LIMIT 5`, cat);
    check('plan vista OK', planV.ok, planV.ok ? '' : (planV as any).error);
    check('plan directo OK', planD.ok);
    if (planV.ok && planD.ok) {
      check('SQL de vista contiene una CTE', /^WITH "v_simple" AS \(/.test(planV.plan.sql));
      const rv = await runPlan(planV.plan.sql, ws, schema);
      const rd = await runPlan(planD.plan.sql, ws, schema);
      const colsV = rv.columns.filter(c => !c.name.startsWith('__')).map(c => c.name);
      const colsD = rd.columns.filter(c => !c.name.startsWith('__')).map(c => c.name);
      check('vista devuelve filas', rv.rows.length > 0, `${rv.rows.length} filas`);
      check('columnas TIPADAS', rv.columns.every(c => !!c.type), rv.columns.slice(0, 4).map(c => `${c.name}:${c.type}`).join(', '));
      check('paridad columnas vista↔directo', JSON.stringify(colsV) === JSON.stringify(colsD), `V=[${colsV.slice(0,4)}] D=[${colsD.slice(0,4)}]`);
      check('paridad rowcount vista↔directo', rv.rows.length === rd.rows.length, `V=${rv.rows.length} D=${rd.rows.length}`);
    }
  } catch (e) { check('vista simple', false, (e as DuckQueryError).info?.message ?? String(e)); }

  // ── 2 · Vista ANIDADA (v_nested → v_simple → base) ──
  try {
    const plan = buildDuckReadPlan(`SELECT * FROM v_nested LIMIT 5`, cat);
    check('plan vista anidada OK', plan.ok, plan.ok ? '' : (plan as any).error);
    if (plan.ok) {
      const iInner = plan.plan.sql.indexOf('"v_simple" AS (');
      const iOuter = plan.plan.sql.indexOf('"v_nested" AS (');
      check('orden topológico (v_simple antes de v_nested)', iInner >= 0 && iOuter >= 0 && iInner < iOuter);
      const r = await runPlan(plan.plan.sql, ws, schema);
      check('vista anidada devuelve filas', r.rows.length > 0, `${r.rows.length} filas`);
    }
  } catch (e) { check('vista anidada', false, (e as DuckQueryError).info?.message ?? String(e)); }

  // ── 3 · Vista con AGREGACIÓN (GROUP BY) ──
  if (firstCol) {
    try {
      const plan = buildDuckReadPlan(`SELECT * FROM v_agg ORDER BY n DESC LIMIT 5`, cat);
      check('plan vista agregación OK', plan.ok, plan.ok ? '' : (plan as any).error);
      if (plan.ok) {
        const r = await runPlan(plan.plan.sql, ws, schema);
        check('vista agregación devuelve filas', r.rows.length > 0, `${r.rows.length} grupos`);
        check('columna n presente', r.columns.some(c => c.name === 'n'));
      }
    } catch (e) { check('vista agregación', false, (e as DuckQueryError).info?.message ?? String(e)); }
  }

  // ── 4 · EXPLAIN nativo de DuckDB sobre el plan ──
  for (const prefix of ['EXPLAIN', 'EXPLAIN ANALYZE']) {
    try {
      const plan = buildDuckReadPlan(`SELECT * FROM ${q(base)} LIMIT 10`, cat);
      if (!plan.ok) { check(`${prefix} plan`, false, (plan as any).error); continue; }
      const sql = `${duckExplainPrefix(prefix)} ${plan.plan.sql}`;
      const r = await duckQuery({ sql, workspaceId: ws, maxRows: 50 });
      check(`${prefix} corre sobre el motor`, r.rows.length > 0, `${r.rows.length} filas de plan`);
    } catch (e) { check(prefix, false, (e as DuckQueryError).info?.message ?? String(e)); }
  }
}

async function main(): Promise<void> {
  const names = process.argv.slice(2);
  if (names.length === 0) {
    console.error('uso: tsx scripts/duckdb/f3-views-explain-harness.ts <dataset> [<dataset> ...]');
    process.exit(1);
  }
  console.log(`· duck-server: ${process.env.DUCK_SERVER_URL}`);
  for (const n of names) await harness(n);
  console.log(`\n${failures === 0 ? '✓ TODO VERDE (gate de borrado del shim OK)' : `✗ ${failures} FALLO(S) — NO borrar el shim`}`);
  process.exit(failures === 0 ? 0 : 2);
}

main().catch((err) => { console.error('\n✗ abortó:', err); process.exit(1); });
