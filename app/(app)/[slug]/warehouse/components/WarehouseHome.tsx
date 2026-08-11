// app/(app)/[slug]/warehouse/components/WarehouseHome.tsx
// Landing screen — title bar (Índex/Share still cosmetic stubs, "New" is
// real), a Chrome-omnibox-style search over a flat catalog+schema+item
// index (own state, deliberately NOT the tree's search — legacy notes
// that reusing one input for both was itself the imprecision), a taskbar
// of quick actions, and Favorites/Recent columns.
'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, ClickableTile, Search, Tag } from '@carbon/react';
import { Db2Database, DataViewAlt, StarFilled, Time, CloudUpload, MediaLibrary, Terminal } from '@carbon/icons-react';
import type { CatalogNode, SchemaNode, WarehouseItemKind, WarehouseItemRow } from '../types';
import { iconForItemKind, itemKindLabel } from './itemIcons';
import { fmtDate } from './shared';
import styles from '../warehouse.module.css';

function combinedLeaves(schema: SchemaNode): { item: WarehouseItemRow; itemKind: WarehouseItemKind }[] {
  return [
    ...schema.views.map((item) => ({ item, itemKind: 'view' as const })),
    ...schema.datasets.map((item) => ({ item, itemKind: 'table' as const })),
    ...schema.volumes.map((item) => ({ item, itemKind: 'volume' as const })),
    ...schema.unstructuredDatasets.map((item) => ({ item, itemKind: 'unstructured' as const })),
  ];
}

interface IndexRow {
  key: string;
  Icon: typeof Db2Database;
  label: string;
  kindLabel: string;
  meta: string;
  onClick: () => void;
}

interface WarehouseHomeProps {
  catalogs: CatalogNode[];
  favoriteIds: Set<string>;
  onOpenCatalog: (catalogId: string) => void;
  onOpenSchema: (catalogId: string, schemaId: string) => void;
  onOpenItem: (catalogId: string, schemaId: string, itemId: string, itemKind: WarehouseItemKind) => void;
  onNewCatalog: () => void;
  onNewSchema: () => void;
  onUpload: () => void;
  onNewMediaSet: () => void;
  onOpenSqlEditor: () => void;
}

