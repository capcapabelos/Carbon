/**
 * F4a · GATE de la absorción del SQL Editor — paridad PUERTA ↔ BYPASS.
 *
 * F4a cambió el camino por el que el SQL Editor llega al motor: antes era
 * `buildCatalog + buildDuckReadPlan + duckQuery` inline en la route (el bypass);
 * ahora es `runQuery` (Junction), que además valida tenencia POR TABLA.
 *
 * Este harness ejecuta LAS DOS RUTAS sobre el MISMO SQL y las compara con el
 * comparador de F3 (`lib/compute/equivalence.ts`) — no con un `===` improvisado, así
 * que hereda gratis el sort-before-compare, la tolerancia relativa de floats, la
 * canonicalización de timestamps y el guard de no-determinismo.
 *
 * Si esto no sale limpio, la absorción es una REGRESIÓN, no una migración.
 *
 * Además ejercita en vivo los RECHAZOS de gobernanza que la puerta añade y el
 * bypass no tenía (tabla inexistente, cross-workspace, write).
 *
 * Correr:
 *   DUCK_SERVER_URL=… DUCK_JWT_SECRET=… \
 *   npx dotenv -e .env.local -- npx tsx scripts/duckdb/f4a-door-parity.ts <dataset…>
 */
import { runQuery, QueryRejectedError } from '../../lib/compute/junction';
import type { PrincipalWarehouse } from '../../lib/warehouse/catalog-sql/principal';
import { buildWarehouseCatalog } from '../../lib/warehouse/query/catalog';
import { buildDuckReadPlan, duckExplainPrefix } from '../../lib/warehouse/query/duck-plan';
import { extractExplainPrefix } from '../../lib/warehouse/query/sql-parse';
import { duckQuery } from '../../lib/warehouse/query/duck-client';
import { compareResults, type TabularResult } from '../../lib/compute/equivalence';
import supabaseAdmin from '../../lib/db/client';

