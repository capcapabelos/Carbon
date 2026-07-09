/**
 * audit-migration-drift.ts — ¿cuánto ha driftado la BD de control-plane (.env.local
 * SUPABASE_DB_URL) respecto a supabase/migrations?
 *
 * Motivación: 2026-07-09 descubrimos que `record_dataset_schema_version` corría un
 * cuerpo VIEJO (revertido por fuera) mientras el repo ya lo tenía arreglado. Un fix
 * `CREATE OR REPLACE` dentro de una migración ya-aplicada NUNCA se re-ejecuta, así que
 * el drift queda invisible. Esto lo hace visible.
 *
 * Qué compara:
 *   1. schema_migrations (si existe el runner de supabase) — versiones registradas.
 *   2. TABLAS declaradas (CREATE TABLE) vs. presentes (information_schema.tables).
 *   3. FUNCIONES declaradas (CREATE OR REPLACE FUNCTION) vs. presentes (pg_proc).
 *   4. DRIFT de cuerpo: el `prosrc` vivo vs. la ÚLTIMA definición del repo (normalizado)
 *      → detecta reverts out-of-band como el que nos mordió.
 *   5. COLUMNAS añadidas (ALTER TABLE ADD COLUMN) vs. presentes.
 *
 * Correr:
 *   npx dotenv -e .env.local -- tsx scripts/dataspaces/audit-migration-drift.ts
 */
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { workerDb } from '../../lib/db/worker-pool';

const MIG_DIR = join(process.cwd(), 'supabase', 'migrations');

const C = {
  red: (s: string) => `\x1b[31m${s}\x1b[0m`,
  green: (s: string) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s: string) => `\x1b[33m${s}\x1b[0m`,
  cyan: (s: string) => `\x1b[36m${s}\x1b[0m`,
  dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
};

interface Declared {
  tables: Map<string, string>;        // name → first migration that declares it
  functions: Map<string, { body: string; file: string }>; // name → LATEST body + file
  columns: Map<string, string>;       // "table.column" → first migration
}

/** Extrae el cuerpo de una función a partir del índice del `AS $tag$ ... $tag$`. */
function extractFunctionBodies(sql: string): Array<{ name: string; body: string }> {
  const out: Array<{ name: string; body: string }> = [];
  const re = /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+(?:public\.)?"?(\w+)"?\s*\(/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) {
    const name = m[1];
    // Buscar el primer `AS $tag$` tras la firma.
    const asMatch = /\bAS\s+(\$[A-Za-z0-9_]*\$)/g;
    asMatch.lastIndex = re.lastIndex;
    const a = asMatch.exec(sql);
    if (!a) continue;
    const tag = a[1];
    const bodyStart = a.index + a[0].length;
    const closeIdx = sql.indexOf(tag, bodyStart);
    if (closeIdx === -1) continue;
    out.push({ name, body: sql.slice(bodyStart, closeIdx) });
  }
  return out;
}

