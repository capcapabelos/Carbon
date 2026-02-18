// components/workspace/tabs/modelmanager/objecttype/ObjectDetail.tsx
'use client';

import React, { useState, useEffect } from 'react';
import styles from './objecttype.module.css';
import type { PropertyData, ObjectData } from './ObjectTypeView';

interface LinkItem {
  id: string;
  direction: 'out' | 'in';
  linkTypeName: string;
  relatedName: string;
  relatedId: string;
  confidence: number;
}

interface Props {
  object: ObjectData;
  objectTypeName: string;
  objectTypeColor: string;
  properties: PropertyData[];
  userId: string;
  onClose: () => void;
  onDelete?: (id: string) => void;
}

export default function ObjectDetail({
  object,
  objectTypeName,
  objectTypeColor,
  properties,
  userId,
  onClose,
  onDelete,
}: Props) {
  const [links, setLinks] = useState<LinkItem[]>([]);
  const [linksLoading, setLinksLoading] = useState(true);

  // ── Load links ──
  useEffect(() => {
    loadLinks();
  }, [object.id]);

  async function loadLinks() {
    setLinksLoading(true);
    try {
      const res = await fetch(`/api/model/objects/links?objectId=${object.id}&userId=${userId}`);
      if (!res.ok) return;
      const data = await res.json();

      const mapped: LinkItem[] = (data.links || []).map((l: any) => {
        const isSource = l.source_object_id === object.id;
        return {
          id: l.id,
          direction: isSource ? 'out' as const : 'in' as const,
          linkTypeName: l.link_type?.display_name || l.link_type?.name || '—',
          relatedName: isSource
            ? l.target_object?.name || '—'
            : l.source_object?.name || '—',
          relatedId: isSource
            ? l.target_object?.id || ''
            : l.source_object?.id || '',
          confidence: l.confidence || 0,
        };
      });

      setLinks(mapped);
    } catch (err) {
      console.error('[ObjectDetail] Failed to load links:', err);
    } finally {
      setLinksLoading(false);
    }
  }

  // ── Helpers ──
  const displayProperties = properties.filter(p => p.role !== 'primary');

  const getValue = (columnName: string) => {
    const val = object.properties?.[columnName];
    if (val == null || val === '') return null;
    if (Array.isArray(val)) return val.join(', ');
    if (typeof val === 'object') return JSON.stringify(val, null, 2);
    return String(val);
  };

  const handleDelete = () => {
    if (!onDelete) return;
    const confirmed = window.confirm(`Delete "${object.name}"? This will archive the object.`);
    if (confirmed) onDelete(object.id);
  };

  return (
    <div className={styles.detailBackdrop} onClick={onClose}>
      <div className={styles.detailPanel} onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className={styles.detailHeader}>
          <div className={styles.detailHeaderLeft}>
            <div className={styles.detailIcon} style={{ background: objectTypeColor }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
              </svg>
            </div>
            <div>
              <div className={styles.detailName}>{object.name}</div>
              <div style={{ fontSize: 11, color: '#8b949e', marginTop: 1 }}>
                {objectTypeName} · {object.primary_key}
              </div>
            </div>
          </div>
          <button className={styles.detailCloseBtn} onClick={onClose}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <div className={styles.detailBody}>
          {/* Properties */}
          <div className={styles.section}>
            <div className={styles.sectionHeader}>
              <span className={styles.sectionTitle}>Properties</span>
            </div>
            <div className={styles.sectionBody}>
              <div className={styles.detailPropGrid}>
                {displayProperties.map(p => {
                  const val = getValue(p.column_name);
                  return (
                    <div key={p.id} className={styles.detailPropRow}>
                      <span className={styles.detailPropLabel}>{p.display_name}</span>
                      <span className={styles.detailPropValue}>
                        {val || <span className={styles.detailPropEmpty}>—</span>}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Links */}
          <div className={styles.section}>
            <div className={styles.sectionHeader}>
              <span className={styles.sectionTitle}>
                Relationships
                <span className={styles.sectionCount}>{links.length}</span>
              </span>
            </div>
            <div className={styles.sectionBody}>
              {linksLoading ? (
                <div className={styles.sectionEmpty}>
                  <div className={styles.spinner} style={{ width: 18, height: 18, borderWidth: 2 }} />
                </div>
              ) : links.length === 0 ? (
                <div className={styles.detailLinksEmpty}>
                  No relationships found
                </div>
              ) : (
                links.map(l => (
                  <div key={l.id} className={styles.detailLinkItem}>
                    <span className={styles.detailLinkDir}>
                      {l.direction === 'out' ? '→' : '←'}
                    </span>
                    <span className={styles.detailLinkName}>
                      {l.relatedName}
                    </span>
                    <span className={styles.detailLinkType}>
                      {l.linkTypeName}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className={styles.detailFooter}>
          <div className={styles.detailFooterMeta}>
            <span>Created: {new Date(object.created_at).toLocaleDateString()}</span>
            <span>Source: {object.created_by} · Confidence: {Math.round(object.confidence * 100)}%</span>
          </div>
          <div className={styles.detailActions}>
            {onDelete && (
              <button className={styles.detailDeleteBtn} onClick={handleDelete}>
                Archive
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}