// app/(app)/[slug]/catalog/components/CatalogSearchBar.tsx
// Search + three facet Dropdowns (kind, governance, tag) + a grid/list
// toggle — same "Search plus inline Dropdowns, externally-held filter
// state" idiom as FilesTab.tsx's filter row, not TableToolbarSearch (this
// bar drives the card gallery, not a mounted DataTable).
'use client';

import { Dropdown, IconButton, Search } from '@carbon/react';
import { Grid, List } from '@carbon/icons-react';
import type { CatalogFacets, GovernanceStatus, TableKind } from '../types';
import { GOVERNANCE_LABEL, KIND_LABEL } from './tagTypes';
import styles from '../catalog.module.css';

const KIND_ITEMS: Array<{ id: TableKind | 'all'; label: string }> = [
  { id: 'all', label: 'All kinds' },
  { id: 'table', label: KIND_LABEL.table },
  { id: 'view', label: KIND_LABEL.view },
];

const GOVERNANCE_ITEMS: Array<{ id: GovernanceStatus | 'all'; label: string }> = [
  { id: 'all', label: 'All statuses' },
  { id: 'governed', label: GOVERNANCE_LABEL.governed },
  { id: 'unclassified', label: GOVERNANCE_LABEL.unclassified },
  { id: 'deprecated', label: GOVERNANCE_LABEL.deprecated },
];

interface CatalogSearchBarProps {
  query: string;
  onQueryChange: (q: string) => void;
  facets: CatalogFacets;
  onFacetsChange: (f: CatalogFacets) => void;
  availableTags: string[];
  resultCount: number;
  viewMode: 'grid' | 'list';
  onViewModeChange: (m: 'grid' | 'list') => void;
}

export default function CatalogSearchBar({
  query,
  onQueryChange,
  facets,
  onFacetsChange,
  availableTags,
  resultCount,
  viewMode,
  onViewModeChange,
}: CatalogSearchBarProps) {
  const tagItems: Array<{ id: string; label: string }> = [
    { id: 'all', label: 'All tags' },
    ...availableTags.map((tag) => ({ id: tag, label: tag })),
  ];

  return (
    <div className={styles.searchBarRow}>
      <Search
        size="lg"
        labelText="Search tables and views"
        placeholder="Search tables, views, owners, tags…"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        className={styles.searchInput}
      />

      <Dropdown
        id="catalog-facet-kind"
        size="lg"
        type="inline"
        titleText="Kind"
        label={KIND_ITEMS.find((i) => i.id === facets.kind)?.label ?? 'All kinds'}
        items={KIND_ITEMS}
        itemToString={(item) => item?.label ?? ''}
        selectedItem={KIND_ITEMS.find((i) => i.id === facets.kind)}
        onChange={({ selectedItem }) => selectedItem && onFacetsChange({ ...facets, kind: selectedItem.id })}
      />

      <Dropdown
        id="catalog-facet-governance"
        size="lg"
        type="inline"
        titleText="Governance"
        label={GOVERNANCE_ITEMS.find((i) => i.id === facets.governanceStatus)?.label ?? 'All statuses'}
        items={GOVERNANCE_ITEMS}
        itemToString={(item) => item?.label ?? ''}
        selectedItem={GOVERNANCE_ITEMS.find((i) => i.id === facets.governanceStatus)}
        onChange={({ selectedItem }) => selectedItem && onFacetsChange({ ...facets, governanceStatus: selectedItem.id })}
      />

      <Dropdown
        id="catalog-facet-tag"
        size="lg"
        type="inline"
        titleText="Tag"
        label={tagItems.find((i) => i.id === facets.tag)?.label ?? 'All tags'}
        items={tagItems}
        itemToString={(item) => item?.label ?? ''}
        selectedItem={tagItems.find((i) => i.id === facets.tag)}
        onChange={({ selectedItem }) => selectedItem && onFacetsChange({ ...facets, tag: selectedItem.id })}
      />

      <span className={styles.resultCount}>{resultCount.toLocaleString('en-US')} results</span>

      <div className={styles.viewModeToggle}>
        <IconButton kind="ghost" size="sm" label="Grid view" isSelected={viewMode === 'grid'} onClick={() => onViewModeChange('grid')}>
          <Grid size={16} />
        </IconButton>
        <IconButton kind="ghost" size="sm" label="List view" isSelected={viewMode === 'list'} onClick={() => onViewModeChange('list')}>
          <List size={16} />
        </IconButton>
      </div>
    </div>
  );
}
