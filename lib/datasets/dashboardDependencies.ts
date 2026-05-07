// lib/datasets/dashboardDependencies.ts
//
// Phase 3b — dashboard widgets are stored as elements of a dashboard
// `project_files.metadata.widgets[]` jsonb array. Each widget has its
// own `id` and references a single `datasetId` plus a small set of
// `field*` columns (fieldX/fieldY/fieldColor/fieldSize/fieldLat/
// fieldLng + per-type column lists like `columns[]` for tables).
//
// Strategy: on every dashboard save, treat the metadata.widgets[]
// array as the authoritative state and sync schema_dependencies to
// match. Old widget rows that no longer appear in metadata are
// dropped; current widgets are upserted with their column refs.
//
// Why a dedicated helper: the diff-against-current logic (find old
// deps for THIS dashboard via metadata.dashboard_id, compute set
// difference vs current widgets) is too much to inline in the
// projects route handler.

import supabaseAdmin from '@/lib/db/client';
import {
  registerSchemaDependency,
  unregisterSchemaDependency,
} from './schemaDependencies';

// Best-effort enumeration of widget keys that hold a single column
// name. We don't bind to specific widget types — if a future widget
// adds a new field, we just need to enumerate it here. `columns` is
// the array form (table widgets) handled separately.
const WIDGET_FIELD_KEYS = [
  'fieldX',
  'fieldY',
  'fieldColor',
  'fieldSize',
  'fieldLat',
  'fieldLng',
  'fieldGroupBy',
] as const;

interface WidgetShape {
  id?: unknown;
  datasetId?: unknown;
  type?: unknown;
  columns?: unknown;
  [k: string]: unknown;
}

function collectWidgetColumnRefs(widget: WidgetShape): string[] {
  const refs = new Set<string>();
  for (const key of WIDGET_FIELD_KEYS) {
    const v = widget[key];
    if (typeof v === 'string' && v.length > 0) refs.add(v);
  }
  if (Array.isArray(widget.columns)) {
    for (const c of widget.columns) {
      if (typeof c === 'string' && c.length > 0) refs.add(c);
      else if (
        c &&
        typeof c === 'object' &&
        typeof (c as { name?: unknown }).name === 'string'
      ) {
        refs.add(String((c as { name: string }).name));
      }
    }
  }
  return Array.from(refs);
}

/**
 * Sync schema_dependencies to match the current widgets array of a
 * dashboard. Idempotent — safe to call on every save, even when
 * nothing changed (the RPC short-circuits no-op upserts).
 */
export async function syncDashboardSchemaDependencies(
  dashboardFileId: string,
  workspaceId: string,
  widgets: unknown,
): Promise<void> {
  const arr = Array.isArray(widgets) ? (widgets as WidgetShape[]) : [];
  const valid = arr.filter(
    (w): w is WidgetShape & { id: string; datasetId: string } =>
      !!w &&
      typeof w === 'object' &&
      typeof w.id === 'string' &&
      w.id.length > 0 &&
      typeof w.datasetId === 'string' &&
      w.datasetId.length > 0,
  );
  const currentIds = new Set(valid.map((w) => w.id));

  // 1. Drop deps whose consumer_id is no longer in the metadata.
  //    We scope the search by the dashboard_id stored in
  //    schema_dependencies.metadata to avoid touching deps owned by
  //    other dashboards (a workspace can have many).
  const { data: existing } = await supabaseAdmin
    .from('schema_dependencies')
    .select('consumer_id')
    .eq('consumer_kind', 'dashboard_widget')
    .eq('workspace_id', workspaceId)
    .filter('metadata->>dashboard_id', 'eq', dashboardFileId);

  for (const row of (existing ?? []) as Array<{ consumer_id: string }>) {
    if (!currentIds.has(row.consumer_id)) {
      await unregisterSchemaDependency('dashboard_widget', row.consumer_id);
    }
  }

  // 2. Upsert deps for every current widget.
  await Promise.all(
    valid.map((w) => {
      const refs = collectWidgetColumnRefs(w);
      if (refs.length === 0) {
        // Nothing to bind — drop any prior dep. Lets a "blanked"
        // widget (user cleared its fields) clean itself.
        return unregisterSchemaDependency('dashboard_widget', w.id);
      }
      return registerSchemaDependency({
        workspaceId,
        consumerKind: 'dashboard_widget',
        consumerId: w.id,
        datasetId: w.datasetId,
        columnRefs: refs,
        followMode: 'auto_compatible',
        metadata: {
          dashboard_id: dashboardFileId,
          widget_type: typeof w.type === 'string' ? w.type : null,
        },
      });
    }),
  );
}

/**
 * Drop every dashboard_widget dependency owned by a dashboard. Used
 * when the dashboard itself is permanently deleted.
 */
export async function dropDashboardSchemaDependencies(
  dashboardFileId: string,
  workspaceId: string,
): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from('schema_dependencies')
    .select('consumer_id')
    .eq('consumer_kind', 'dashboard_widget')
    .eq('workspace_id', workspaceId)
    .filter('metadata->>dashboard_id', 'eq', dashboardFileId);

  if (error) {
    console.error(
      '[dashboardDependencies] enumerate before drop failed:',
      error.message,
    );
    return;
  }
  for (const row of (data ?? []) as Array<{ consumer_id: string }>) {
    await unregisterSchemaDependency('dashboard_widget', row.consumer_id);
  }
}
