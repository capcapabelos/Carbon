// components/workspace/tabs/modelmanager/objecttype/ObjectsList.tsx — v6
//
// v6 — Unified with Object Explorer. The objects table is now the shared
// `ObjectResultsTable` (checkboxes, sticky header + sticky Title column,
// virtualized infinite scroll, favorites, all property columns, gear). This
// file is a thin wrapper: section header + search + the shared table.
//

'use client';

import React, { useState, useEffect, useRef } from 'react';
import styles from './objecttype.module.css';
import type { PropertyData } from './ObjectTypeView';
import { useDarkMode } from '@/context/DarkModeContext';
import { useExplorerTokens } from '@/components/workspace/tabs/objectexplorer/tokens';
import ObjectResultsTable from '@/components/workspace/tabs/objectexplorer/ObjectResultsTable';

interface Props {
  objectTypeId: string;
  objectTypeName: string;
  objectTypePluralName?: string | null;
  objectTypeColor?: string;
  objectTypeIcon?: string;
  properties: PropertyData[];
  userId: string;
  onCountChange?: (count: number) => void;
  onExtractComplete?: () => void;
  onSelectObject?: (obj: { id: string; name: string }) => void;
}

export default function ObjectsList({
  objectTypeId, objectTypeName, objectTypeColor, objectTypeIcon, properties,
  onCountChange, onSelectObject,
}: Props) {
  const { darkMode } = useDarkMode();
  const t = useExplorerTokens(darkMode);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [total, setTotal] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  // ── Debounce the search input ──
  useEffect(() => {
    const id = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(id);
  }, [search]);

  // Surface the live total to the parent (sidebar count, etc.).
  useEffect(() => { onCountChange?.(total); }, [total, onCountChange]);

  // `/` focuses the search, Esc clears it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const cols = properties
    .filter(p => p.enabled !== false)
    .map(p => ({
      id: p.id,
      column_name: p.column_name,
      display_name: p.display_name,
      data_type: (p as any).data_type || 'String',
    }));

  return (
    <div className={styles.section} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, borderRadius: 3 }}>
      <div className={styles.sectionHeader}>
        <span className={styles.sectionTitle}>
          {objectTypeName} objects
          <span className={styles.sectionCount}>{total > 0 ? total.toLocaleString() : ''}</span>
        </span>
      </div>

      <div className={styles.objectsToolbar}>
        <div className={styles.searchWrap}>
          <svg className={styles.searchIcon} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            ref={inputRef}
            className={styles.searchInput}
            value={search}
            onChange={e => setSearch(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape') { setSearch(''); e.currentTarget.blur(); } }}
            placeholder={`Search ${objectTypeName.toLowerCase()}…  (press / )`}
          />
          {search && (
            <button
              type="button"
              className={styles.searchClear}
              onClick={() => { setSearch(''); inputRef.current?.focus(); }}
              aria-label="Clear search"
            >×</button>
          )}
        </div>
      </div>

      <div style={{ flex: 1, position: 'relative', minHeight: 0 }}>
        <ObjectResultsTable
          t={t}
          objectTypeId={objectTypeId}
          icon={objectTypeIcon || 'cube'}
          color={objectTypeColor || '#2d72d2'}
          props={cols}
          search={debouncedSearch}
          onTotal={setTotal}
          onOpenObject={(id, name) => onSelectObject?.({ id, name })}
        />
      </div>
    </div>
  );
}
