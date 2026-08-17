// app/(app)/[slug]/warehouse/components/WarehouseTreeSidebar.tsx
// The persistent left tree — Catalog → Schema → item (views, tables,
// volumes and unstructured datasets all sit flat under their schema, same
// as legacy WarehouseTab.tsx's `combined` array; the "Tables/Volumes/
// Unstructured" grouping only happens in the Schema detail pills, not
// here). Search filters leaves by name. Right-click opens TreeContextMenu;
// hovering (350ms in / 120ms out, legacy's exact timing) opens
// TreeHoverPreview. Carbon's TreeView propagates depth/selection via
// Context, so nesting through the per-row wrapper below is safe (same
// reasoning already used in ProjectTreeSidebar.tsx / CatalogTreeSidebar.tsx
// this session).
//
// Header is a taller, three-part block on purpose ("Catalog Explorer"
// title + Catalog/Shared switcher + search) instead of the bare search bar
// it used to be — the switcher needs its own row, and cramming it above the
// search without breathing room read as an afterthought. Switching to
// "Shared with you" swaps the tree for SharesReceivedSection's list in the
// same scroll region — same shares data (dataspace_transfers, direction
// 'in'), just promoted from a passive footer block to an actual view.
// The switcher started as Carbon Tabs (underline style, matching the
// dataprep flow canvas's operator inspector) but Carbon's own selected-tab
// state paints a background rectangle behind the active item, not just an
// underline — snappy, not sliding. Swapped for a plain two-button tablist
// with ONE absolutely-positioned bar underneath that translateX's between
// the two equal-width (flex: 1) slots on toggle — same visual language
// (blue underline under two tab labels), animated instead of teleporting.
'use client';

import { useMemo, useRef, useState } from 'react';
import { Search, TreeView, TreeNode, IconButton } from '@carbon/react';
import { Db2Database, DataViewAlt, ChevronDown, ChevronRight, Add, Connect } from '@carbon/icons-react';
import type { CatalogNode, SchemaNode, Share, TreeTarget, WarehouseItemKind, WarehouseItemRow, WarehouseSelection } from '../types';
import { treeTargetPath, treeTargetResource } from '../types';
import { iconForItemKind } from './itemIcons';
import { useConnectionDiscovery } from '../hooks/useConnectionDiscovery';
import TreeContextMenu, { type TreeContextMenuState } from './TreeContextMenu';
import TreeHoverPreview from './TreeHoverPreview';
import SharesReceivedSection from './SharesReceivedSection';
import styles from '../warehouse.module.css';

function combinedLeaves(schema: SchemaNode): { item: WarehouseItemRow; itemKind: WarehouseItemKind }[] {
  return [
    ...schema.views.map((item) => ({ item, itemKind: 'view' as const })),
    ...schema.datasets.map((item) => ({ item, itemKind: 'table' as const })),
    ...schema.volumes.map((item) => ({ item, itemKind: 'volume' as const })),
    ...schema.unstructuredDatasets.map((item) => ({ item, itemKind: 'unstructured' as const })),
  ];
}

export interface WarehouseConnection {
  id: string;
  name: string;
  serviceType: string;
  credentialType?: string;
  connected?: 'connected' | 'disconnected';
  lastUsed?: string | null;
}

/**
 * A connection acts as a database in the tree too: expanding it lazily
 * discovers its schema (same live discovery ConnectionDetail's Overview tab
 * uses, GET /api/integrations/[service]/tables, cache-first) and nests it
 * as Schema → Table, same shape as a native catalog's Schema → items.
 * `enabled: isExpanded` so collapsed connections never fire a discovery
 * query against the external system.
 */
