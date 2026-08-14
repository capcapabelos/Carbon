// scripts/check-dataset-rows-seam.ts
//
// Stage 1 · Fase 0 guardrail — the "PG fuera" ratchet.
//
// Enforces the invariant that NO new code may touch the `dataset_rows` Postgres
// table outside the lakehouse seam. A file is allowed to reference dataset_rows
// only if it is EITHER:
//
//   (a) seam-aware — it calls resolveDatasetRowSink (write seam) or
//       resolveDatasetRowSource (read seam), i.e. the access is routed and
//       flippable; OR
//   (b) on the ALLOWLIST below — a known, catalogued remaining bypass that the
//       migration has not reached yet (readers pending wiring, PG-native
//       constructs, or dataset-lifecycle deletes).
//
// Any OTHER file that references dataset_rows fails the check. This is a ratchet:
// the only way to add a dataset_rows access in a new location is to wire it
// through the seam (preferred) or to add it to the allowlist deliberately — which
// shows up in review. As the migration proceeds, entries are REMOVED from the
// allowlist (a wired file becomes seam-aware and drops off automatically; a
// construct/lifecycle file is removed by hand once migrated). A stale allowlist
// entry (listed but no longer touching dataset_rows, or now seam-aware) is
// reported so the list shrinks honestly.
//
// Run: npm run check:dataset-rows-seam  (tsx scripts/check-dataset-rows-seam.ts)

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = process.cwd();
const SCAN_DIRS = ['app', 'lib', 'services'];

