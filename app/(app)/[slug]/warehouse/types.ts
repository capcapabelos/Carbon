// app/(app)/[slug]/warehouse/types.ts
// Real data contract for the Warehouse Explorer — GET /api/dataspace/catalog,
// /item, /item/sample, /favorites. Tree-shape types (CatalogNode/SchemaNode/
// WarehouseItemRow/Share) are authored fresh here since the routes return
// them untyped today. Item-facade types are re-exported, not redefined —
// lib/compute/contract.ts is the single source of truth for those.

// `import type` (not a bare re-export) so these names are also usable as
// local bindings below (ItemResponse/SampleResponse), not just forwarded.
import type {
  DatasetDescriptor,
  ItemSchemaColumn,
  FreshnessVerdict,
  GovernanceBlock,
  ProvenanceBlock,
  Substrate,
  Freshness,
  DatasetTier,
} from '@/lib/compute/contract';

export type {
  DatasetDescriptor,
  ItemSchemaColumn,
  FreshnessVerdict,
  GovernanceBlock,
  ProvenanceBlock,
  Substrate,
  Freshness,
  DatasetTier,
};

/** Raw row from `datasets`, exactly as GET /api/dataspace/catalog returns
 *  it — snake_case, not renamed. Distinct from (and less rich than)
 *  DatasetDescriptor, which only the /item facade returns. */
export interface WarehouseItemRow {
  id: string;
  name: string;
  display_name: string | null;
  service: string | null;
  content_type: string | null;
  status: string | null;
  tier: 'bronze' | 'silver' | 'gold' | null;
  row_count: number | null;
  column_count: number | null;
  size_bytes: number | null;
  schema_id: string;
  file_id: string | null;
  view_definition: string | null;
  updated_at: string | null;
  created_at: string | null;
  created_by: string | null;
  description: string | null;
}

export interface SchemaNode {
  id: string;
  name: string;
  comment: string | null;
  created_at: string | null;
  owner: string | null;
  datasets: WarehouseItemRow[];
  volumes: WarehouseItemRow[];
  unstructuredDatasets: WarehouseItemRow[];
  views: WarehouseItemRow[];
}

export interface CatalogNode {
  id: string;
  name: string;
  comment: string | null;
  created_at: string | null;
  owner: string | null;
  schemas: SchemaNode[];
}

/** Inbound EDC data share (`dataspace_transfers`, direction='in'). */
export interface Share {
  id: string;
  counterparty: string;
  asset_id: string;
  state: string;
  target_dataset_id: string | null;
  created_at: string;
}

export interface CatalogTreeResponse {
  workspaceId: string;
  catalogs: CatalogNode[];
  shares: Share[];
}

export interface DatasetTransaction {
  id: string;
  type: string;
  status: string;
  row_count: number | null;
  size_bytes: number | null;
  created_at: string;
  committed_at: string | null;
  metadata: unknown;
}

export interface ItemResponse {
  descriptor: DatasetDescriptor;
  history: DatasetTransaction[];
}

export interface SampleResponse {
  rows: Record<string, unknown>[];
  nextOffset: number | null;
  source: Substrate;
  schema: ItemSchemaColumn[];
}

export interface FavoriteRow {
  id: string;
  resource_type: 'catalog' | 'schema' | 'dataset';
  resource_id: string;
  created_at: string;
}

/** The four kinds an item in the tree can be — computed server-side by
 *  warehouseKind() and already split into the response's four arrays. */
export type WarehouseItemKind = 'table' | 'volume' | 'unstructured' | 'view';

/**
 * Where the explorer is currently looking — one discriminated union
 * instead of WarehouseTab.tsx's three separate nullable fields
 * (selectedSchema/selectedCatalog/selected), so no inconsistent
 * combination can exist.
 */
export type WarehouseSelection =
  | { kind: 'home' }
  | { kind: 'catalog'; catalogId: string }
  | { kind: 'schema'; catalogId: string; schemaId: string }
  | {
      kind: 'item';
      catalogId: string;
      schemaId: string;
      itemId: string;
      itemKind: WarehouseItemKind;
    }
  | { kind: 'connection'; connectionId: string };

/**
 * The right-click / hover-preview target in the tree — mirrors legacy
 * WarehouseTab.tsx's `CtxTarget`. Carries the full node (not just ids) so
 * the context menu and hover preview don't need to re-look-up anything.
 */
export type TreeTarget =
  | { kind: 'catalog'; catalog: CatalogNode }
  | { kind: 'schema'; catalog: CatalogNode; schema: SchemaNode }
  | { kind: 'item'; catalog: CatalogNode; schema: SchemaNode; item: WarehouseItemRow; itemKind: WarehouseItemKind };

export function treeTargetResource(target: TreeTarget): { type: 'catalog' | 'schema' | 'dataset'; id: string } {
  if (target.kind === 'catalog') return { type: 'catalog', id: target.catalog.id };
  if (target.kind === 'schema') return { type: 'schema', id: target.schema.id };
  return { type: 'dataset', id: target.item.id };
}

export function treeTargetPath(target: TreeTarget): string {
  if (target.kind === 'catalog') return target.catalog.name;
  if (target.kind === 'schema') return `${target.catalog.name}.${target.schema.name}`;
  return `${target.catalog.name}.${target.schema.name}.${target.item.name}`;
}
