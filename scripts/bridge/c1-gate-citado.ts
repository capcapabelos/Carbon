// scripts/bridge/c1-gate-citado.ts
//
// ⭐ C1 · GATE — ¿emite el plan SQL que Spark ACEPTA?
//
//   kubectl port-forward -n spark svc/spark-bridge 18080:80
//   BRIDGE_JWT_SECRET=… npx tsx scripts/bridge/c1-gate-citado.ts
//
// ── QUÉ MIDE, Y POR QUÉ NO BASTA CON EL TEST UNITARIO ────────────────────────
//
// `inline-relation.test.ts` fija la FORMA del SQL (que la CTE lleve backtick). Esto
// fija lo único que importa de verdad: **que el motor lo parsee**. Son preguntas
// distintas, y la primera puede pasar mientras la segunda falla — que es exactamente
// lo que ocurrió con D1 durante semanas: el plan estaba «bien» según sus tests y
// producía `ParseException` en producción.
//
// ⇒ Se construye un plan REAL con `buildDuckReadPlan` y se manda su salida a Spark.
//
// ── EL CONTROL NEGATIVO NO ESTÁ SIMULADO ─────────────────────────────────────
//
// El negativo se produce con el MISMO código, pidiéndole `dialect:'duckdb'` — que es
// literalmente lo que el plan emitía antes de C1 hacia Spark. Si ese SQL fuera
// aceptado, este gate no probaría nada; que Spark lo rechace es lo que demuestra que
// la sonda sabe distinguir.
//
// Salida 0 sólo si: los 3 casos en `spark` PASAN **y** los 3 en `duckdb` FALLAN.

import { createHmac } from 'node:crypto';
import { buildDuckReadPlan, type DuckCatalogEntry } from '../../lib/warehouse/query/duck-plan';
import { sqlDeValores } from '../../lib/warehouse/catalog-sql/inline-relation';
import type { PlanDialect } from '../../lib/warehouse/query/ident';

const BASE = process.env.BRIDGE_URL ?? 'http://127.0.0.1:18080';
const SECRETO = process.env.BRIDGE_JWT_SECRET ?? '';
const AUD = process.env.BRIDGE_JWT_AUDIENCE ?? 'carbon-bridge';
const WS = process.env.WORKSPACE_ID ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
/** Tabla REAL de `main.default` — la sonda tiene que resolver de verdad, no en teoría. */
const TABLA = process.env.C1_TABLA ?? 'enclosure_zones';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function tok(): string {
  const a = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub: 'c1-gate-citado', workspaceId: WS, aud: AUD, iat: a, exp: a + 900 });
  return `${h}.${b}.${createHmac('sha256', SECRETO).update(`${h}.${b}`).digest('base64url')}`;
}

async function ej(sql: string): Promise<{ ok: boolean; err?: string }> {
  const r = await fetch(`${BASE}/v1/statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tok()}` },
    body: JSON.stringify({ statement: sql, wait_timeout_s: 45 }),
    signal: AbortSignal.timeout(90_000),
  });
  const c: any = await r.json();
  return c.status === 'SUCCEEDED' ? { ok: true } : { ok: false, err: String(c.error ?? c.status).slice(0, 160) };
}

/** El catálogo de la sonda: una base real, una vista sobre ella y una relación inline. */
function catalogo(dialect: PlanDialect): Map<string, DuckCatalogEntry> {
  return new Map<string, DuckCatalogEntry>([
    [TABLA, { id: `ds-${TABLA}`, iceberg_namespace: 'main.default', workspace_id: WS, legible: true }],
    ['c1_vista', { id: 'ds-c1-vista', viewSql: `SELECT * FROM ${TABLA}`, workspace_id: WS, legible: true }],
    ['information_schema.tables', {
      id: 'inline:information_schema.tables',
      inlineSql: sqlDeValores(['table_name'], [{ table_name: TABLA }], dialect),
    } as DuckCatalogEntry],
  ]);
}

/**
 * `esD1` = este caso emite un identificador CITADO, que es lo que D1 rompía.
 *
 * ⚠️ Distinguirlo no es un detalle: la 1ª versión de este gate exigía que los TRES
 * casos fallaran en el negativo, y salió rojo con el sistema correcto. La tabla base
 * en dialecto `duckdb` **no emite ningún CTE** —el CTE de alias es de la rama de
 * Spark—, así que su SQL no contiene comilla alguna: pedirle que Spark lo rechace es
 * pedir lo que no puede pasar. El negativo sólo aplica donde había defecto.
 */
const CASOS: Array<{ n: string; sql: string; esD1: boolean }> = [
  { n: 'tabla base', sql: `SELECT * FROM ${TABLA} LIMIT 1`, esD1: false },
  { n: '⭐ VISTA (D1·a)', sql: 'SELECT * FROM c1_vista LIMIT 1', esD1: true },
  { n: '⭐ information_schema (D1·b)', sql: 'SELECT * FROM information_schema.tables LIMIT 1', esD1: true },
];

async function correr(dialect: PlanDialect): Promise<boolean[]> {
  const cat = catalogo(dialect);
  const res: boolean[] = [];
  for (const c of CASOS) {
    const p = buildDuckReadPlan(c.sql, cat, { dialect });
    if (!p.ok) { console.log(`     ⛔ ${c.n.padEnd(30)} el PLAN falló: ${p.error}`); res.push(false); continue; }
    const r = await ej(p.plan.sql);
    console.log(`     ${r.ok ? '✅' : '⛔'} ${c.n.padEnd(30)} ${r.ok ? 'Spark lo acepta' : (r.err ?? '').replace(/\s+/g, ' ').slice(0, 110)}`);
    res.push(r.ok);
  }
  return res;
}

async function main() {
  if (!SECRETO) { console.error('Falta BRIDGE_JWT_SECRET'); process.exit(2); }
  console.log(`\n⭐ C1 · GATE DEL CITADO — el plan contra el parser real   tabla=${TABLA}\n`);

  console.log('  ── dialect:"spark"  (lo que se emite DESDE C1 — debe PASAR) ────────');
  const spark = await correr('spark');

  console.log('\n  ── dialect:"duckdb" (lo que se emitía ANTES — CONTROL NEGATIVO) ────');
  console.log('     (mismo código, otro dialecto: es literalmente el SQL de antes de C1)');
  const duck = await correr('duckdb');

  const pasanSpark = spark.every(Boolean);
  // El negativo se evalúa SÓLO sobre los casos que citaban un identificador.
  const fallanDuck = CASOS.every((c, i) => (c.esD1 ? !duck[i] : true));
  const nD1 = CASOS.filter((c) => c.esD1).length;

  console.log(`\n${'─'.repeat(74)}`);
  console.log(`  spark  · los ${CASOS.length} aceptados ......... ${pasanSpark ? 'SÍ ✅' : 'NO ⛔'}`);
  console.log(`  duckdb · los ${nD1} de D1 rechazados ... ${fallanDuck ? 'SÍ ✅' : 'NO ⚠️  (el negativo no discrimina)'}`);
  console.log(`${'─'.repeat(74)}`);
  const ok = pasanSpark && fallanDuck;
  console.log(ok
    ? '  🏁 C1 VERDE — el plan emite SQL que Spark parsea, y la forma anterior NO.\n'
    : '  ⛔ C1 ROJO.\n');
  process.exit(ok ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(2); });