export default function WarehouseHome({
  catalogs,
  favoriteIds,
  onOpenCatalog,
  onOpenSchema,
  onOpenItem,
  onNewCatalog,
  onNewSchema,
  onUpload,
  onNewMediaSet,
  onOpenSqlEditor,
}: WarehouseHomeProps) {
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!searchOpen) return;
    const onDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) setSearchOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSearchOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [searchOpen]);

  const searchIndex = useMemo<IndexRow[]>(() => {
    const idx: IndexRow[] = [];
    for (const catalog of catalogs) {
      idx.push({
        key: `c:${catalog.id}`,
        Icon: Db2Database,
        label: catalog.name,
        kindLabel: 'Catalog',
        meta: '',
        onClick: () => onOpenCatalog(catalog.id),
      });
      for (const schema of catalog.schemas) {
        idx.push({
          key: `s:${schema.id}`,
          Icon: DataViewAlt,
          label: schema.name,
          kindLabel: 'Schema',
          meta: catalog.name,
          onClick: () => onOpenSchema(catalog.id, schema.id),
        });
        for (const { item, itemKind } of combinedLeaves(schema)) {
          idx.push({
            key: `i:${item.id}`,
            Icon: iconForItemKind(itemKind),
            label: item.display_name || item.name,
            kindLabel: itemKindLabel(itemKind, itemKind === 'table' ? item.tier : null),
            meta: `${catalog.name}.${schema.name}`,
            onClick: () => onOpenItem(catalog.id, schema.id, item.id, itemKind),
          });
        }
      }
    }
    return idx;
  }, [catalogs, onOpenCatalog, onOpenSchema, onOpenItem]);

  const q = query.trim().toLowerCase();
  const searchResults = q ? searchIndex.filter((r) => r.label.toLowerCase().includes(q)).slice(0, 8) : [];

  const favoriteRows = useMemo<IndexRow[]>(() => {
    const rows: IndexRow[] = [];
    for (const key of favoriteIds) {
      const [type, id] = key.split(':');
      if (type === 'catalog') {
        const row = searchIndex.find((r) => r.key === `c:${id}`);
        if (row) rows.push(row);
      } else if (type === 'schema') {
        const row = searchIndex.find((r) => r.key === `s:${id}`);
        if (row) rows.push(row);
      } else {
        const row = searchIndex.find((r) => r.key === `i:${id}`);
        if (row) rows.push(row);
      }
    }
    return rows;
  }, [favoriteIds, searchIndex]);

  const recentRows = useMemo<IndexRow[]>(() => {
    const ranked: { ts: number; row: IndexRow }[] = [];
    for (const catalog of catalogs) {
      for (const schema of catalog.schemas) {
        for (const { item, itemKind } of combinedLeaves(schema)) {
          const stamp = item.updated_at || item.created_at;
          ranked.push({
            ts: stamp ? new Date(stamp).getTime() : 0,
            row: {
              key: item.id,
              Icon: iconForItemKind(itemKind),
              label: item.display_name || item.name,
              kindLabel: itemKindLabel(itemKind, itemKind === 'table' ? item.tier : null),
              meta: `${catalog.name}.${schema.name} · ${fmtDate(stamp)}`,
              onClick: () => onOpenItem(catalog.id, schema.id, item.id, itemKind),
            },
          });
        }
      }
    }
    return ranked
      .sort((a, b) => b.ts - a.ts)
      .slice(0, 8)
      .map((x) => x.row);
  }, [catalogs, onOpenItem]);

  const taskbarItems = [
    { key: 'catalog', label: 'New catalog', Icon: Db2Database, onClick: onNewCatalog },
    { key: 'schema', label: 'New schema', Icon: DataViewAlt, onClick: onNewSchema },
    { key: 'upload', label: 'Upload files', Icon: CloudUpload, onClick: onUpload },
    { key: 'media-set', label: 'Create a media set', Icon: MediaLibrary, onClick: onNewMediaSet },
    { key: 'sql', label: 'SQL Editor', Icon: Terminal, onClick: onOpenSqlEditor },
  ];

  return (
    <div className={styles.home}>
      <div className={styles.homeHeader}>
        <h1 className={styles.homeTitle}>Data Warehouse</h1>
        <div className={styles.homeHeaderActions}>
          <Button kind="ghost" size="sm" disabled title="Coming soon">
            Índex
          </Button>
          <Button kind="ghost" size="sm" disabled title="Coming soon">
            Share
          </Button>
        </div>
      </div>

      <div ref={searchBoxRef} className={styles.homeSearchBox}>
        <Search
          size="lg"
          labelText="Search catalogs, schemas, tables"
          placeholder="Search catalogs, schemas, tables…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSearchOpen(true);
          }}
          onFocus={() => setSearchOpen(true)}
        />
        {searchOpen && q && (
          <div className={styles.homeSearchDropdown}>
            {searchResults.length === 0 ? (
              <div className={styles.homeEmpty}>No results for &quot;{query}&quot;.</div>
            ) : (
              searchResults.map((r) => (
                <button
                  key={r.key}
                  type="button"
                  className={styles.homeSearchRow}
                  onClick={() => {
                    r.onClick();
                    setSearchOpen(false);
                    setQuery('');
                  }}
                >
                  <r.Icon size={16} aria-hidden="true" />
                  <span className={styles.homeRowLabel}>{r.label}</span>
                  <Tag type="gray" size="sm">
                    {r.kindLabel}
                  </Tag>
                  <span className={styles.homeRowMeta}>{r.meta}</span>
                </button>
              ))
            )}
          </div>
        )}
      </div>

      <div className={styles.homeTaskbar}>
        {taskbarItems.map((it) => (
          <Button key={it.key} kind="ghost" size="sm" renderIcon={it.Icon} onClick={it.onClick}>
            {it.label}
          </Button>
        ))}
      </div>

      <div className={styles.homeGrid}>
        <div className={styles.homeCol}>
          <div className={styles.homeColTitle}>
            <StarFilled size={14} className={styles.homeColTitleIconFavorite} aria-hidden="true" />
            Favorites
          </div>
          {favoriteRows.length === 0 ? (
            <p className={styles.homeEmpty}>No favorites yet.</p>
          ) : (
            <div className={styles.homeCardList}>
              {favoriteRows.map((r) => (
                <ClickableTile key={r.key} className={styles.homeCard} onClick={r.onClick}>
                  <r.Icon size={16} aria-hidden="true" />
                  <span className={styles.homeRowLabel}>{r.label}</span>
                  <span className={styles.homeRowMeta}>{r.meta}</span>
                </ClickableTile>
              ))}
            </div>
          )}
        </div>

        <div className={styles.homeCol}>
          <div className={styles.homeColTitle}>
            <Time size={14} aria-hidden="true" />
            Recent items
          </div>
          {recentRows.length === 0 ? (
            <p className={styles.homeEmpty}>No data yet — create a catalog to get started.</p>
          ) : (
            <div className={styles.homeCardList}>
              {recentRows.map((r) => (
                <ClickableTile key={r.key} className={styles.homeCard} onClick={r.onClick}>
                  <r.Icon size={16} aria-hidden="true" />
                  <span className={styles.homeRowLabel}>{r.label}</span>
                  <span className={styles.homeRowMeta}>{r.meta}</span>
                </ClickableTile>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
