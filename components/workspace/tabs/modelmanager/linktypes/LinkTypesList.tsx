// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/linktypes/LinkTypesList.tsx
// Table listing of all link types (Node Ontology Manager style)
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useMemo } from 'react';
import s from './linktypes.module.css';
import { renderIconByName } from '../objecttype/IconColorPicker';
import type { LinkTypeRecord } from './types';

interface Props {
  linkTypes: LinkTypeRecord[];
  loading: boolean;
  onSelect: (id: string) => void;
  onNew: () => void;
}

export default function LinkTypesList({ linkTypes, loading, onSelect, onNew }: Props) {
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    if (!search.trim()) return linkTypes;
    const q = search.toLowerCase();
    return linkTypes.filter(lt =>
      (lt.display_name || lt.name).toLowerCase().includes(q) ||
      lt.source_type_name?.toLowerCase().includes(q) ||
      lt.target_type_name?.toLowerCase().includes(q)
    );
  }, [linkTypes, search]);

  return (
    <div className={s.listContainer}>
      {/* ── Toolbar ── */}
      <div className={s.listToolbar}>
        <div className={s.listToolbarLeft}>
          <input type="checkbox" className={s.listCheckAll} />
          <span className={s.listTitle}>Link types</span>
          <span className={s.listCount}>{linkTypes.length}</span>
        </div>

        <div className={s.listToolbarRight}>
          <button className={s.listNewBtn} onClick={onNew}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="12" cy="12" r="10" /><path d="M12 8v8M8 12h8" />
            </svg>
            New link type
          </button>

          <button className={s.listIconBtn} title="Search" onClick={() => { /* toggle search */ }}>
            {renderIconByName('search', 16, 'var(--ws-text-secondary, #57606a)')}
          </button>

          <button className={s.listIconBtn} title="Filter">
            {renderIconByName('filter', 16, 'var(--ws-text-secondary, #57606a)')}
          </button>
        </div>
      </div>

      {/* ── Search bar (always visible for now) ── */}
      {search !== '' && (
        <div className={s.listSearchBar}>
          <span className={s.listSearchIcon}>{renderIconByName('search', 14, 'var(--ws-text-tertiary, #8b949e)')}</span>
          <input
            className={s.listSearchInput}
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Filter link types…"
            autoFocus
          />
          <button className={s.listSearchClear} onClick={() => setSearch('')}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      )}

      {/* ── Column header ── */}
      <div className={s.listColHeader}>
        <span className={s.listColName}>Name</span>
        <span className={s.listColStatus}>Status</span>
        <span className={s.listColGear}>{renderIconByName('settings', 14, 'var(--ws-text-tertiary, #8b949e)')}</span>
      </div>

      {/* ── Rows ── */}
      <div className={s.listBody}>
        {loading ? (
          <div className={s.listEmpty}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-tertiary)" strokeWidth="1.8" strokeLinecap="round" style={{ animation: 'spin 1s linear infinite' }}>
              <path d="M21 12a9 9 0 1 1-6.219-8.56" />
            </svg>
            <span>Loading link types…</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className={s.listEmpty}>
            <div style={{ opacity: 0.3, marginBottom: 8 }}>{renderIconByName('link', 40, 'var(--ws-text-quaternary, #d0d7de)')}</div>
            <span>{search ? 'No link types match your search.' : 'No link types defined yet.'}</span>
          </div>
        ) : (
          filtered.map(lt => (
            <div key={lt.id} className={s.listRow} onClick={() => onSelect(lt.id)}>
              <div className={s.listRowCheck}>
                <input type="checkbox" className={s.listCheck} onClick={e => e.stopPropagation()} />
              </div>

              <div className={s.listRowName}>
                {/* Source */}
                <span className={s.listRowSource}>
                  {renderIconByName(lt.source_type_icon || 'cube', 16, lt.source_type_color || '#2d72d2')}
                  <span className={s.listRowSourceText}>{lt.source_type_name || 'Source'}</span>
                </span>

                {/* Cardinality */}
                <span className={s.listRowLinkIcon} title={(lt.cardinality || 'one_to_many').replace(/_/g, ' ')}>
                  {renderIconByName((lt.cardinality || 'one_to_many').replace(/_/g, '-'), 16, '#8b949e')}
                </span>

                {/* Target */}
                <span className={s.listRowTarget}>
                  {renderIconByName(lt.target_type_icon || 'cube', 16, lt.target_type_color || '#2d72d2')}
                  <span className={s.listRowTargetText}>{lt.target_type_name || 'Target'}</span>
                </span>
              </div>

              <div className={s.listRowStatus}>
                <span className={s.listStatusBadge}>
                  {renderIconByName('book', 12, '#D4760A')}
                  <span>{lt.status === 'active' ? 'Active' : lt.status || 'Active'}</span>
                </span>
              </div>

              <div className={s.listRowGear}>
                {renderIconByName('settings', 14, 'var(--ws-text-quaternary, #b1bac4)')}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