function collectDeclared(): { decl: Declared; files: string[] } {
  const files = readdirSync(MIG_DIR).filter((f) => f.endsWith('.sql')).sort();
  const decl: Declared = { tables: new Map(), functions: new Map(), columns: new Map() };

  for (const file of files) {
    const sql = readFileSync(join(MIG_DIR, file), 'utf8');

    // Tablas — exige `(` de apertura tras el nombre para descartar prosa de comentarios.
    const tableRe = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?"?(\w+)"?\s*\(/gi;
    let t: RegExpExecArray | null;
    while ((t = tableRe.exec(sql)) !== null) {
      if (!decl.tables.has(t[1])) decl.tables.set(t[1], file);
    }

    // Funciones — la ÚLTIMA definición gana (el repo canónico).
    for (const fn of extractFunctionBodies(sql)) {
      decl.functions.set(fn.name, { body: fn.body, file });
    }

    // Columnas: ALTER TABLE <t> ... ADD COLUMN [IF NOT EXISTS] <c>
    const alterRe = /ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(?:public\.)?"?(\w+)"?([\s\S]*?);/gi;
    let a: RegExpExecArray | null;
    while ((a = alterRe.exec(sql)) !== null) {
      const table = a[1];
      const addRe = /ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?"?(\w+)"?/gi;
      let c: RegExpExecArray | null;
      while ((c = addRe.exec(a[2])) !== null) {
        const key = `${table}.${c[1]}`;
        if (!decl.columns.has(key)) decl.columns.set(key, file);
      }
    }
  }
  return { decl, files };
}

function norm(s: string): string {
  return s
    .replace(/\r\n/g, '\n')
    .replace(/--[^\n]*/g, '')   // strip line comments
    .replace(/\s+/g, ' ')       // collapse whitespace
    .trim()
    .toLowerCase();
}

async function main() {
  console.log(C.cyan('\n═══ AUDIT: migration drift (control-plane DB vs supabase/migrations) ═══\n'));

  const { decl, files } = collectDeclared();
  console.log(C.dim(`Migraciones en repo: ${files.length}  (${files[0]} … ${files[files.length - 1]})`));
  console.log(C.dim(`Declarado: ${decl.tables.size} tablas · ${decl.functions.size} funciones · ${decl.columns.size} columnas (ADD COLUMN)\n`));

  // ── 0. schema_migrations (runner de supabase, si existe) ──────────────────────
  const { rows: smExists } = await workerDb.query(
    `SELECT 1 FROM information_schema.tables WHERE table_schema='supabase_migrations' AND table_name='schema_migrations' LIMIT 1`,
  );
  if (smExists.length) {
    const { rows: applied } = await workerDb.query<{ version: string }>(
      `SELECT version FROM supabase_migrations.schema_migrations ORDER BY version`,
    );
    const appliedSet = new Set(applied.map((r) => r.version));
    console.log(C.cyan(`0. schema_migrations: ${applied.length} versiones registradas por el runner.`));
    const repoVersions = files.map((f) => f.split('_')[0]);
    const neverRecorded = repoVersions.filter((v) => !appliedSet.has(v));
    if (neverRecorded.length) {
      console.log(C.yellow(`   ${neverRecorded.length} migraciones del repo NO están en schema_migrations:`));
      for (const v of neverRecorded) console.log('     ' + C.yellow(files.find((f) => f.startsWith(v)) ?? v));
    } else {
      console.log(C.green('   Todas las migraciones del repo figuran como aplicadas.'));
    }
  } else {
    console.log(C.dim('0. schema_migrations: no existe (este proyecto no usa el tracker de supabase CLI).'));
  }

  // ── 1. Tablas presentes ───────────────────────────────────────────────────────
  const { rows: liveTables } = await workerDb.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'`,
  );
  const liveTableSet = new Set(liveTables.map((r) => r.table_name));
  const missingTables = [...decl.tables.entries()].filter(([t]) => !liveTableSet.has(t));

  console.log(C.cyan(`\n1. TABLAS — ${liveTableSet.size} vivas · ${missingTables.length} declaradas pero AUSENTES:`));
  if (missingTables.length === 0) console.log(C.green('   ninguna faltante ✓'));
  for (const [t, file] of missingTables.sort((a, b) => a[1].localeCompare(b[1]))) {
    console.log(`   ${C.red('✗')} ${t.padEnd(38)} ${C.dim('← ' + file)}`);
  }

  // ── 2. Funciones presentes + 3. drift de cuerpo ────────────────────────────────
  const { rows: liveFns } = await workerDb.query<{ proname: string; prosrc: string }>(
    `SELECT p.proname, p.prosrc
       FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.prokind='f'`,
  );
  const liveFnBodies = new Map<string, string[]>();
  for (const r of liveFns) {
    const arr = liveFnBodies.get(r.proname) ?? [];
    arr.push(r.prosrc);
    liveFnBodies.set(r.proname, arr);
  }

  const missingFns: Array<[string, string]> = [];
  const staleFns: Array<{ name: string; file: string }> = [];
  for (const [name, { body, file }] of decl.functions) {
    const live = liveFnBodies.get(name);
    if (!live) { missingFns.push([name, file]); continue; }
    const want = norm(body);
    const inSync = live.some((src) => norm(src) === want);
    if (!inSync) staleFns.push({ name, file });
  }

  console.log(C.cyan(`\n2. FUNCIONES — ${liveFnBodies.size} vivas · ${missingFns.length} declaradas pero AUSENTES:`));
  if (missingFns.length === 0) console.log(C.green('   ninguna faltante ✓'));
  for (const [n, file] of missingFns.sort((a, b) => a[1].localeCompare(b[1]))) {
    console.log(`   ${C.red('✗')} ${n.padEnd(38)} ${C.dim('← ' + file)}`);
  }

  console.log(C.cyan(`\n3. FUNCIONES con CUERPO DRIFTADO (vivo ≠ última def del repo) — ${staleFns.length}:`));
  if (staleFns.length === 0) console.log(C.green('   ninguna driftada ✓'));
  for (const { name, file } of staleFns.sort((a, b) => a.file.localeCompare(b.file))) {
    console.log(`   ${C.yellow('~')} ${name.padEnd(38)} ${C.dim('última def en ' + file)}`);
    // Primera divergencia (normalizada) para juzgar si es un revert real o cosmético.
    const want = norm(decl.functions.get(name)!.body);
    const live = (liveFnBodies.get(name) ?? []).map(norm);
    const best = live.reduce((b, s) => {
      let i = 0; while (i < s.length && i < want.length && s[i] === want[i]) i++;
      return i > b.i ? { i, s } : b;
    }, { i: -1, s: live[0] ?? '' });
    const at = best.i;
    console.log(C.dim(`       ↳ diverge en char ${at}/${want.length}(repo) vs ${best.s.length}(vivo)`));
    console.log(C.dim(`         repo: …${want.slice(Math.max(0, at - 20), at + 50)}…`));
    console.log(C.dim(`         vivo: …${best.s.slice(Math.max(0, at - 20), at + 50)}…`));
  }

  // ── 4. Columnas ─────────────────────────────────────────────────────────────
  const { rows: liveCols } = await workerDb.query<{ table_name: string; column_name: string }>(
    `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema='public'`,
  );
  const liveColSet = new Set(liveCols.map((r) => `${r.table_name}.${r.column_name}`));
  const missingCols = [...decl.columns.entries()].filter(
    ([key]) => liveTableSet.has(key.split('.')[0]) && !liveColSet.has(key), // sólo si la tabla existe
  );
  console.log(C.cyan(`\n4. COLUMNAS (ADD COLUMN) ausentes en tablas que SÍ existen — ${missingCols.length}:`));
  if (missingCols.length === 0) console.log(C.green('   ninguna faltante ✓'));
  for (const [key, file] of missingCols.sort((a, b) => a[1].localeCompare(b[1]))) {
    console.log(`   ${C.red('✗')} ${key.padEnd(42)} ${C.dim('← ' + file)}`);
  }

  // ── Resumen ────────────────────────────────────────────────────────────────
  console.log(C.cyan('\n═══ RESUMEN ═══'));
  console.log(`  tablas ausentes:     ${missingTables.length}`);
  console.log(`  funciones ausentes:  ${missingFns.length}`);
  console.log(`  funciones driftadas: ${staleFns.length}`);
  console.log(`  columnas ausentes:   ${missingCols.length}`);
  console.log('');
}

main().then(() => workerDb.shutdown()).then(() => process.exit(0)).catch((e) => {
  console.error('FAILED:', e?.stack ?? e?.message ?? e);
  process.exit(1);
});
