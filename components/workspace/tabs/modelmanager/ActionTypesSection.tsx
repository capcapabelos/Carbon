// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/ActionTypesSection.tsx
// All action types across the ontology — Foundry table style
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useCallback } from 'react';
import styles from './modelmanager.module.css';

interface ActionType {
  id: string;
  object_type_id: string;
  object_type_name: string;
  object_type_color: string;
  action_type: string;
  enabled: boolean;
  permissions: Record<string, any> | null;
  created_at: string;
}

interface Props { userId: string; }

export default function ActionTypesSection({ userId }: Props) {
  const [actions, setActions] = useState<ActionType[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/model?userId=${userId}&scope=all_action_types`);
      if (!res.ok) throw new Error('Failed');
      const data = await res.json();
      setActions(data.actionTypes || []);
    } catch (err) { console.error('[ActionTypesSection]', err); }
    finally { setLoading(false); }
  }, [userId]);

  useEffect(() => { load(); }, [load]);

  const toggleAction = async (actionId: string, currentEnabled: boolean) => {
    try {
      await fetch('/api/model', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, id: actionId, resource: 'action_type', enabled: !currentEnabled }),
      });
      setActions(prev => prev.map(a => a.id === actionId ? { ...a, enabled: !currentEnabled } : a));
    } catch (err) { console.error('[ActionTypesSection] Toggle error:', err); }
  };

  const filtered = actions.filter(a => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return a.action_type.toLowerCase().includes(q) || a.object_type_name.toLowerCase().includes(q);
  });

  if (loading) {
    return (
      <div className={styles.emptyState}>
        <div className={styles.emptyIcon}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" style={{ animation: 'spin 1s linear infinite' }}><path d="M21 12a9 9 0 1 1-6.219-8.56" /></svg>
        </div>
        <h3 className={styles.emptyTitle}>Loading action types…</h3>
      </div>
    );
  }

  if (filtered.length === 0 && !search) {
    return (
      <div className={styles.emptyState}>
        <div className={styles.emptyIcon}>
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" /></svg>
        </div>
        <h3 className={styles.emptyTitle}>No action types defined</h3>
        <p className={styles.emptyDesc}>Action types define operations that can be performed on objects, such as &ldquo;Approve order&rdquo; or &ldquo;Send notification&rdquo;.</p>
      </div>
    );
  }

  return (
    <>
      {/* Toolbar */}
      <div className={styles.toolbar}>
        <div className={styles.toolbarSearch}>
          <svg className={styles.toolbarSearchIcon} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>
          <input className={styles.toolbarSearchInput} placeholder="Filter action types…" value={search} onChange={e => setSearch(e.target.value)} spellCheck={false} />
        </div>
        <div className={styles.toolbarSpacer} />
        <span style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', fontWeight: 500 }}>{filtered.length} action type{filtered.length !== 1 ? 's' : ''}</span>
      </div>

      {/* Table */}
      <div className={styles.tableContainer}>
        <div className={styles.tableWrap}>
          <div className={styles.tableHead} style={{ gridTemplateColumns: '40px 160px 1fr 100px 80px' }}>
            <span></span><span>Action</span><span>Object type</span><span>Status</span><span>Toggle</span>
          </div>

          {filtered.map(a => (
            <div key={a.id} className={styles.tableRow} style={{ gridTemplateColumns: '40px 160px 1fr 100px 80px', cursor: 'default' }}>
              {/* Icon */}
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ws-text-tertiary)' }}>
                {a.action_type === 'create' && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>}
                {a.action_type === 'modify' && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" /></svg>}
                {a.action_type === 'delete' && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></svg>}
                {a.action_type === 'search' && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>}
                {!['create', 'modify', 'delete', 'search'].includes(a.action_type) && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" /></svg>}
              </span>

              {/* Action name */}
              <span style={{ fontWeight: 500, color: 'var(--ws-text)', textTransform: 'capitalize' as const }}>{a.action_type}</span>

              {/* Object type */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                <span style={{ width: 8, height: 8, borderRadius: 2, background: a.object_type_color || '#2d72d2', flexShrink: 0 }} />
                <span style={{ color: 'var(--ws-text-secondary)' }}>{a.object_type_name}</span>
              </div>

              {/* Status badge */}
              <span>
                {a.enabled
                  ? <span className={`${styles.tableCellBadge} ${styles.tableCellBadgeActive}`}>Enabled</span>
                  : <span className={`${styles.tableCellBadge} ${styles.tableCellBadgeDraft}`}>Disabled</span>}
              </span>

              {/* Toggle switch */}
              <span style={{ display: 'flex', alignItems: 'center' }}>
                <button
                  onClick={() => toggleAction(a.id, a.enabled)}
                  style={{
                    width: 36, height: 20, borderRadius: 10, border: 'none', cursor: 'pointer',
                    background: a.enabled ? '#238551' : 'var(--ws-border-strong)',
                    position: 'relative', transition: 'background 0.15s',
                  }}
                  title={a.enabled ? 'Disable' : 'Enable'}
                >
                  <span style={{
                    position: 'absolute', top: 2, left: a.enabled ? 18 : 2,
                    width: 16, height: 16, borderRadius: '50%', background: '#fff',
                    transition: 'left 0.15s', boxShadow: '0 1px 3px rgba(0,0,0,0.15)',
                  }} />
                </button>
              </span>
            </div>
          ))}

          {search && filtered.length === 0 && (
            <div style={{ padding: '32px 20px', textAlign: 'center', fontSize: 13, color: 'var(--ws-text-tertiary)' }}>No action types match &ldquo;{search}&rdquo;</div>
          )}
        </div>
      </div>
    </>
  );
}