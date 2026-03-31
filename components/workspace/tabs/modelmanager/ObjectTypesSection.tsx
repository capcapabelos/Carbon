// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/ObjectTypesSection.tsx
// Lists all object types with real data, archive/restore, drilldown
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { resolveColor, isCamoColor } from './objecttype/IconColorPicker';
import styles from './modelmanager.module.css';

// ═══════════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════════

interface ObjectType {
  id: string;
  name: string;
  plural_name: string;
  description: string;
  color: string;
  status: string;
  property_count: number;
  link_count: number;
  object_count: number;
  source_service?: string;
  dataset_name?: string;
  created_at: string;
  updated_at: string;
}

interface Props {
  userId: string;
  onSelect: (id: string) => void;
  onRefresh: () => void;
}

// ═══════════════════════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════════════════════

export default function ObjectTypesSection({ userId, onSelect, onRefresh }: Props) {
  const [types, setTypes] = useState<ObjectType[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // ── Load ──
  const loadTypes = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/model?userId=${userId}&includeArchived=${showArchived}`);
      if (!res.ok) throw new Error('Failed to load');
      const data = await res.json();
      setTypes(data.objectTypes || []);
    } catch (err) {
      console.error('[ObjectTypesSection]', err);
    } finally {
      setLoading(false);
    }
  }, [userId, showArchived]);

  useEffect(() => { loadTypes(); }, [loadTypes]);

  // ── Close context menu on outside click ──
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setContextMenu(null);
      }
    };
    if (contextMenu) document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [contextMenu]);

  // ── Filter ──
  const filtered = types.filter(t => {
    if (!showArchived && t.status === 'archived') return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return t.name.toLowerCase().includes(q) || t.description?.toLowerCase().includes(q);
    }
    return true;
  });

  // ── Archive / Restore ──
  const handleArchive = async (id: string) => {
    try {
      await fetch('/api/model', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, id, resource: 'object_type', status: 'archived' }),
      });
      setTypes(prev => prev.map(t => t.id === id ? { ...t, status: 'archived' } : t));
      onRefresh();
    } catch (err) {
      console.error('[ObjectTypesSection] Archive error:', err);
    }
    setContextMenu(null);
  };

  const handleRestore = async (id: string) => {
    try {
      await fetch('/api/model', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, id, resource: 'object_type', status: 'active' }),
      });
      setTypes(prev => prev.map(t => t.id === id ? { ...t, status: 'active' } : t));
      onRefresh();
    } catch (err) {
      console.error('[ObjectTypesSection] Restore error:', err);
    }
    setContextMenu(null);
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Permanently delete this object type and all its objects?')) return;
    try {
      await fetch(`/api/model?userId=${userId}&id=${id}&resource=object_type`, { method: 'DELETE' });
      setTypes(prev => prev.filter(t => t.id !== id));
      onRefresh();
    } catch (err) {
      console.error('[ObjectTypesSection] Delete error:', err);
    }
    setContextMenu(null);
  };

  // ── Status badge ──
  const statusBadge = (status: string) => {
    const cls = status === 'active' ? styles.omBadgeActive
      : status === 'archived' ? styles.omBadgeArchived
      : styles.omBadgeExperimental;
    return <span className={`${styles.omBadge} ${cls}`}>{status}</span>;
  };

  return (
    <>
      {/* Header */}
      <div className={styles.omSectionHeader}>
        <div className={styles.omSectionTitleRow}>
          <h2 className={styles.omSectionTitle}>Object types</h2>
          <span className={styles.omSectionCount}>{filtered.length}</span>
        </div>
        <div className={styles.omSectionActions}>
          <div className={styles.omSearchWrapSmall}>
            <svg className={styles.omSearchIcon} width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              className={styles.omSearchInputSmall}
              placeholder="Filter object types…"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
          <label className={styles.omToggle}>
            <input
              type="checkbox"
              checked={showArchived}
              onChange={e => setShowArchived(e.target.checked)}
            />
            <span>Show archived</span>
          </label>
        </div>
      </div>

      {/* Table */}
      <div className={styles.omTableWrap}>
        {loading ? (
          <div className={styles.omEmpty}>
            <div className={styles.omSpinner} />
          </div>
        ) : filtered.length === 0 ? (
          <div className={styles.omEmpty}>
            <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="#d0d7de" strokeWidth="1.2" strokeLinecap="round">
              <rect x="3" y="3" width="7" height="7" rx="1.5" />
              <rect x="14" y="3" width="7" height="7" rx="1.5" />
              <rect x="3" y="14" width="7" height="7" rx="1.5" />
              <rect x="14" y="14" width="7" height="7" rx="1.5" />
            </svg>
            <span style={{ marginTop: 8, color: '#8b949e', fontSize: 13 }}>
              {search ? 'No object types match your filter' : 'No object types created yet'}
            </span>
          </div>
        ) : (
          <table className={styles.omTable}>
            <thead>
              <tr>
                <th style={{ width: 32 }}></th>
                <th>Name</th>
                <th>Status</th>
                <th>Properties</th>
                <th>Links</th>
                <th>Objects</th>
                <th>Source</th>
                <th style={{ width: 36 }}></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(ot => (
                <tr
                  key={ot.id}
                  className={ot.status === 'archived' ? styles.omRowArchived : ''}
                  onClick={() => ot.status !== 'archived' && onSelect(ot.id)}
                >
                  <td>
                    <div
                      className={styles.omColorDot}
                      style={{ background: resolveColor(ot.color || '#2d72d2') }}
                    />
                  </td>
                  <td>
                    <div className={styles.omNameCell}>
                      <span className={styles.omNameText}>{ot.name}</span>
                      {ot.description && (
                        <span className={styles.omNameSub}>{ot.description}</span>
                      )}
                    </div>
                  </td>
                  <td>{statusBadge(ot.status)}</td>
                  <td className={styles.omCellNum}>{ot.property_count || 0}</td>
                  <td className={styles.omCellNum}>{ot.link_count || 0}</td>
                  <td className={styles.omCellNum}>{ot.object_count || 0}</td>
                  <td>
                    {ot.dataset_name ? (
                      <span className={styles.omSourceBadge}>
                        {ot.source_service === 'drive' ? '📄' :
                         ot.source_service === 'gmail' ? '✉️' :
                         ot.source_service === 'shopify' ? '🛒' : '📊'}{' '}
                        {ot.dataset_name}
                      </span>
                    ) : (
                      <span className={styles.omMuted}>—</span>
                    )}
                  </td>
                  <td>
                    <button
                      className={styles.omDotsBtn}
                      onClick={(e) => {
                        e.stopPropagation();
                        setContextMenu(contextMenu?.id === ot.id ? null : {
                          id: ot.id,
                          x: e.clientX,
                          y: e.clientY,
                        });
                      }}
                    >
                      ⋯
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Context menu */}
      {contextMenu && (
        <div
          ref={menuRef}
          className={styles.omContextMenu}
          style={{ top: contextMenu.y, left: contextMenu.x }}
        >
          {types.find(t => t.id === contextMenu.id)?.status === 'archived' ? (
            <>
              <button onClick={() => handleRestore(contextMenu.id)}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <polyline points="1 4 1 10 7 10" /><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
                </svg>
                Restore
              </button>
              <button className={styles.omCtxDanger} onClick={() => handleDelete(contextMenu.id)}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                </svg>
                Delete permanently
              </button>
            </>
          ) : (
            <>
              <button onClick={() => { onSelect(contextMenu.id); setContextMenu(null); }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" />
                </svg>
                View details
              </button>
              <button onClick={() => handleArchive(contextMenu.id)}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <polyline points="21 8 21 21 3 21 3 8" /><rect x="1" y="3" width="22" height="5" /><line x1="10" y1="12" x2="14" y2="12" />
                </svg>
                Archive
              </button>
              <button className={styles.omCtxDanger} onClick={() => handleDelete(contextMenu.id)}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                </svg>
                Delete
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
}