// app/(app)/[slug]/catalog/CatalogClient.tsx
//
// Data Catalog — a new, standalone catalog browser (no relation to the
// existing Warehouse feature: different route, different design, no
// shared code, built from general data-catalog product knowledge rather
// than any existing UI in this app). Visual-only for this pass: the
// databases/schemas/tables are static seed data — nothing here is
// fetched, queried, or persisted. Same scope discipline as
// app/(app)/[slug]/notebooks and dataprep.
'use client';

import { useCallback, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Db2Database, Settings, Notification } from '@carbon/icons-react';
import { IconButton } from '@carbon/react';
import { useWorkspaceSlug } from '@/lib/workspace/useWorkspaceSlug';
import { buildWorkspacePath } from '@/lib/workspace/url';
import { workspaceShellViewPath } from '@/lib/workspace/openInWorkspaceShell';
import AppTopBar from '@/components/workspace-carbon/shared/AppTopBar';
import PlatformSidebar, {
  PLATFORM_SIDEBAR_WIDTH,
  PLATFORM_SIDEBAR_WIDTH_COLLAPSED,
} from '@/components/platform-shell/PlatformSidebar';
import { usePersistedSidebarExpanded } from '@/components/platform-shell/usePersistedSidebarExpanded';
import CatalogTreeSidebar from './components/CatalogTreeSidebar';
import CatalogSearchBar from './components/CatalogSearchBar';
import CatalogFactsStrip from './components/CatalogFactsStrip';
import CatalogGallery from './components/CatalogGallery';
import TableDetailView from './components/TableDetailView';
import { SEED_DATABASES, SAMPLE_ROWS_BY_TABLE_ID } from './seedData';
import { aggregateFacts, collectTags, filterScopedTables, flattenScopedTables, tablesInScope } from './catalogOps';
import type { CatalogFacets, CatalogScope } from './types';
import styles from './catalog.module.css';

const TOPBAR_ICON_COLOR = '#005D5D';
const TOPBAR_ICON_BG = '#D9FBFB';

const EMPTY_FACETS: CatalogFacets = { kind: 'all', governanceStatus: 'all', tag: 'all' };

