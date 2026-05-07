// scripts/canonicalize-dataset-schemas.ts
// ═══════════════════════════════════════════════════════════════════
// One-shot backfill: rewrites every `datasets.schema` jsonb so the
// `type` field on each column is one of the 27 canonical names from
// lib/types/base-types.ts (the BASE_TYPES vocabulary). Idempotent.
//
// WHY:
//   Phase 1 of the schema-enforcement paradigm asserts the invariant
//   "every persisted column type is canonical". The 3 writers (polling
//   worker, CSV/Excel parse, manual ingest) now emit canonical types
//   on new writes (this commit). This script aligns historical rows
//   that were written under the old heterogeneous vocabularies:
//
//     · Polling worker (pre-Phase-1): adapter-namespaced strings
//       like 'postgres:varchar', 'mysql:int4', 'oracle:NUMBER'.
//     · Parse route (pre-Phase-1):    lowercase 5-vocab — 'integer',
//       'decimal', 'boolean', 'datetime', 'string'.
//     · Ingest route (pre-Phase-1):   lowercase 6-vocab — 'string',
//       'integer', 'number', 'boolean', 'datetime', 'json'.
//
//   After this runs, all three converge to canonical case-correct
//   names ('Integer', 'Decimal', 'Boolean', 'Timestamp', 'String',
//   'Double', 'Object', etc.).
//
// IDEMPOTENT: canonical types map to themselves under normalizeDbType
//             (e.g. 'String' → 'String'). Re-running is a no-op.
//
// LOSSLESS: relies on lib/types/base-types.ts — same logic the JIT
//           consumers (graphs, dashboards, model schema) use today.
//           If a type was visible in the UI before this script, it
//           remains visible after.
//
// FALLBACKS: types not in ALIAS_TO_CANONICAL fall through pattern
//            matching, then to 'String' as last resort. The script
//            logs every fallback so we can extend ALIAS_TO_CANONICAL
//            with the missing types and re-run (still idempotent).
//
// USAGE:
//   Needs SUPABASE_SERVICE_ROLE_KEY in env.
//
//   Dry-run (count what would change, write nothing):
//     dotenv -e .env.local -- tsx scripts/canonicalize-dataset-schemas.ts --dry-run
//
//   Apply:
//     dotenv -e .env.local -- tsx scripts/canonicalize-dataset-schemas.ts
//
//   Limit to N datasets (for staged rollouts):
//     dotenv -e .env.local -- tsx scripts/canonicalize-dataset-schemas.ts --limit 100
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import { BASE_TYPES, normalizeDbType } from '@/lib/types/base-types';

interface SchemaColumn {
  name?: string;
  type?: string;
  nullable?: boolean;
  isPrimaryKey?: boolean;
  [k: string]: unknown;
}

interface DatasetRow {
  id: string;
  name: string | null;
  schema: SchemaColumn[] | null;
}

const CANONICAL = new Set<string>(BASE_TYPES.map((b) => b.value));

interface Stats {
  totalDatasets: number;
  unchangedDatasets: number;
  updatedDatasets: number;
  skippedNoSchema: number;
  fallbackHits: Map<string, number>; // raw type → occurrence count
  errors: number;
}

function canonicalizeColumns(
  cols: SchemaColumn[],
  fallbacks: Map<string, number>,
): { next: SchemaColumn[]; changed: boolean } {
  let changed = false;
  const next = cols.map((c) => {
    const before = typeof c.type === 'string' ? c.type : '';
    const after = before ? normalizeDbType(before) : 'String';
    if (after !== before) changed = true;

    // Track types where the normalization could not match a known
    // alias and dropped to the 'String' fallback. These are the ones
    // worth adding to ALIAS_TO_CANONICAL so the next pass classifies
    // them properly.
    if (
      after === 'String' &&
      before &&
      !CANONICAL.has(before) &&
      !looksLikeStringy(before)
    ) {
      fallbacks.set(before, (fallbacks.get(before) ?? 0) + 1);
    }

    return { ...c, type: after };
  });
  return { next, changed };
}

