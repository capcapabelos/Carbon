// app/(app)/[slug]/catalog/catalogOps.ts
// Pure helpers over the static catalog — no React, so scoping/filtering/
// aggregation stay easy to reason about in isolation (same spirit as
// notebooks/treeOps.ts).

import type { CatalogDatabase, CatalogFacets, CatalogScope, ScopedTable } from './types';

/** Every table across every database, decorated with its ancestry. */
export function flattenScopedTables(databases: CatalogDatabase[]): ScopedTable[] {
  const out: ScopedTable[] = [];
  for (const database of databases) {
    for (const schema of database.schemas) {
      for (const table of schema.tables) {
        out.push({ table, databaseId: database.id, databaseName: database.name, schemaId: schema.id, schemaName: schema.name });
      }
    }
  }
  return out;
}

/** Narrows a flat table list down to what `scope` currently shows. */
export function tablesInScope(all: ScopedTable[], scope: CatalogScope): ScopedTable[] {
  if (scope.level === 'all') return all;
  if (scope.level === 'database') return all.filter((t) => t.databaseId === scope.databaseId);
  return all.filter((t) => t.databaseId === scope.databaseId && t.schemaId === scope.schemaId);
}

/** Case-insensitive substring match across name/description/owner/tags,
 *  plus the three facet filters — all client-side, no backend. */
export function filterScopedTables(tables: ScopedTable[], query: string, facets: CatalogFacets): ScopedTable[] {
  const q = query.trim().toLowerCase();
  return tables.filter(({ table }) => {
    if (facets.kind !== 'all' && table.kind !== facets.kind) return false;
    if (facets.governanceStatus !== 'all' && table.governanceStatus !== facets.governanceStatus) return false;
    if (facets.tag !== 'all' && !table.tags.includes(facets.tag)) return false;
    if (!q) return true;
    return (
      table.name.toLowerCase().includes(q) ||
      table.description.toLowerCase().includes(q) ||
      table.owner.toLowerCase().includes(q) ||
      table.tags.some((tag) => tag.toLowerCase().includes(q))
    );
  });
}

/** Union of tags present in a set of tables, alphabetical. */
export function collectTags(tables: ScopedTable[]): string[] {
  const set = new Set<string>();
  for (const { table } of tables) for (const tag of table.tags) set.add(tag);
  return Array.from(set).sort();
}

/** How many tables carry each tag name — the "Used by" column on the
 *  Governance › Tags home. Counts by name, not by registry id, since a
 *  table's `tags: string[]` doesn't reference CatalogTagDef.id directly. */
export function countTagUsage(tables: ScopedTable[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const { table } of tables) for (const tag of table.tags) counts[tag] = (counts[tag] ?? 0) + 1;
  return counts;
}

export interface CatalogFactsSummary {
  totalDatabases: number;
  totalSchemas: number;
  totalTables: number;
  totalSizeBytes: number;
}

/** Whole-catalog counts — deliberately NOT scoped/filtered, same framing
 *  as the Home's facts strip ("what's here in total", not a live filter
 *  count that jumps on every keystroke). */
export function aggregateFacts(databases: CatalogDatabase[]): CatalogFactsSummary {
  let totalSchemas = 0;
  let totalTables = 0;
  let totalSizeBytes = 0;
  for (const database of databases) {
    totalSchemas += database.schemas.length;
    for (const schema of database.schemas) {
      totalTables += schema.tables.length;
      for (const table of schema.tables) totalSizeBytes += table.sizeBytes;
    }
  }
  return { totalDatabases: databases.length, totalSchemas, totalTables, totalSizeBytes };
}

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '—';
  const exponent = Math.min(Math.floor(Math.log10(bytes) / 3), BYTE_UNITS.length - 1);
  const value = bytes / 1000 ** exponent;
  return `${exponent === 0 ? value : value.toFixed(value < 10 ? 2 : 1)} ${BYTE_UNITS[exponent]}`;
}

export function formatRowCount(rowCount: number): string {
  return rowCount.toLocaleString('en-US');
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}
