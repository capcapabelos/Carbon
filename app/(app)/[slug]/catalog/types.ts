// app/(app)/[slug]/catalog/types.ts
// Domain model for the Data Catalog browser — Database → Schema → Table →
// Column. Visual-only for this pass: everything comes from seedData.ts,
// nothing here is fetched, queried, or persisted.

export type GovernanceStatus = 'governed' | 'unclassified' | 'deprecated';
export type TableKind = 'table' | 'view';

/** Carbon's `Tag`/`Tag`-adjacent color palette actually in use across this
 *  feature (see components/tagTypes.ts) — colocated here, not there, so
 *  domain types (this file) stay the single dependency-free base that
 *  everything else (tagTypes.ts, seedData.ts, the governance pages) can
 *  import from without a cycle. */
export type CarbonTagType = 'green' | 'red' | 'cool-gray' | 'blue' | 'cyan' | 'purple' | 'teal' | 'gray';

/** A role or group allowed to apply this tag — picked from the same
 *  workspace roles used elsewhere (see lib/hooks/useWorkspaceRole.ts) plus
 *  the workspace's named groups (see GroupsSection.tsx). Visual-only here:
 *  no enforcement, just what the tag's own "who can use this" list shows. */
export interface TagAssignee {
  id: string;
  label: string;
  kind: 'role' | 'group';
}

/** A tag *definition* — the governed registry entry (id, name, color,
 *  description, who can apply it) an asset's `tags: string[]` entries
 *  resolve against. Visual-only for this pass, same as the rest of this
 *  feature: seeded in seedData.ts, edited only in local state by the
 *  Governance › Tags page.
 *
 *  `id` is the stable identifier an asset's `tags: string[]` actually
 *  references; `name` is only the display label — they start in sync
 *  (auto-slugged) but can diverge once someone edits the id by hand. */
export interface CatalogTagDef {
  id: string;
  name: string;
  color: CarbonTagType;
  description: string;
  assignees: TagAssignee[];
}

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