let failures = 0;
/** Comparaciones que no prueban nada (no-determinismo) — ni verde ni rojo. */
const uncomparable: string[] = [];
function check(ok: boolean, label: string, detail = ''): void {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

/**
 * La ruta VIEJA, reproducida FIELMENTE (es la referencia de paridad: si miente,
 * el harness miente).
 *
 * Detalle que costó un falso fallo: la route separaba el prefijo EXPLAIN **antes**
 * de planificar y lo re-anteponía al SQL ya planificado. Omitirlo solo se nota con
 * VISTAS — el plan antepone sus CTEs y sale `WITH v AS (…) EXPLAIN SELECT …`, que es
 * un error de sintaxis. Con tablas planas no hay CTE y el fallo no aparece.
 */
async function viaBypass(principal: PrincipalWarehouse, rawSql: string, limit: number): Promise<TabularResult> {
  const catalog = await buildWarehouseCatalog(principal);
  const explain = extractExplainPrefix(rawSql);
  const body = explain ? explain.rest : rawSql;
  const planResult = buildDuckReadPlan(body, catalog);
  if (!planResult.ok) throw new Error(`plan: ${planResult.error}`);
  const { plan } = planResult;
  if (!plan.workspaceId) throw new Error('sin workspace');
  const duck = await duckQuery({
    sql: explain ? `${duckExplainPrefix(explain.prefix)} ${plan.sql}` : plan.sql,
    workspaceId: plan.workspaceId,
    maxRows: limit,
    overlaySchema: explain ? [] : plan.overlaySchema,
  });
  // El bypass retiraba la identidad reservada AQUÍ; la puerta lo hace dentro.
  const cols = duck.columns.filter((c) => !c.name.startsWith('__'));
  const rows = duck.rows.map((r) => {
    const o: Record<string, unknown> = {};
    for (const c of cols) o[c.name] = (r as Record<string, unknown>)[c.name];
    return o;
  });
  return { columns: cols, rows };
}

async function parity(principal: PrincipalWarehouse, label: string, sql: string, limit = 100): Promise<void> {
  let bypass: TabularResult;
  let door: TabularResult;
  try {
    bypass = await viaBypass(principal, sql, limit);
  } catch (err) {
    return check(false, label, `la ruta VIEJA falló: ${String(err).slice(0, 120)}`);
  }
  try {
    const r = await runQuery(sql, principal, { maxRows: limit });
    door = { columns: r.columns, rows: r.rows };
  } catch (err) {
    return check(false, label, `la PUERTA falló: ${String(err).slice(0, 160)}`);
  }
  // El orden importa sii el SQL lo fija. `rowCap` es imprescindible: sin él, dos
  // lecturas independientes truncadas al cap darían MISMATCH sin probar nada.
  const rep = compareResults(bypass, door, {
    labelA: 'bypass',
    labelB: 'puerta',
    orderSignificant: /\border\s+by\b/i.test(sql),
    rowCap: limit,
  });
  if (rep.verdict === 'UNCOMPARABLE') {
    // No es un fallo, pero TAMPOCO es evidencia: se marca aparte para que un
    // harness lleno de "incomparables" no se lea como un harness en verde.
    uncomparable.push(label);
    console.log(`  ⚠ ${label} — ${rep.nonDeterminism?.join('; ')}`);
    return;
  }
  check(
    rep.verdict === 'MATCH',
    label,
    rep.verdict === 'MATCH' ? `${rep.rowsA} filas idénticas` : rep.diff?.message ?? rep.verdict,
  );
}

/** Comprueba que la puerta RECHAZA lo que debe, con el motivo correcto. */
async function rejects(userId: string, label: string, sql: string, reason: string): Promise<void> {
  try {
    await runQuery(sql, { userId }, { maxRows: 10 });
    check(false, label, 'NO rechazó (debía hacerlo)');
  } catch (err) {
    if (err instanceof QueryRejectedError) {
      check(err.reason === reason, label, `reason=${err.reason} (esperado ${reason})`);
    } else {
      check(false, label, `lanzó otro error: ${String(err).slice(0, 120)}`);
    }
  }
}

async function main(): Promise<void> {
  const names = process.argv.slice(2);
  if (names.length === 0) {
    console.error('uso: tsx scripts/duckdb/f4a-door-parity.ts <dataset…>');
    process.exit(2);
  }

  // M5·N2 — el catálogo es per-WORKSPACE; el usuario sólo aporta la autoría.
  const { data: first } = await supabaseAdmin
    .from('datasets').select('created_by, name, workspace_id').eq('name', names[0]).limit(1).maybeSingle();
  const userId = (first as any)?.created_by;
  const workspaceId = (first as any)?.workspace_id;
  if (!userId || !workspaceId) { console.error(`no se resolvió el principal de "${names[0]}"`); process.exit(2); }
  const principal: PrincipalWarehouse = { userId, workspaceId };

  console.log('═══ F4a · paridad PUERTA ↔ BYPASS ═══');
  console.log(`principal: ${userId}\n`);

  console.log('▶ Paridad de resultado (mismo SQL, dos caminos)');
  for (const n of names) {
    // Un ORDER BY TOTAL (todas las columnas) hace la sonda determinista: con cap,
    // las filas devueltas son siempre las mismas → la comparación SÍ es evidencia.
    await parity(principal, `SELECT * FROM ${n} (ordenado)`, `SELECT * FROM ${n} ORDER BY ALL`);
    await parity(principal, `COUNT(*) de ${n}`, `SELECT count(*) AS n FROM ${n}`);
    await parity(principal, `ORDER BY + LIMIT de ${n}`, `SELECT * FROM ${n} ORDER BY 1 LIMIT 25`);
    // Sin orden: se ESPERA UNCOMPARABLE si trunca — documenta el hallazgo en vivo.
    await parity(principal, `SELECT * FROM ${n} (sin orden)`, `SELECT * FROM ${n}`);
  }
  await parity(principal, 'CTE + agregación', `WITH t AS (SELECT * FROM ${names[0]}) SELECT count(*) AS n FROM t`);
  await parity(principal, 'EXPLAIN', `EXPLAIN SELECT * FROM ${names[0]}`);

  console.log('\n▶ Gobernanza que la puerta AÑADE (el bypass no la tenía)');
  await rejects(userId, 'tabla inexistente → unresolved-table', 'SELECT * FROM __no_existe_jamas__', 'unresolved-table');
  await rejects(userId, 'sin tablas del Warehouse → no-tables', 'SELECT 1 AS n', 'no-tables');
  await rejects(userId, 'DML → write-not-enabled', `DELETE FROM ${names[0]} WHERE 1=0`, 'write-not-enabled');
  await rejects(userId, 'DDL → write-not-enabled', 'CREATE TABLE x (a INT)', 'write-not-enabled');
  await rejects(userId, 'write oculto tras CTE → write-not-enabled', `WITH t AS (SELECT 1) INSERT INTO ${names[0]} SELECT * FROM t`, 'write-not-enabled');

  // Cross-workspace: solo se puede probar si el usuario tiene datasets en ≥2 workspaces.
  const { data: ws } = await supabaseAdmin
    .from('datasets').select('name, workspace_id').eq('created_by', userId)
    .not('workspace_id', 'is', null).not('iceberg_namespace', 'is', null).limit(200);
  const byWs = new Map<string, string>();
  for (const d of (ws ?? []) as any[]) if (!byWs.has(d.workspace_id)) byWs.set(d.workspace_id, d.name);
  if (byWs.size >= 2) {
    const [a, b] = Array.from(byWs.values());
    await rejects(userId, `cross-workspace (${a} ⨯ ${b})`,
      `SELECT * FROM "${a}" AS x JOIN "${b}" AS y ON 1=1`, 'cross-workspace');
  } else {
    console.log(`  ⚠ cross-workspace NO probado: el principal solo tiene datasets en ${byWs.size} workspace(s)`);
  }

  console.log(`\n${failures === 0 ? '✅ LA ABSORCIÓN NO REGRESA NADA' : `❌ ${failures} FALLO(S) — la absorción SÍ regresa`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => { console.error('\n✗ harness abortado:', err); process.exit(2); });
