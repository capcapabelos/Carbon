// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/SharedPropertiesSection.tsx
// Lists shared_property artifacts (project_files of type 'shared_property')
// across the workspace — Ontology Manager style. Reuses modelsection chrome.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import s from './modelsection.module.css';
import { renderIconByName, renderDataTypeIcon } from './objecttype/IconColorPicker';
import { RoleTooltip, formatTypeLabel } from './objecttype/PropertyRoleBadges';
import SharedPropertyPanel from './SharedPropertyPanel';

interface SharedProp {
  id: string;
  name: string;
  metadata: Record<string, any> | null;
}

interface Props {
  userId: string;
  onNew?: () => void;
  onCountChange?: (count: number) => void;
  /** Deep-link target — select this row (by project_files id) once it loads
   *  and open its sidebar. Used when a shared_property is opened from Files. */
  initialSelectedId?: string | null;
}

const VIS_META: Record<string, { label: string; icon: string }> = {
  normal: { label: 'Normal', icon: 'eye-on' },
  prominent: { label: 'Prominent', icon: 'star' },
  hidden: { label: 'Hidden', icon: 'eye-off' },
};

export default function SharedPropertiesSection({ userId, onNew, onCountChange, initialSelectedId }: Props) {
  const [items, setItems] = useState<SharedProp[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [selected, setSelected] = useState<SharedProp | null>(null);
  const consumedInitial = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/projects?scope=files_by_type&type=shared_property');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const list: SharedProp[] = data.files || [];
      setItems(list);
      onCountChange?.(list.length);
    } catch (err) {
      console.error('[SharedPropertiesSection] Load error:', err);
    } finally {
      setLoading(false);
    }
  }, [onCountChange]);

  useEffect(() => { load(); }, [load]);

  // Deep-link: once the list loads, select the targeted row (opening its
  // sidebar). One-shot per mount so the user can deselect afterwards; the
  // host remounts this section for a fresh target.
  useEffect(() => {
    if (consumedInitial.current || !initialSelectedId || items.length === 0) return;
    const match = items.find(i => i.id === initialSelectedId);
    if (match) { setSelected(match); consumedInitial.current = true; }
  }, [initialSelectedId, items]);

  const filtered = useMemo(() => {
    if (!search.trim()) return items;
    const q = search.toLowerCase();
    return items.filter(i => i.name.toLowerCase().includes(q));
  }, [items, search]);

  return (
    <div className={s.container}>
      {/* Toolbar */}
      <div className={s.toolbar}>
        <div className={s.toolbarLeft}>
          <input type="checkbox" className={s.checkAll} aria-label="Select all shared properties" />
          <span className={s.title}>Shared properties</span>
          <span className={s.count}>{filtered.length}</span>
        </div>
        <div className={s.toolbarRight}>
          <button className={s.newBtn} onClick={onNew}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="12" cy="12" r="10" /><path d="M12 8v8M8 12h8" />
            </svg>
            New shared property
          </button>
          <button className={s.iconBtn} title="Search" onClick={() => { setShowSearch(v => !v); if (showSearch) setSearch(''); }}>
            {renderIconByName('search', 16, 'var(--ws-text-secondary, #57606a)')}
          </button>
          <button className={s.iconBtn} title="Filter">
            {renderIconByName('filter', 16, 'var(--ws-text-secondary, #57606a)')}
          </button>
        </div>
      </div>

      {/* Search bar */}
      {showSearch && (
        <div className={s.searchBar}>
          <span className={s.searchIcon}>{renderIconByName('search', 14, 'var(--ws-text-tertiary, #8b949e)')}</span>
          <input
            className={s.searchInput}
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Filter shared properties…"
            autoFocus
          />
        </div>
      )}

      {/* Column header */}
      <div className={s.colHeader}>
        <span className={s.colName}>Name</span>
        <span className={s.colVisibility}>Visibility</span>
        <span className={s.colGear}>{renderIconByName('settings', 14, 'var(--ws-text-tertiary, #8b949e)')}</span>
      </div>

      {/* Body */}
      <div className={s.body}>
        {loading ? (
          <div className={s.loading}>Loading shared properties…</div>
        ) : filtered.length === 0 ? (
          <div className={s.empty}>
            <span className={s.emptyIcon}>{renderIconByName('search', 56, 'var(--ws-text-quaternary, #c4ccd4)')}</span>
            <span className={s.emptyText}>
              {search ? `No shared properties match “${search}”` : 'Could not find any shared properties'}
            </span>
          </div>
        ) : (
          filtered.map(sp => {
            const baseType = sp.metadata?.base_type || 'String';
            const vis = VIS_META[sp.metadata?.visibility as string] || VIS_META.normal;
            return (
              <div
                key={sp.id}
                className={s.row}
                style={{ cursor: 'pointer', background: selected?.id === sp.id ? 'rgba(45,114,210,0.06)' : undefined }}
                onClick={() => setSelected(sp)}
              >
                <span className={s.rowCheck}><input type="checkbox" className={s.check} aria-label={`Select ${sp.name}`} onClick={e => e.stopPropagation()} /></span>
                <span className={s.rowName}>
                  <RoleTooltip label={formatTypeLabel(baseType)}>
                    <span className={s.typeIcon}>{renderDataTypeIcon(baseType, 14)}</span>
                  </RoleTooltip>
                  <span className={s.sharedDot}>{renderIconByName('globe-network', 13, '#9179f2')}</span>
                  <span className={s.rowNameText}>{sp.name}</span>
                </span>
                <span className={s.rowVis}>
                  <span className={s.visPill}>
                    {renderIconByName(vis.icon, 13, '#2d72d2')}
                    {vis.label}
                  </span>
                </span>
                <span className={s.rowGear} />
              </div>
            );
          })
        )}
      </div>

      {selected && (
        <SharedPropertyPanel
          key={selected.id}
          property={selected}
          userId={userId}
          onClose={() => setSelected(null)}
          onSaved={load}
          onDeleted={() => { setSelected(null); load(); }}
        />
      )}
    </div>
  );
}