function ConnectionTreeNode({ connection, isExpanded, onToggle }: {
  connection: WarehouseConnection;
  isExpanded: boolean;
  onToggle: () => void;
}) {
  const discovery = useConnectionDiscovery(connection.serviceType, connection.id, isExpanded);
  const TableIcon = iconForItemKind('table');

  return (
    <TreeNode id={connection.id} label={connection.name} renderIcon={Connect} isExpanded={isExpanded} onToggle={onToggle}>
      {isExpanded && (
        discovery.isLoading ? (
          <TreeNode id={`${connection.id}::loading`} label="Loading…" disabled />
        ) : discovery.isError ? (
          <TreeNode id={`${connection.id}::error`} label="Couldn't discover schema" disabled />
        ) : discovery.data && discovery.data.schemas.length > 0 ? (
          discovery.data.schemas.map((schema) => (
            <TreeNode key={schema.name} id={`${connection.id}::${schema.name}`} label={schema.name} renderIcon={DataViewAlt}>
              {schema.tables.map((t) => (
                <TreeNode key={t.name} id={`${connection.id}::${schema.name}::${t.name}`} label={t.name} renderIcon={TableIcon} />
              ))}
            </TreeNode>
          ))
        ) : (
          <TreeNode id={`${connection.id}::empty`} label="No objects discovered" disabled />
        )
      )}
    </TreeNode>
  );
}

interface WarehouseTreeSidebarProps {
  catalogs: CatalogNode[];
  shares: Share[];
  connections: WarehouseConnection[];
  selection: WarehouseSelection;
  favoriteIds: Set<string>;
  onSelectScope: (sel: WarehouseSelection) => void;
  onToggleFavorite: (type: 'catalog' | 'schema' | 'dataset', id: string) => void;
  onStartRename: (target: TreeTarget) => void;
  creatingCatalog: { name: string; busy: boolean } | null;
  onNewDatabase: () => void;
  onNewConnection: () => void;
  onCreatingCatalogChange: (name: string) => void;
  onCreatingCatalogCommit: () => void;
  onCreatingCatalogCancel: () => void;
  renaming: { target: TreeTarget; value: string; busy: boolean } | null;
  onRenamingChange: (value: string) => void;
  onRenamingCommit: () => void;
  onRenamingCancel: () => void;
}

