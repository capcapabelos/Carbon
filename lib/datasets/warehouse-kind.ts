// ─────────────────────────────────────────────────────────────────
// lib/datasets/warehouse-kind.ts
// ─────────────────────────────────────────────────────────────────
// Single source of truth for a dataset's WAREHOUSE KIND — the axis the
// Warehouse tree groups by (Table / Volume / Unstructured).
//
// Keyed on the DATA SHAPE (`content_type`), NOT the origin `service`.
// `content_type='file'` marks a non-tabular artifact regardless of who
// produced it — a media set, an unstructured dataset, a notebook upload
// (service='upload'), or an SDK file dataset all share it. `service` is
// kept only as a fallback for legacy rows whose `content_type` is null,
// and to distinguish a media gallery (Volume) from raw files
// (Unstructured), which are otherwise both content_type='file'.
// ─────────────────────────────────────────────────────────────────

export type WarehouseKind = 'table' | 'volume' | 'unstructured' | 'view';

export function warehouseKind(
  d: { service?: string | null; content_type?: string | null; view_definition?: string | null },
): WarehouseKind {
  // A view is a stored SELECT (a `datasets` row with `view_definition`); it
  // outranks every other axis (a view is never a table/volume/unstructured).
  if (d.view_definition != null || d.service === 'view' || d.content_type === 'view') return 'view';
  // A media gallery is a Volume regardless of content_type.
  if (d.service === 'media_set') return 'volume';
  // Any file-shaped dataset (or the explicit raw-dataset service) is unstructured.
  if (d.content_type === 'file' || d.service === 'unstructured_dataset') return 'unstructured';
  return 'table';
}

/** Map a WarehouseKind to the mediaset DataAssetView `kind` discriminator. */
export function warehouseKindToAssetKind(
  k: WarehouseKind,
): 'media_set' | 'unstructured_dataset' | 'dataset' {
  return k === 'volume' ? 'media_set' : k === 'unstructured' ? 'unstructured_dataset' : 'dataset';
}
