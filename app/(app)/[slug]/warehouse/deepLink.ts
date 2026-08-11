// app/(app)/[slug]/warehouse/deepLink.ts
// The 3 legacy `deepState` shapes, now as query params — parsed once on
// mount by WarehouseClient.tsx (see its header comment) and resolved
// against the loaded tree. `openCatalog`/`openSchema` resolve by NAME
// (matches legacy exactly); `selectedItemId` resolves by id, but — unlike
// legacy, which only searched datasets/volumes/unstructuredDatasets —
// this also searches views, closing what looks like an oversight rather
// than a deliberate omission.
import type { CatalogNode, WarehouseItemKind, WarehouseSelection } from './types';

export type WarehouseDeepLink =
  | { kind: 'selectedItemId'; datasetId: string }
  | { kind: 'openCatalog'; catalogName: string }
  | { kind: 'openSchema'; catalogName: string; schemaName: string };

export function parseWarehouseDeepLink(searchParams: URLSearchParams): WarehouseDeepLink | null {
  const selectedItemId = searchParams.get('selectedItemId');
  if (selectedItemId) return { kind: 'selectedItemId', datasetId: selectedItemId };

  const openSchemaCatalog = searchParams.get('openSchemaCatalog');
  const openSchemaSchema = searchParams.get('openSchemaSchema');
  if (openSchemaCatalog && openSchemaSchema) {
    return { kind: 'openSchema', catalogName: openSchemaCatalog, schemaName: openSchemaSchema };
  }

  const openCatalog = searchParams.get('openCatalog');
  if (openCatalog) return { kind: 'openCatalog', catalogName: openCatalog };

  return null;
}

export function resolveWarehouseDeepLink(link: WarehouseDeepLink, catalogs: CatalogNode[]): WarehouseSelection | null {
  if (link.kind === 'openCatalog') {
    const catalog = catalogs.find((c) => c.name === link.catalogName);
    return catalog ? { kind: 'catalog', catalogId: catalog.id } : null;
  }

  if (link.kind === 'openSchema') {
    const catalog = catalogs.find((c) => c.name === link.catalogName);
    const schema = catalog?.schemas.find((s) => s.name === link.schemaName);
    return catalog && schema ? { kind: 'schema', catalogId: catalog.id, schemaId: schema.id } : null;
  }

  // selectedItemId — scan every bucket, including views.
  for (const catalog of catalogs) {
    for (const schema of catalog.schemas) {
      const buckets: Array<{ items: typeof schema.datasets; itemKind: WarehouseItemKind }> = [
        { items: schema.datasets, itemKind: 'table' },
        { items: schema.volumes, itemKind: 'volume' },
        { items: schema.unstructuredDatasets, itemKind: 'unstructured' },
        { items: schema.views, itemKind: 'view' },
      ];
      for (const { items, itemKind } of buckets) {
        const hit = items.find((item) => item.id === link.datasetId);
        if (hit) {
          return { kind: 'item', catalogId: catalog.id, schemaId: schema.id, itemId: hit.id, itemKind };
        }
      }
    }
  }
  return null;
}