// Heuristic: don't flag types that LEGITIMATELY map to 'String' (like
// 'varchar', 'text', 'citext') as suspicious fallbacks. Anything else
// that ended up as 'String' deserves attention.
function looksLikeStringy(raw: string): boolean {
  const t = raw.toLowerCase().replace(/^[a-z]+:/, '');
  return (
    t.includes('char') ||
    t.includes('text') ||
    t === 'string' ||
    t === 'name' ||
    t === 'citext'
  );
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');
  const limitArgIdx = process.argv.indexOf('--limit');
  const limit =
    limitArgIdx > -1 && process.argv[limitArgIdx + 1]
      ? Math.max(1, parseInt(process.argv[limitArgIdx + 1], 10) || 0)
      : null;

  console.log('[canonicalize-schemas]', dryRun ? 'DRY RUN' : 'APPLY MODE');
  if (limit) console.log(`[canonicalize-schemas] limit=${limit}`);

  const stats: Stats = {
    totalDatasets: 0,
    unchangedDatasets: 0,
    updatedDatasets: 0,
    skippedNoSchema: 0,
    fallbackHits: new Map(),
    errors: 0,
  };

  // Page through datasets to keep the in-memory footprint bounded
  // even on large workspaces. PageSize is conservative; the script
  // is bound by row updates, not by scan throughput.
  const PAGE_SIZE = 200;
  let from = 0;

  while (true) {
    if (limit && stats.totalDatasets >= limit) break;

    const requested = limit
      ? Math.min(PAGE_SIZE, limit - stats.totalDatasets)
      : PAGE_SIZE;

    const { data, error } = await supabaseAdmin
      .from('datasets')
      .select('id, name, schema')
      .order('id', { ascending: true })
      .range(from, from + requested - 1);

    if (error) {
      console.error('[canonicalize-schemas] page fetch failed:', error.message);
      stats.errors++;
      break;
    }
    if (!data || data.length === 0) break;

    for (const ds of data as DatasetRow[]) {
      stats.totalDatasets++;

      if (!Array.isArray(ds.schema) || ds.schema.length === 0) {
        stats.skippedNoSchema++;
        continue;
      }

      const { next, changed } = canonicalizeColumns(
        ds.schema,
        stats.fallbackHits,
      );

      if (!changed) {
        stats.unchangedDatasets++;
        continue;
      }

      if (dryRun) {
        stats.updatedDatasets++;
        continue;
      }

      const { error: updErr } = await supabaseAdmin
        .from('datasets')
        .update({ schema: next })
        .eq('id', ds.id);

      if (updErr) {
        console.error(
          `[canonicalize-schemas] update failed for ${ds.id} (${ds.name}):`,
          updErr.message,
        );
        stats.errors++;
        continue;
      }
      stats.updatedDatasets++;
    }

    if (data.length < requested) break;
    from += data.length;
  }

  console.log('');
  console.log('[canonicalize-schemas] ─────────── REPORT ───────────');
  console.log(`  total scanned:       ${stats.totalDatasets}`);
  console.log(`  ${dryRun ? 'would update' : 'updated     '}:        ${stats.updatedDatasets}`);
  console.log(`  unchanged:           ${stats.unchangedDatasets}`);
  console.log(`  skipped (no schema): ${stats.skippedNoSchema}`);
  console.log(`  errors:              ${stats.errors}`);

  if (stats.fallbackHits.size > 0) {
    console.log('');
    console.log('  Types that fell back to "String" (consider extending');
    console.log('  ALIAS_TO_CANONICAL in lib/types/base-types.ts):');
    const sorted = Array.from(stats.fallbackHits.entries()).sort(
      (a, b) => b[1] - a[1],
    );
    for (const [type, count] of sorted) {
      console.log(`    ${type.padEnd(40)} ${count}`);
    }
  } else {
    console.log('');
    console.log('  No suspicious fallbacks. Vocabulary covers all observed types.');
  }

  console.log('[canonicalize-schemas] ────────────────────────────────');

  if (stats.errors > 0) process.exit(1);
}

main().catch((err) => {
  console.error('[canonicalize-schemas] fatal:', err);
  process.exit(1);
});