export default function WarehouseTreeSidebar({
  catalogs,
  shares,
  connections,
  selection,
  favoriteIds,
  onSelectScope,
  onToggleFavorite,
  onStartRename,
  creatingCatalog,
  onNewDatabase,
  onNewConnection,
  onCreatingCatalogChange,
  onCreatingCatalogCommit,
  onCreatingCatalogCancel,
  renaming,
  onRenamingChange,
  onRenamingCommit,
  onRenamingCancel,
}: WarehouseTreeSidebarProps) {
  const [search, setSearch] = useState('');
  const [view, setView] = useState<'catalog' | 'shared'>('catalog');
  const [catalogsSectionOpen, setCatalogsSectionOpen] = useState(true);
  const [connectionsSectionOpen, setConnectionsSectionOpen] = useState(true);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [ctxMenu, setCtxMenu] = useState<TreeContextMenuState | null>(null);
  const [hover, setHover] = useState<TreeContextMenuState | null>(null);
  const hoverInTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverOutTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const query = search.trim().toLowerCase();
  const matches = (item: WarehouseItemRow) => !query || (item.display_name || item.name).toLowerCase().includes(query);

  const toggleExpand = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const connectionIds = useMemo(() => new Set(connections.map((c) => c.id)), [connections]);

  // Lookup maps so TreeView's single onSelect(event, node) can resolve any
  // clicked node id back to a full WarehouseSelection.
  const { catalogById, schemaById, leafById } = useMemo(() => {
    const catalogById = new Map<string, CatalogNode>();
    const schemaById = new Map<string, { catalog: CatalogNode; schema: SchemaNode }>();
    const leafById = new Map<string, { catalog: CatalogNode; schema: SchemaNode; item: WarehouseItemRow; itemKind: WarehouseItemKind }>();
    for (const catalog of catalogs) {
      catalogById.set(catalog.id, catalog);
      for (const schema of catalog.schemas) {
        schemaById.set(schema.id, { catalog, schema });
        for (const { item, itemKind } of combinedLeaves(schema)) {
          leafById.set(item.id, { catalog, schema, item, itemKind });
        }
      }
    }
    return { catalogById, schemaById, leafById };
  }, [catalogs]);

  const activeNodeId =
    selection.kind === 'catalog'
      ? selection.catalogId
      : selection.kind === 'schema'
        ? selection.schemaId
        : selection.kind === 'item'
          ? selection.itemId
          : undefined;

  const handleSelect = (_event: unknown, node: { id?: string | number }) => {
    const id = node?.id != null ? String(node.id) : undefined;
    if (!id) return;
    if (catalogById.has(id)) {
      onSelectScope({ kind: 'catalog', catalogId: id });
      return;
    }
    const schemaEntry = schemaById.get(id);
    if (schemaEntry) {
      onSelectScope({ kind: 'schema', catalogId: schemaEntry.catalog.id, schemaId: schemaEntry.schema.id });
      return;
    }
    const leaf = leafById.get(id);
    if (leaf) {
      onSelectScope({
        kind: 'item',
        catalogId: leaf.catalog.id,
        schemaId: leaf.schema.id,
        itemId: leaf.item.id,
        itemKind: leaf.itemKind,
      });
    }
  };

  const scheduleHover = (e: React.MouseEvent, target: TreeTarget) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (hoverOutTimer.current) clearTimeout(hoverOutTimer.current);
    if (hoverInTimer.current) clearTimeout(hoverInTimer.current);
    hoverInTimer.current = setTimeout(() => setHover({ x: rect.right, y: rect.top + rect.height / 2, target }), 350);
  };
  const cancelHover = () => {
    if (hoverInTimer.current) clearTimeout(hoverInTimer.current);
    hoverOutTimer.current = setTimeout(() => setHover(null), 120);
  };

  const openCtxMenu = (e: React.MouseEvent, target: TreeTarget) => {
    e.preventDefault();
    e.stopPropagation();
    setHover(null);
    setCtxMenu({ x: e.clientX, y: e.clientY, target });
  };

  const ctxResource = ctxMenu ? treeTargetResource(ctxMenu.target) : null;
  const ctxIsFavorite = ctxResource ? favoriteIds.has(`${ctxResource.type}:${ctxResource.id}`) : false;
  const hoverResource = hover ? treeTargetResource(hover.target) : null;
  const hoverIsFavorite = hoverResource ? favoriteIds.has(`${hoverResource.type}:${hoverResource.id}`) : false;

  const filteredCatalogs = catalogs
    .map((catalog) => ({
      catalog,
      schemas: catalog.schemas
        .map((schema) => ({ schema, leaves: combinedLeaves(schema).filter(({ item }) => matches(item)) }))
        .filter(({ leaves }) => !query || leaves.length > 0),
    }))
    .filter(({ schemas }) => !query || schemas.length > 0);

  return (
    <div className={styles.treeSidebar}>
      <div className={styles.treeSidebarHeader}>
        <div className={styles.titleGroup}>
          <p className={styles.treeSidebarTitle}>Catalog Explorer</p>
          <span className={styles.poweredBy}>
            <img src="/logos/emerald.svg" alt="" width={16} height={16} className={styles.poweredByIcon} />
            Emerald Catalog
          </span>
        </div>

        <div className={styles.explorerTabs} role="tablist" aria-label="Catalog Explorer sections">
          <button
            type="button"
            role="tab"
            aria-selected={view === 'catalog'}
            className={styles.explorerTab}
            onClick={() => setView('catalog')}
          >
            Catalog
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'shared'}
            className={styles.explorerTab}
            onClick={() => setView('shared')}
          >
            {shares.length > 0 ? `Shared with you (${shares.length})` : 'Shared with you'}
          </button>
          <span className={styles.explorerTabIndicator} style={{ transform: `translateX(${view === 'catalog' ? 0 : 100}%)` }} />
        </div>

        {view === 'catalog' && (
          <Search
            size="sm"
            labelText="Search anything"
            placeholder="Search anything…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        )}
      </div>

      <div className={styles.treeScroll}>
        {view === 'shared' ? (
          shares.length === 0 ? (
            <p className={styles.emptyHint}>Nothing has been shared with you yet.</p>
          ) : (
            <SharesReceivedSection shares={shares} />
          )
        ) : (
        <>
        <div className={styles.explorerSection}>
          <div className={styles.catalogsSectionHeader}>
            <button
              type="button"
              className={styles.catalogsSectionToggle}
              aria-expanded={catalogsSectionOpen}
              onClick={() => setCatalogsSectionOpen((open) => !open)}
            >
              {catalogsSectionOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              <span>Databases ({catalogs.length})</span>
            </button>
            <IconButton
              kind="ghost"
              size="sm"
              label="New database"
              autoAlign
              onClick={() => {
                setCatalogsSectionOpen(true);
                onNewDatabase();
              }}
            >
              <Add size={16} />
            </IconButton>
          </div>

          {catalogsSectionOpen && catalogs.length === 0 && !creatingCatalog && (
            <p className={styles.emptyHint}>No databases yet.</p>
          )}

        <TreeView label="Warehouse databases" hideLabel active={activeNodeId} selected={activeNodeId ? [activeNodeId] : []} onSelect={handleSelect}>
          {creatingCatalog && (
            <TreeNode
              id="__creating_catalog__"
              renderIcon={Db2Database}
              label={
                <input
                  autoFocus
                  className={styles.inlineTreeInput}
                  value={creatingCatalog.name}
                  disabled={creatingCatalog.busy}
                  onChange={(e) => onCreatingCatalogChange(e.target.value)}
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onCreatingCatalogCommit();
                    if (e.key === 'Escape') onCreatingCatalogCancel();
                  }}
                  onBlur={onCreatingCatalogCancel}
                  placeholder="database name…"
                />
              }
            />
          )}
          {catalogsSectionOpen && filteredCatalogs.map(({ catalog, schemas }) => (
            <TreeNode
              key={catalog.id}
              id={catalog.id}
              renderIcon={Db2Database}
              isExpanded={expanded.has(catalog.id) || !!query}
              onToggle={() => toggleExpand(catalog.id)}
              onContextMenu={(e: React.MouseEvent) => openCtxMenu(e, { kind: 'catalog', catalog })}
              onMouseEnter={(e: React.MouseEvent) => scheduleHover(e, { kind: 'catalog', catalog })}
              onMouseLeave={cancelHover}
              label={
                renaming && renaming.target.kind === 'catalog' && renaming.target.catalog.id === catalog.id ? (
                  <input
                    autoFocus
                    className={styles.inlineTreeInput}
                    value={renaming.value}
                    disabled={renaming.busy}
                    onChange={(e) => onRenamingChange(e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                    onFocus={(e) => e.target.select()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') onRenamingCommit();
                      if (e.key === 'Escape') onRenamingCancel();
                    }}
                    onBlur={onRenamingCommit}
                  />
                ) : (
                  catalog.name
                )
              }
            >
              {schemas.map(({ schema, leaves }) => (
                <TreeNode
                  key={schema.id}
                  id={schema.id}
                  renderIcon={DataViewAlt}
                  isExpanded={expanded.has(schema.id) || !!query}
                  onToggle={() => toggleExpand(schema.id)}
                  onContextMenu={(e: React.MouseEvent) => openCtxMenu(e, { kind: 'schema', catalog, schema })}
                  onMouseEnter={(e: React.MouseEvent) => scheduleHover(e, { kind: 'schema', catalog, schema })}
                  onMouseLeave={cancelHover}
                  label={
                    renaming && renaming.target.kind === 'schema' && renaming.target.schema.id === schema.id ? (
                      <input
                        autoFocus
                        className={styles.inlineTreeInput}
                        value={renaming.value}
                        disabled={renaming.busy}
                        onChange={(e) => onRenamingChange(e.target.value)}
                        onClick={(e) => e.stopPropagation()}
                        onFocus={(e) => e.target.select()}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') onRenamingCommit();
                          if (e.key === 'Escape') onRenamingCancel();
                        }}
                        onBlur={onRenamingCommit}
                      />
                    ) : (
                      schema.name
                    )
                  }
                >
                  {leaves.map(({ item, itemKind }) => (
                    <TreeNode
                      key={item.id}
                      id={item.id}
                      renderIcon={iconForItemKind(itemKind)}
                      label={item.display_name || item.name}
                      onContextMenu={(e: React.MouseEvent) => openCtxMenu(e, { kind: 'item', catalog, schema, item, itemKind })}
                      onMouseEnter={(e: React.MouseEvent) => scheduleHover(e, { kind: 'item', catalog, schema, item, itemKind })}
                      onMouseLeave={cancelHover}
                    />
                  ))}
                </TreeNode>
              ))}
            </TreeNode>
          ))}
        </TreeView>
        </div>

        <div className={styles.explorerSection}>
          <div className={styles.catalogsSectionHeader}>
            <button
              type="button"
              className={styles.catalogsSectionToggle}
              aria-expanded={connectionsSectionOpen}
              onClick={() => setConnectionsSectionOpen((open) => !open)}
            >
              {connectionsSectionOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              <span>Connections ({connections.length})</span>
            </button>
            <IconButton kind="ghost" size="sm" label="New connection" autoAlign onClick={onNewConnection}>
              <Add size={16} />
            </IconButton>
          </div>

          {connectionsSectionOpen && (
            connections.length === 0 ? (
              <p className={styles.emptyHint}>No connections yet.</p>
            ) : (
              <TreeView
                label="Connections"
                hideLabel
                active={selection.kind === 'connection' ? selection.connectionId : undefined}
                selected={selection.kind === 'connection' ? [selection.connectionId] : []}
                onSelect={(_e, node) => {
                  const id = node?.id != null ? String(node.id) : undefined;
                  // Only top-level connection ids navigate — nested
                  // schema/table ids (`connId::schema[::table]`) are browse-only,
                  // there's no detail view for an undiscovered/unsynced table yet.
                  if (id && connectionIds.has(id)) onSelectScope({ kind: 'connection', connectionId: id });
                }}
              >
                {connections.map((conn) => (
                  <ConnectionTreeNode
                    key={conn.id}
                    connection={conn}
                    isExpanded={expanded.has(conn.id)}
                    onToggle={() => toggleExpand(conn.id)}
                  />
                ))}
              </TreeView>
            )
          )}
        </div>
        </>
        )}
      </div>

      {ctxMenu && ctxResource && (
        <TreeContextMenu
          state={ctxMenu}
          isFavorite={ctxIsFavorite}
          onClose={() => setCtxMenu(null)}
          onRename={() => {
            onStartRename(ctxMenu.target);
            setCtxMenu(null);
          }}
          onCopyPath={() => {
            navigator.clipboard.writeText(treeTargetPath(ctxMenu.target)).catch(() => {});
            setCtxMenu(null);
          }}
          onToggleFavorite={() => {
            onToggleFavorite(ctxResource.type, ctxResource.id);
            setCtxMenu(null);
          }}
        />
      )}

      {hover && hoverResource && (
        <TreeHoverPreview
          x={hover.x}
          y={hover.y}
          target={hover.target}
          isFavorite={hoverIsFavorite}
          onToggleFavorite={() => onToggleFavorite(hoverResource.type, hoverResource.id)}
          onCopyPath={() => navigator.clipboard.writeText(treeTargetPath(hover.target)).catch(() => {})}
          onMouseEnter={() => {
            if (hoverOutTimer.current) clearTimeout(hoverOutTimer.current);
          }}
          onMouseLeave={cancelHover}
        />
      )}
    </div>
  );
}
