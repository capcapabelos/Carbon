// app/(app)/[slug]/catalog/types.ts
// Domain model for the Data Catalog browser — Database → Schema → Table →
// Column. Visual-only for this pass: everything comes from seedData.ts,
// nothing here is fetched, queried, or persisted.

export type GovernanceStatus = 'governed' | 'unclassified' | 'deprecated';
export type TableKind = 'table' | 'view';

export interface CatalogColumn {
  id: string;
  name: string;
  dataType: string;
  nullable: boolean;
  description: string;
  isPrimaryKey?: boolean;
}

export interface CatalogTable {
  id: string;
  name: string;
  kind: TableKind;
  description: string;
  owner: string;
  rowCount: number;
  sizeBytes: number;
  updatedAt: string;
  /** Display-only this pass — no add/remove/edit surface. */
  tags: string[];
  governanceStatus: GovernanceStatus;
  columns: CatalogColumn[];
}

export interface CatalogSchema {
  id: string;
  name: string;
  description: string;
  tables: CatalogTable[];
}

export interface CatalogDatabase {
  id: string;
  name: string;
  description: string;
  schemas: CatalogSchema[];
}

/** A synthetic sample row for the Preview tab — invented per table, not a
 *  query result. Keyed by column name. */
export interface CatalogSampleRow {
  [columnName: string]: string | number | boolean | null;
}

/** Where the gallery/search is currently scoped — drives the tree
 *  selection, the breadcrumb, and which tables the gallery lists. */
export type CatalogScope =
  | { level: 'all' }
  | { level: 'database'; databaseId: string }
  | { level: 'schema'; databaseId: string; schemaId: string };

export interface CatalogFacets {
  kind: TableKind | 'all';
  governanceStatus: GovernanceStatus | 'all';
  tag: string | 'all';
}

/** A table decorated with its ancestry — what the gallery and search
 *  results actually operate on, since a bare CatalogTable doesn't know
 *  its own database/schema. */
export interface ScopedTable {
  table: CatalogTable;
  databaseId: string;
  databaseName: string;
  schemaId: string;
  schemaName: string;
}