// Matches a real dataset_rows access: PostgREST `from('dataset_rows')` or raw SQL
// FROM/INTO/UPDATE dataset_rows. Deliberately NOT matching the string inside a
// comment is impossible with a regex, so the few comment-only mentions in
// allowlisted files are simply tolerated by the allowlist.
const ACCESS_RE = /from\(['"]dataset_rows['"]\)|(?:FROM|INTO|UPDATE)\s+dataset_rows/;
// Global variant for COUNTING accesses (the count ratchet below). Access-level
// hardening: the allowlist/seam-aware exemptions are file-level, so a NEW raw
// dataset_rows access added to an already-exempt file (e.g. a pipeline write file
// that is seam-aware for its OTHER accesses) would slip through unseen — the
// blindspot. We pin each exempt file's access COUNT and fail on any increase.
const ACCESS_RE_G = new RegExp(ACCESS_RE.source, 'g');
const SEAM_RE = /resolveDatasetRowS(?:ink|ource)/;

function countAccesses(src: string): number {
  return (src.match(ACCESS_RE_G) ?? []).length;
}

// The seam itself + its parity tooling legitimately name the table.
const SEAM_INTERNAL = new Set<string>([
  'lib/lakehouse/write-router.ts',
  'lib/lakehouse/read-router.ts',
]);

// ── The ratchet allowlist — known remaining bypasses, by category ──
// REMOVE an entry the moment its file is wired through the seam or migrated.
//
// ⭐ D·5 · ESTÁ VACÍA, y ése es el marcador de la spec: cero bypasses catalogados.
// Empezó con 21. Lo último que se fue (paso 0 de D·5) fue SQL MUERTO: `transformPaths`
// y las tres `dataset-write-strategies` seguían COMPONIENDO sentencias contra el plano
// —`INSERT`/`DELETE` con su `row_index`— que desde D·2 ya nadie podía alcanzar, porque
// el router resuelve `pipeline.output` a Iceberg. Inalcanzable no es inofensivo: es SQL
// en texto, así que el `DROP TABLE` no lo habría roto en compilación, sólo el día que
// algo lo alcanzara. Lo demás cayó antes: el hidratador de kuzu-service (paquete
// externo, se CERRÓ: su salida es consumir la puerta por HTTP), el espejo y el canario
// de paridad (BORRADOS — sin plano PG no hay ni copia ni comparación), y el ciclo de
// vida, que ya no borra filas porque no hay ninguna.
//
// A partir de aquí el trinquete cambia de oficio, igual que le pasó a
// `check:row-index-seam`: ya no vigila una retirada, vigila que el plano NO VUELVA.
const ALLOWLIST = new Set<string>([]);

// ── The count ratchet — access-level hardening over the file-level exemptions ──
// A file exempt from the raw-violation check (allowlisted, seam-internal, or
// seam-aware) can still HIDE a newly-added raw dataset_rows access, because the
// exemption is file-level. EXEMPT_BASELINE pins the CURRENT number of raw accesses
// per exempt file; the check fails if a file's count RISES above its baseline (a
// new bypass slipped in — route it or bump the number deliberately) and warns if
// it falls (tighten — lower the number). An exempt file with raw accesses that is
// NOT baselined also fails (it must be catalogued on purpose). Regenerate the map
// with:  SEAM_BASELINE_REPORT=1 npm run check:dataset-rows-seam
const EXEMPT_BASELINE: Record<string, number> = {
  // Apretado 4→1 (D·1): el camino de referencia y el de agregación leen la fuente
  // HIDRATADA; sólo queda la mención del docblock.
  // Apretado 4→3 (D·2): `ingest.stream` cerrado (410), su INSERT se fue.
  'app/api/datasets/ingest/route.ts': 3,
  'app/api/datasets/parse/route.ts': 1,
  'app/api/datasets/route.ts': 1,
  // Apretado 4→2 (P·2): el lookup previo desapareció; quedan el UPDATE y el DELETE.
  'app/api/datasets/rows/route.ts': 2,
  'app/api/model/objects/route.ts': 1,
  'app/api/notebooks/[id]/datasets/upload/route.ts': 1,
  'app/api/pipelines/[id]/manual-table/route.ts': 2,
  'app/api/projects/media-set/item/route.ts': 1,
  'app/api/sdk/v1/datasets/[nameOrId]/files/route.ts': 1,
  'app/api/sdk/v1/datasets/[nameOrId]/files/upload/route.ts': 5,
  // Apretado 2→1 (2026-07-29): F4a cerró el bypass de lectura del SQL Editor, así
  // que la única mención que queda es el no-op PG del docblock. El propio ratchet
  // lo venía avisando como «stale allowlist entry».
  'lib/lakehouse/read-router.ts': 1,
  'lib/projects/fileBackedDatasetUpload.ts': 6,
  'lib/workers/cdc/sink.ts': 2,
  // NB: dataset-output-materialiser.ts no longer appears here — 2d.3 replaced its
  // target-count probe (count(*) FROM dataset_rows) with the freshness oracle
  // (icebergFreshness), so the iceberg arm no longer touches dataset_rows at all.
  // NB (D·5): las tres `dataset-write-strategies` tampoco — su `apply()` se fue con
  // el plano y lo que queda es cómputo puro, sin mención de la tabla.
  'lib/workers/pipelines/model-node-materialiser.ts': 2,
  // 🪦 dataset-writer.ts ya no aparece: 9 → 0 (2026-08-13). Se retiró el brazo PG
  // entero —`PostgresBackend` (INSERT/UPSERT/COPY) y `writeDatasetRowsPg`, el
  // control-plane que compartía con la puerta—. Era inalcanzable desde que el
  // destino lo decide el `maxMode` del puerto y no un flag, y con él cae también
  // el brazo `postgres` de `lib/compute/junction.ts`, que delegaba aquí.
  // El del sync era el mayor conteo del fichero-a-fichero. Ver
  // docs/architecture/ingesta-como-query-approach.md §T·5.
  'lib/workers/studio/digest-worker.ts': 2,
  'lib/workers/studio/training-pair-worker.ts': 2,
  'lib/workers/table-export/run-export.ts': 1,
};

function walk(dir: string, out: string[]): void {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (name === 'node_modules' || name === '.next' || name === '__tests__') continue;
      walk(full, out);
    } else if (
      name.endsWith('.ts') &&
      !name.endsWith('.test.ts') &&
      !name.endsWith('.d.ts')
    ) {
      out.push(full);
    }
  }
}

function rel(p: string): string {
  return relative(ROOT, p).split(sep).join('/');
}

const files: string[] = [];
for (const d of SCAN_DIRS) walk(join(ROOT, d), files);

const violations: string[] = [];
const baselineViolations: string[] = [];
const staleAllowlist: string[] = [];
const seenAllowlisted = new Set<string>();
const exemptCounts: Record<string, number> = {};
const reportMode = !!process.env.SEAM_BASELINE_REPORT;

