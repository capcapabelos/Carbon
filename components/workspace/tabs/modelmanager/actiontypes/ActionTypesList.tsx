// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/actiontypes/ActionTypesList.tsx
// Table listing of all action types (Node Ontology Manager style).
// Mirrors LinkTypesList layout; reuses linktypes.module.css.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useMemo } from 'react';
import s from '../linktypes/linktypes.module.css';
import { renderIconByName } from '../objecttype/IconColorPicker';
import type { ActionTypeRecord } from './types';

interface Props {
  actionTypes: ActionTypeRecord[];
  loading: boolean;
  onSelect: (id: string) => void;
  onNew: () => void;
}

const ACTION_ACCENT = 'var(--ws-text-secondary, #5c7080)';

export default function ActionTypesList({ actionTypes, loading, onSelect, onNew }: Props) {
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    if (!search.trim()) return actionTypes;
    const q = search.toLowerCase();
    return actionTypes.filter(a =>
      a.name.toLowerCase().includes(q) ||
      a.operation.toLowerCase().includes(q) ||
      a.target_object_type?.name?.toLowerCase().includes(q) ||
      a.target_link_type?.name?.toLowerCase().includes(q)
    );
  }, [actionTypes, search]);

  return (
    <div className={s.listContainer}>
      {/* Toolbar */}
      <div className={s.listToolbar}>
        <div className={s.listToolbarLeft}>
          <input type="checkbox" className={s.listCheckAll} />
          <span className={s.listTitle}>Action types</span>
          <span className={s.listCount}>{actionTypes.length}</span>
        </div>

        <div className={s.listToolbarRight}>
          <button className={s.listNewBtn} onClick={onNew}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="12" cy="12" r="10" /><path d="M12 8v8M8 12h8" />
            </svg>
            New action type
          </button>

          <button className={s.listIconBtn} title="Search" onClick={() => setSearch(search ? '' : ' ')}>
            {renderIconByName('search', 16, 'var(--ws-text-secondary, #57606a)')}
          </button>

          <button className={s.listIconBtn} title="Filter">
            {renderIconByName('filter', 16, 'var(--ws-text-secondary, #57606a)')}
          </button>
        </div>
      </div>

      {search !== '' && (
        <div className={s.listSearchBar}>
          <span className={s.listSearchIcon}>{renderIconByName('search', 14, 'var(--ws-text-tertiary, #8b949e)')}</span>
          <input
            className={s.listSearchInput}
            value={search.trim() === '' ? '' : search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Filter action types…"
            autoFocus
          />
          <button className={s.listSearchClear} onClick={() => setSearch('')}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      )}

      {/* Column header */}
      <div className={s.listColHeader}>
        <span className={s.listColName}>Name</span>
        <span className={s.listColStatus}>Status</span>
        <span className={s.listColGear}>{renderIconByName('settings', 14, 'var(--ws-text-tertiary, #8b949e)')}</span>
      </div>

      {/* Rows */}
      <div className={s.listBody}>
        {loading ? (
          <div className={s.listEmpty}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-tertiary)" strokeWidth="1.8" strokeLinecap="round" style={{ animation: 'spin 1s linear infinite' }}>
              <path d="M21 12a9 9 0 1 1-6.219-8.56" />
            </svg>
            <span>Loading action types…</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className={s.listEmpty}>
            <div style={{ opacity: 0.3, marginBottom: 8 }}>{renderIconByName('take-action', 40, 'var(--ws-text-quaternary, #d0d7de)')}</div>
            <span>{search.trim() ? 'No action types match your search.' : 'No action types defined yet.'}</span>
          </div>
        ) : (
          filtered.map(a => {
            const targetRef =
              a.kind === 'object' ? a.target_object_type :
              a.kind === 'link'   ? a.target_link_type   : null;

            return (
              <div key={a.id} className={s.listRow} onClick={() => onSelect(a.id)}>
                <div className={s.listRowCheck}>
                  <input type="checkbox" className={s.listCheck} onClick={e => e.stopPropagation()} />
                </div>

                <div className={s.listRowName}>
                  {/* Action name + icon */}
                  <span className={s.listRowSource}>
                    {renderIconByName(a.icon || 'take-action', 16, ACTION_ACCENT)}
                    <span className={s.listRowSourceText} style={{ color: ACTION_ACCENT }}>{a.name}</span>
                  </span>

                  {/* Arrow */}
                  <span className={s.listRowLinkIcon}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#8b949e" strokeWidth="2" strokeLinecap="round">
                      <line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" />
                    </svg>
                  </span>

                  {/* Target */}
                  {targetRef ? (
                    <span className={s.listRowTarget}>
                      {a.kind === 'object' && (
                        renderIconByName(
                          (a.target_object_type?.icon) || 'cube',
                          16,
                          (a.target_object_type?.color) || '#2d72d2',
                        )
                      )}
                      <span className={s.listRowTargetText}>{targetRef.name}</span>
                    </span>
                  ) : (
                    <span className={s.listRowTarget}>
                      <span className={s.listRowTargetText} style={{ color: 'var(--ws-text-tertiary)' }}>{a.operation}</span>
                    </span>
                  )}
                </div>

                <div className={s.listRowStatus}>
                  <span className={s.listStatusBadge} style={{
                    color: a.status === 'active' ? '#1A7F37' : a.status === 'draft' ? '#9A6700' : '#8b949e',
                  }}>
                    {renderIconByName(
                      a.status === 'active' ? 'tick-circle' : a.status === 'draft' ? 'lab-test' : 'disable',
                      12,
                      a.status === 'active' ? '#1A7F37' : a.status === 'draft' ? '#9A6700' : '#8b949e',
                    )}
                    <span>{a.status === 'active' ? 'Active' : a.status === 'draft' ? 'Draft' : 'Archived'}</span>
                  </span>
                </div>

                <div className={s.listRowGear}>
                  {renderIconByName('settings', 14, 'var(--ws-text-quaternary, #b1bac4)')}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
