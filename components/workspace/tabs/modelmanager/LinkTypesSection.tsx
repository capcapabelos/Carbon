// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/LinkTypesSection.tsx
// All link types — Palantir Foundry Ontology Manager style
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useCallback } from 'react';
import styles from './modelmanager.module.css';

interface LinkType {
  id: string;
  name: string;
  display_name: string;
  description: string;
  cardinality: string;
  source_type_id: string;
  target_type_id: string;
  source_type_name: string;
  target_type_name: string;
  source_type_color: string;
  target_type_color: string;
  link_count: number;
  created_at: string;
}

interface Props { userId: string; }

const cardinalityLabel = (c: string) => {
  switch (c) {
    case 'one_to_one': return '1 : 1';
    case 'one_to_many': return '1 : N';
    case 'many_to_one': return 'N : 1';
    case 'many_to_many': return 'N : N';
    default: return c;
  }
};

export default function LinkTypesSection({ userId }: Props) {
  const [links, setLinks] = useState<LinkType[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [showSearch, setShowSearch] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/model?userId=${userId}&scope=all_link_types`);
      if (!res.ok) throw new Error('Failed');
      const data = await res.json();
      setLinks(data.linkTypes || []);
    } catch (err) { console.error('[LinkTypesSection]', err); }
    finally { setLoading(false); }
  }, [userId]);

  useEffect(() => { load(); }, [load]);

  const filtered = links.filter(l => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return l.name.toLowerCase().includes(q)
      || l.display_name.toLowerCase().includes(q)
      || l.source_type_name.toLowerCase().includes(q)
      || l.target_type_name.toLowerCase().includes(q);
  });

  return (
    <div className={styles.omContainer}>
      {/* ── Header bar (matches Foundry: checkbox + title + count + actions) ── */}
      <div className={styles.omHeader}>
        <div className={styles.omHeaderLeft}>
          <span className={styles.omHeaderCheckbox}>
            <span className={styles.omCheckbox} />
          </span>
          <h2 className={styles.omHeaderTitle}>Link types</h2>
          <span className={styles.omHeaderCount}>{filtered.length}</span>
        </div>
        <div className={styles.omHeaderActions}>
          <button className={styles.omHeaderNewBtn}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="16" /><line x1="8" y1="12" x2="16" y2="12" />
            </svg>
            New link type
          </button>
          <button
            className={`${styles.omHeaderIconBtn} ${showSearch ? styles.omHeaderIconBtnActive : ''}`}
            onClick={() => setShowSearch(!showSearch)}
            title="Search"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
          </button>
          <button className={styles.omHeaderIconBtn} title="Filter">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
            </svg>
          </button>
        </div>
      </div>

      {/* ── Inline search (toggled) ── */}
      {showSearch && (
        <div className={styles.omInlineSearch}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            className={styles.omInlineSearchInput}
            placeholder="Filter link types…"
            value={search}
            onChange={e => setSearch(e.target.value)}
            autoFocus
            spellCheck={false}
          />
          {search && (
            <button className={styles.omInlineSearchClear} onClick={() => setSearch('')}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          )}
        </div>
      )}

      {/* ── Column headers ── */}
      <div className={styles.omColHeaders}>
        <div className={styles.omColHeaderName}>Name</div>
        <div className={styles.omColHeaderSource}>Source → Target</div>
        <div className={styles.omColHeaderCardinality}>Cardinality</div>
        <div className={styles.omColHeaderStatus}>Status</div>
        <div className={styles.omColHeaderGear}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
        </div>
      </div>

      {/* ── Table body ── */}
      <div className={styles.omTableBody}>
        {loading ? (
          <div className={styles.omEmptyState}>
            <div className={styles.omSpinner} />
            <span className={styles.omEmptyTitle}>Loading link types…</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className={styles.omEmptyState}>
            <svg className={styles.omEmptyIcon} width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round">
              <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <span className={styles.omEmptyTitle}>
              {search ? `No link types match "${search}"` : 'Could not find any link types'}
            </span>
            {!search && (
              <span className={styles.omEmptySubtext}>
                There might be more items on the server
              </span>
            )}
          </div>
        ) : (
          filtered.map(lt => (
            <div key={lt.id} className={styles.omRow}>
              <div className={styles.omRowName}>
                <span className={styles.omCheckbox} />
                <div className={styles.omRowNameInner}>
                  <span className={styles.omRowNameText}>{lt.display_name || lt.name}</span>
                  {lt.description && <span className={styles.omRowNameSub}>{lt.description}</span>}
                </div>
              </div>
              <div className={styles.omRowSource}>
                <span className={styles.omLinkNode}>
                  <span className={styles.omColorDot} style={{ background: lt.source_type_color || '#2d72d2' }} />
                  {lt.source_type_name}
                </span>
                <span className={styles.omLinkArrow}>→</span>
                <code className={styles.omLinkVerb}>{lt.name}</code>
                <span className={styles.omLinkArrow}>→</span>
                <span className={styles.omLinkNode}>
                  <span className={styles.omColorDot} style={{ background: lt.target_type_color || '#2d72d2' }} />
                  {lt.target_type_name}
                </span>
              </div>
              <div className={styles.omRowCardinality}>
                <code className={styles.omCode}>{cardinalityLabel(lt.cardinality)}</code>
              </div>
              <div className={styles.omRowStatus}>
                <span className={styles.omBadgeActive}>Active</span>
              </div>
              <div className={styles.omRowGear} />
            </div>
          ))
        )}
      </div>
    </div>
  );
}