function enforceBaseline(r: string, count: number): void {
  const baseline = EXEMPT_BASELINE[r];
  if (baseline === undefined) {
    baselineViolations.push(
      `${r} — ${count} raw dataset_rows access(es) in an exempt file, not in EXEMPT_BASELINE. ` +
        `Catalogue it deliberately:  '${r}': ${count},`,
    );
  } else if (count > baseline) {
    baselineViolations.push(
      `${r} — ${count} raw dataset_rows accesses > baseline ${baseline}: a NEW bypass slipped into an ` +
        `exempt (allowlisted/seam-aware) file. Route it through the seam, or bump the baseline on purpose.`,
    );
  } else if (count < baseline) {
    staleAllowlist.push(`${r} — ${count} raw accesses < baseline ${baseline} (tighten: set EXEMPT_BASELINE to ${count})`);
  }
}

for (const file of files) {
  const r = rel(file);
  const src = readFileSync(file, 'utf8');
  const count = countAccesses(src);
  const touches = count > 0;

  const isAllowlisted = ALLOWLIST.has(r);
  // "Exempt" = the file-level heuristics that skip the raw-violation check. These
  // are exactly the files that can hide a newly-added raw access → count-ratcheted.
  const isExempt = isAllowlisted || SEAM_INTERNAL.has(r) || SEAM_RE.test(src);

  if (isAllowlisted) {
    seenAllowlisted.add(r);
    // A file that no longer touches the table should be removed from the
    // allowlist — flag it so the ratchet keeps shrinking. (A file can be BOTH
    // allowlisted AND seam-aware — a "partial", e.g. dashboards.aggregate where
    // one read is wired and a multi-dataset construct read is not — so being
    // seam-aware alone is NOT grounds to drop it.)
    if (!touches) staleAllowlist.push(`${r} — no longer references dataset_rows`);
  }

  if (isExempt) {
    if (touches) {
      exemptCounts[r] = count;
      if (!reportMode) enforceBaseline(r, count);
    }
    continue;
  }

  // Not exempt: any raw dataset_rows access is a violation.
  if (touches) violations.push(r);
}

// Regenerate the EXEMPT_BASELINE map (SEAM_BASELINE_REPORT=1) — paste above.
if (reportMode) {
  const sorted = Object.keys(exemptCounts).sort();
  console.log('const EXEMPT_BASELINE: Record<string, number> = {');
  for (const k of sorted) console.log(`  '${k}': ${exemptCounts[k]},`);
  console.log('};');
  process.exit(0);
}

// Allowlist entries that no longer exist on disk (file moved/deleted).
for (const entry of ALLOWLIST) {
  if (!seenAllowlisted.has(entry)) {
    staleAllowlist.push(`${entry} — listed but not found on disk`);
  }
}

let failed = false;

if (violations.length) {
  failed = true;
  console.error('\n✗ dataset_rows seam violation — these files touch dataset_rows but are neither');
  console.error('  seam-aware (no resolveDatasetRowSink/Source call) nor on the allowlist:\n');
  for (const v of violations.sort()) console.error(`    ${v}`);
  console.error('\n  Fix: route the access through the lakehouse seam (write-router / read-router),');
  console.error('  or, if it is a catalogued construct/lifecycle case, add it to ALLOWLIST in');
  console.error('  scripts/check-dataset-rows-seam.ts with a category comment.\n');
}

if (baselineViolations.length) {
  failed = true;
  console.error('\n✗ count-ratchet — raw dataset_rows accesses changed in EXEMPT files:\n');
  for (const b of baselineViolations.sort()) console.error(`    ${b}`);
  console.error('\n  The allowlist/seam-aware exemption is file-level; this ratchet pins each exempt');
  console.error("  file's raw-access COUNT so a new bypass can't hide behind it. Regenerate the map");
  console.error('  with:  SEAM_BASELINE_REPORT=1 npm run check:dataset-rows-seam\n');
}

if (staleAllowlist.length) {
  // Stale entries are a warning, not a hard failure — they don't break the build,
  // they just nudge the ratchet to tighten. Flip to failure once the list is clean.
  console.warn('\n⚠ stale allowlist entries (the ratchet can tighten — remove these):\n');
  for (const s of staleAllowlist.sort()) console.warn(`    ${s}`);
  console.warn('');
}

if (failed) {
  process.exit(1);
}

console.log(
  `✓ dataset_rows seam check passed — ${files.length} files scanned, ` +
    `${ALLOWLIST.size} catalogued bypasses + ${Object.keys(EXEMPT_BASELINE).length} count-pinned exempt files.`,
);
