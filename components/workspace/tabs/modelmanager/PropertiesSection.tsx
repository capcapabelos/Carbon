// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/PropertiesSection.tsx
// All properties across all object types — Foundry table style
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useCallback } from 'react';
import styles from './modelmanager.module.css';

interface Property {
  id: string;
  object_type_id: string;
  object_type_name: string;
  object_type_color: string;
  column_name: string;
  display_name: string;
  data_type: string;
  role: string | null;
  enabled: boolean;
  searchable: boolean;
  sort_order: number;
}

interface Props { userId: string; }

export default function PropertiesSection({ userId }: Props) {
  const [properties, setProperties] = useState<Property[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/model?userId=${userId}&scope=all_properties`);
      if (!res.ok) throw new Error('Failed');
      const data = await res.json();
      setProperties(data.properties || []);
    } catch (err) { console.error('[PropertiesSection]', err); }
    finally { setLoading(false); }
  }, [userId]);

  useEffect(() => { load(); }, [load]);

  const filtered = properties.filter(p => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return p.column_name.toLowerCase().includes(q) || p.display_name.toLowerCase().includes(q) || p.object_type_name.toLowerCase().includes(q);
  });

  // Group by object type
  const grouped = new Map<string, { name: string; color: string; props: Property[] }>();
  for (const p of filtered) {
    if (!grouped.has(p.object_type_id)) grouped.set(p.object_type_id, { name: p.object_type_name, color: p.object_type_color, props: [] });
    grouped.get(p.object_type_id)!.props.push(p);
  }

  if (loading) {
    return (
      <div className={styles.emptyState}>
        <div className={styles.emptyIcon}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" style={{ animation: 'spin 1s linear infinite' }}><path d="M21 12a9 9 0 1 1-6.219-8.56" /></svg>
        </div>
        <h3 className={styles.emptyTitle}>Loading properties…</h3>
      </div>
    );
  }

  if (filtered.length === 0 && !search) {
    return (
      <div className={styles.emptyState}>
        <div className={styles.emptyIcon}>
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" /></svg>
        </div>
        <h3 className={styles.emptyTitle}>No properties defined</h3>
        <p className={styles.emptyDesc}>Properties describe the attributes of object types. Create an object type first, then define its properties.</p>
      </div>
    );
  }

  return (
    <>
      {/* Toolbar */}
      <div className={styles.toolbar}>
        <div className={styles.toolbarSearch}>
          <svg className={styles.toolbarSearchIcon} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>
          <input className={styles.toolbarSearchInput} placeholder="Filter properties…" value={search} onChange={e => setSearch(e.target.value)} spellCheck={false} />
        </div>
        <div className={styles.toolbarSpacer} />
        <span style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', fontWeight: 500 }}>{filtered.length} propert{filtered.length !== 1 ? 'ies' : 'y'}</span>
      </div>

      {/* Table */}
      <div className={styles.tableContainer}>
        <div className={styles.tableWrap}>
          <div className={styles.tableHead} style={{ gridTemplateColumns: '200px 120px 100px 1fr 100px' }}>
            <span>Property</span><span>Type</span><span>Role</span><span>Backing column</span><span>Visibility</span>
          </div>

          {Array.from(grouped.entries()).map(([typeId, group]) => (
            <React.Fragment key={typeId}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 20px', background: 'var(--ws-bg-subtle)', borderBottom: '1px solid var(--ws-border)', fontSize: 12, fontWeight: 600, color: 'var(--ws-text-secondary)' }}>
                <span style={{ width: 10, height: 10, borderRadius: 3, background: group.color || '#2d72d2', flexShrink: 0 }} />
                {group.name}
                <span style={{ color: 'var(--ws-text-quaternary)', fontWeight: 400 }}>({group.props.length})</span>
              </div>
              {group.props.map(p => (
                <div key={p.id} className={styles.tableRow} style={{ gridTemplateColumns: '200px 120px 100px 1fr 100px', cursor: 'default' }}>
                  <div className={styles.tableCellName}>
                    <span style={{ fontWeight: 500, color: 'var(--ws-text)' }}>{p.display_name}</span>
                  </div>
                  <span><span className={styles.propsTypeBadge}>{p.data_type}</span></span>
                  <span>
                    {(p.role === 'primary' || p.role === 'both') && <span className={`${styles.propsRoleBadge} ${styles.propsRolePrimary}`}>PK</span>}
                    {(p.role === 'title' || p.role === 'both') && <span className={`${styles.propsRoleBadge} ${styles.propsRoleTitle}`}>Title</span>}
                    {!p.role && <span style={{ color: 'var(--ws-text-quaternary)' }}>—</span>}
                  </span>
                  <span className={styles.tableCellMono}>{p.column_name}</span>
                  <span>
                    {p.enabled
                      ? <span className={`${styles.tableCellBadge} ${styles.tableCellBadgeActive}`}>Visible</span>
                      : <span className={`${styles.tableCellBadge} ${styles.tableCellBadgeDraft}`}>Hidden</span>}
                  </span>
                </div>
              ))}
            </React.Fragment>
          ))}

          {search && filtered.length === 0 && (
            <div style={{ padding: '32px 20px', textAlign: 'center', fontSize: 13, color: 'var(--ws-text-tertiary)' }}>No properties match &ldquo;{search}&rdquo;</div>
          )}
        </div>
      </div>
    </>
  );
}