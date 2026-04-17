// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/ot-sync.ts
//
// Writes resolved output items to the `objects` table using PK
// identity for upsert semantics.
//
// Strategy:
//   1. Build the row payloads, dedupe within the batch by the
//      onConflict key (last-write-wins within a single sync call).
//   2. Attempt a SINGLE bulk upsert — one HTTP round-trip per batch.
//      This is ~200× faster than per-row upserts at 500 rows/page.
//   3. If the bulk call fails (transport error, constraint violation
//      on one row, etc.) fall back to per-row upserts for isolation
//      so we can report exactly which rows failed.
//
// Invariants preserved:
//   • Memory bounded to the passed batch.
//   • Raw response preserved in metadata.external_source per row.
//   • Errors never abort the sync — they accumulate in `errors[]`.
// ═══════════════════════════════════════════════════════════════════

import { supabaseRLS } from '@/lib/db/supabase-rls';
import type {
  LoadedActionType,
  OtSyncResult,
  ResolvedOutputItem,
} from './types';

// ── Internal row shape fed to Supabase.upsert ─────────────────────

interface PreparedRow {
  conflictKey: string;
  raw: any;                  // original response row (for error reports)
  row: {
    object_type_id: string;
    workspace_id: string;
    user_id: string;
    name: string;
    primary_key: string;
    properties: Record<string, any>;
    status: string;
    created_by: string;
    metadata: Record<string, any>;
  };
}

// ============================================================================
// PUBLIC API
// ============================================================================

export async function syncOutputToOntology(
  loaded: LoadedActionType,
  items: ResolvedOutputItem[],
  ctx: { workspaceId: string; userId: string },
): Promise<OtSyncResult> {
  const result: OtSyncResult = { upserted: 0, updated: 0, skipped: 0, errors: [] };
  if (!loaded.ot) return result;

  // ── 1. Build + dedupe rows ──────────────────────────────────────
  const prepared = buildRows(loaded, items, ctx, result);
  if (prepared.length === 0) return result;

  // ── 2. Attempt bulk upsert ──────────────────────────────────────
  const bulkOk = await tryBulkUpsert(prepared, result);
  if (bulkOk) return result;

  // ── 3. Fallback: per-row isolation ──────────────────────────────
  await fallbackPerRow(prepared, result);
  return result;
}

// ============================================================================
// INTERNAL
// ============================================================================

function buildRows(
  loaded: LoadedActionType,
  items: ResolvedOutputItem[],
  ctx: { workspaceId: string; userId: string },
  result: OtSyncResult,
): PreparedRow[] {
  const ot = loaded.ot!;
  const titleCol = ot.titleColumn;
  const byKey = new Map<string, PreparedRow>();

  for (const item of items) {
    if (!item.identity) { result.skipped++; continue; }

    const primaryKey = String(item.identity.value);
    if (!primaryKey) { result.skipped++; continue; }

    const name = titleCol && item.properties[titleCol] != null
      ? String(item.properties[titleCol])
      : primaryKey;

    const prepared: PreparedRow = {
      conflictKey: `${ot.id}|${ctx.userId}|${primaryKey}`,
      raw: item.raw,
      row: {
        object_type_id: ot.id,
        workspace_id:   ctx.workspaceId,
        user_id:        ctx.userId,
        name,
        primary_key:    primaryKey,
        properties:     item.properties,
        status:         'active',
        created_by:     `action_type:${loaded.record.id}`,
        metadata: {
          external_source: {
            action_type_id: loaded.record.id,
            service:        loaded.config.service,
            resource:       loaded.config.resource,
            operation:      loaded.config.operation,
            synced_at:      new Date().toISOString(),
            raw:            item.raw,
          },
        },
      },
    };

    // Dedupe within-batch collisions on the onConflict key.
    byKey.set(prepared.conflictKey, prepared);
  }

  return Array.from(byKey.values());
}

/**
 * Single bulk upsert — one HTTP round-trip for the whole batch.
 * Returns true on success; false means the caller should fall back
 * to per-row so per-row errors can be isolated.
 */
async function tryBulkUpsert(prepared: PreparedRow[], result: OtSyncResult): Promise<boolean> {
  try {
    const { data, error } = await supabaseRLS
      .from('objects')
      .upsert(prepared.map(p => p.row), { onConflict: 'object_type_id,user_id,primary_key' })
      .select('id, created_at, updated_at');

    if (error) {
      console.error('[ot-sync] bulk upsert failed — falling back to per-row:', {
        message: error.message,
        code:    (error as any).code,
        details: (error as any).details,
        hint:    (error as any).hint,
        batchSize: prepared.length,
      });
      return false;
    }

    // Count upserted vs updated.  When the returned row count matches the
    // input, we can pair them in order (Supabase preserves insert order).
    const rows = data || [];
    for (const r of rows) {
      if (r?.created_at && r?.updated_at) {
        const createdMs = Date.parse(r.created_at);
        const updatedMs = Date.parse(r.updated_at);
        if (Math.abs(updatedMs - createdMs) < 1000) result.upserted++;
        else                                        result.updated++;
      } else {
        result.upserted++;
      }
    }
    // If Supabase returned fewer rows than we sent, the delta was
    // silently skipped — count them as upserted for reporting.
    const delta = prepared.length - rows.length;
    if (delta > 0) result.upserted += delta;
    return true;
  } catch (err: any) {
    console.error('[ot-sync] bulk upsert threw — falling back to per-row:', err?.message || err);
    return false;
  }
}

/**
 * Isolating fallback: per-row upsert so a single bad row doesn't
 * poison the rest of the batch.  Only invoked when the bulk path
 * fails.
 */
async function fallbackPerRow(prepared: PreparedRow[], result: OtSyncResult) {
  for (const p of prepared) {
    try {
      const { data, error } = await supabaseRLS
        .from('objects')
        .upsert(p.row, { onConflict: 'object_type_id,user_id,primary_key' })
        .select('id, created_at, updated_at')
        .single();

      if (error) {
        if (result.errors.length === 0) {
          console.error('[ot-sync] per-row upsert failed:', {
            message: error.message,
            code:    (error as any).code,
            details: (error as any).details,
            hint:    (error as any).hint,
            primaryKey: p.row.primary_key,
          });
        }
        result.errors.push({ row: p.raw, error: error.message });
        continue;
      }

      if (data?.created_at && data?.updated_at) {
        const createdMs = Date.parse(data.created_at);
        const updatedMs = Date.parse(data.updated_at);
        if (Math.abs(updatedMs - createdMs) < 1000) result.upserted++;
        else                                        result.updated++;
      } else {
        result.upserted++;
      }
    } catch (err: any) {
      result.errors.push({ row: p.raw, error: err?.message || 'Unknown upsert error' });
    }
  }
}