export default function CatalogClient() {
  const router = useRouter();
  const slug = useWorkspaceSlug();

  const [scope, setScope] = useState<CatalogScope>({ level: 'all' });
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [facets, setFacets] = useState<CatalogFacets>(EMPTY_FACETS);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(new Set());
  const [sidebarExpanded, setSidebarExpanded] = usePersistedSidebarExpanded();

  const allTables = useMemo(() => flattenScopedTables(SEED_DATABASES), []);
  const tableById = useMemo(() => new Map(allTables.map((t) => [t.table.id, t])), [allTables]);

  const scopedTables = useMemo(() => tablesInScope(allTables, scope), [allTables, scope]);
  const filteredTables = useMemo(
    () => filterScopedTables(scopedTables, searchQuery, facets),
    [scopedTables, searchQuery, facets],
  );
  const availableTags = useMemo(() => collectTags(scopedTables), [scopedTables]);
  const facts = useMemo(() => aggregateFacts(SEED_DATABASES), []);

  const selected = selectedTableId ? (tableById.get(selectedTableId) ?? null) : null;

  // Navigating via the tree or the breadcrumb always returns to the
  // gallery — selecting a table is orthogonal to `scope`, so a scope
  // change on its own wouldn't otherwise close the detail view.
  const handleSelectScope = useCallback((next: CatalogScope) => {
    setScope(next);
    setSelectedTableId(null);
  }, []);

  const handleToggleFavorite = useCallback((tableId: string) => {
    setFavoriteIds((prev) => {
      const next = new Set(prev);
      if (next.has(tableId)) next.delete(tableId);
      else next.add(tableId);
      return next;
    });
  }, []);

  // `null` means "Data Catalog" needs no suffix — avoids a redundant
  // "Data Catalog / Data Catalog" breadcrumb when nothing is scoped.
  const scopeLabel: string | null =
    selected != null
      ? selected.table.name
      : scope.level === 'all'
        ? null
        : scope.level === 'database'
          ? (allTables.find((t) => t.databaseId === scope.databaseId)?.databaseName ?? null)
          : (allTables.find((t) => t.schemaId === scope.schemaId)?.schemaName ?? null);

  return (
    <>
      <PlatformSidebar
        activeId="catalog.warehouse-explorer"
        expanded={sidebarExpanded}
        onExpandedChange={setSidebarExpanded}
        onNavigate={(id) => {
          if (id === 'home') {
            router.push(buildWorkspacePath(slug, '/dashboard'));
          } else if (id === 'catalog.warehouse-explorer') {
            router.push(buildWorkspacePath(slug, '/warehouse'));
          } else if (id === 'sql.sql-editor') {
            router.push(workspaceShellViewPath(slug, 'sql-editor'));
          } else if (id === 'projects.workspaces') {
            router.push(workspaceShellViewPath(slug, 'workspace-home'));
          } else if (id === 'data.ingestion') {
            router.push(workspaceShellViewPath(slug, 'integrations'));
          }
        }}
      />
      <div
        className={styles.shell}
        style={{
          marginInlineStart: sidebarExpanded ? PLATFORM_SIDEBAR_WIDTH : PLATFORM_SIDEBAR_WIDTH_COLLAPSED,
        }}
      >
        <div className={styles.topBarTint}>
          <AppTopBar
            iconNode={<Db2Database size={24} style={{ color: TOPBAR_ICON_COLOR }} />}
            iconColor={TOPBAR_ICON_COLOR}
            iconBg={TOPBAR_ICON_BG}
            onIconClick={() => router.push(buildWorkspacePath(slug, '/dashboard'))}
            content={<span className={styles.breadcrumb}>{scopeLabel ? `Data Catalog / ${scopeLabel}` : 'Data Catalog'}</span>}
            right={
              <>
                <IconButton kind="ghost" size="sm" label="Settings">
                  <Settings size={16} />
                </IconButton>
                <IconButton kind="ghost" size="sm" label="Notifications">
                  <Notification size={16} />
                </IconButton>
              </>
            }
          />
        </div>

        <div className={styles.body}>
          <CatalogTreeSidebar databases={SEED_DATABASES} scope={scope} onSelectScope={handleSelectScope} />

          <div className={styles.content}>
            {selected ? (
              <TableDetailView
                table={selected.table}
                databaseName={selected.databaseName}
                schemaName={selected.schemaName}
                sampleRows={SAMPLE_ROWS_BY_TABLE_ID[selected.table.id] ?? []}
                isFavorite={favoriteIds.has(selected.table.id)}
                onToggleFavorite={() => handleToggleFavorite(selected.table.id)}
                onNavigateToRoot={() => handleSelectScope({ level: 'all' })}
                onNavigateToDatabase={() => handleSelectScope({ level: 'database', databaseId: selected.databaseId })}
                onNavigateToSchema={() =>
                  handleSelectScope({ level: 'schema', databaseId: selected.databaseId, schemaId: selected.schemaId })
                }
              />
            ) : (
              <>
                <CatalogFactsStrip facts={facts} />
                <CatalogSearchBar
                  query={searchQuery}
                  onQueryChange={setSearchQuery}
                  facets={facets}
                  onFacetsChange={setFacets}
                  availableTags={availableTags}
                  resultCount={filteredTables.length}
                  viewMode={viewMode}
                  onViewModeChange={setViewMode}
                />
                <CatalogGallery
                  tables={filteredTables}
                  viewMode={viewMode}
                  onSelectTable={setSelectedTableId}
                  favoriteIds={favoriteIds}
                  onToggleFavorite={handleToggleFavorite}
                />
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
