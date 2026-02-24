// components/workspace/tabs/modelmanager/objecttype/ObjectTypeOverview.tsx
// v6 — Action Types as conversational interface
//
// v6 changes:
//   - Replaced old static actions section with ActionTypesChat component
//   - ActionTypesChat renders below Link Types as the core directive config
//   - All v5 features preserved (delete, edit, link type modal)
'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { toast } from 'sonner';
import styles from './objecttype.module.css';
import type { ObjectTypeData, PropertyData, LinkTypeData } from './ObjectTypeView';
import LinkTypeModal from '../LinkTypeModal';
import ActionTypesChat from './actiontypes/ActionTypesChat';

interface Props {
  objectType: ObjectTypeData;
  properties: PropertyData[];
  linkTypes: LinkTypeData[];
  objectCount: number;
  userId: string;
  onDeleted?: () => void;
  onEdit?: () => void;
}

function FoundryCube({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
      <polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" />
    </svg>
  );
}

function ServiceIcon({ service }: { service: string }) {
  const s = (service || '').toLowerCase();
  if (s === 'drive' || s === 'google_drive')
    return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#4285F4" strokeWidth="1.8"><path d="M12 2L2 19.5h7.5L12 14l2.5 5.5H22L12 2z" /></svg>;
  if (s === 'gmail')
    return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#EA4335" strokeWidth="1.8" strokeLinecap="round"><rect x="2" y="4" width="20" height="16" rx="2" /><path d="M22 4L12 13 2 4" /></svg>;
  if (s === 'notion')
    return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#000" strokeWidth="1.8" strokeLinecap="round"><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 7h8M8 11h6M8 15h4" /></svg>;
  if (s === 'slack')
    return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#E01E5A" strokeWidth="1.8" strokeLinecap="round"><path d="M14.5 2a1.5 1.5 0 011.5 1.5V7h-3V3.5A1.5 1.5 0 0114.5 2zM7 9.5A1.5 1.5 0 005.5 8H2v3h3.5A1.5 1.5 0 007 9.5z" /></svg>;
  if (s === 'shopify')
    return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#96BF48" strokeWidth="1.8" strokeLinecap="round"><path d="M15 4l-1 5h3l-5 11 1-6H10l5-10z" /></svg>;
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#57606a" strokeWidth="1.8" strokeLinecap="round"><ellipse cx="12" cy="5" rx="9" ry="3" /><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3" /><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" /></svg>;
}

export default function ObjectTypeOverview({ objectType, properties, linkTypes, objectCount, userId, onDeleted, onEdit }: Props) {
  const [selectedLinkType, setSelectedLinkType] = useState<LinkTypeData | null>(null);
  const [showActions, setShowActions] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const actionsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showActions) return;
    const handler = (e: MouseEvent) => {
      if (actionsRef.current && !actionsRef.current.contains(e.target as Node)) {
        setShowActions(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showActions]);

  const handleDelete = useCallback(async () => {
    setDeleting(true);
    try {
      try {
        await fetch(`/api/model/objects/links?userId=${userId}&objectTypeId=${objectType.id}&scope=pending`, { method: 'DELETE' });
      } catch { /* ignore */ }

      const res = await fetch(`/api/model?userId=${userId}&id=${objectType.id}`, { method: 'DELETE' });
      if (res.ok) {
        toast.success(`"${objectType.name}" deleted successfully`, {
          description: `${objectCount} object${objectCount !== 1 ? 's' : ''}, ${properties.length} properties, and ${linkTypes.length} link type${linkTypes.length !== 1 ? 's' : ''} removed.`,
        });
        onDeleted?.();
      } else {
        const err = await res.json().catch(() => ({}));
        toast.error('Failed to delete', { description: err.error || 'Unknown error' });
      }
    } catch {
      toast.error('Failed to delete object type');
    } finally {
      setDeleting(false);
      setShowDeleteConfirm(false);
      setShowActions(false);
    }
  }, [userId, objectType.id, objectType.name, objectCount, properties.length, linkTypes.length, onDeleted]);

  const statusClass = objectType.status === 'active' ? styles.statusActive
    : objectType.status === 'archived' ? styles.statusArchived
    : styles.statusExperimental;

  const cardinalityLabel = (c: string) => {
    switch (c) {
      case 'one_to_one': return '1 : 1';
      case 'one_to_many': return '1 : N';
      case 'many_to_one': return 'N : 1';
      case 'many_to_many': return 'N : N';
      default: return c;
    }
  };

  return (
    <div className={styles.overviewGrid}>
      {/* ── Main column ── */}
      <div className={styles.overviewMain}>
        {/* Header */}
        <div className={styles.ovHeader}>
          <div className={styles.ovIcon} style={{ background: objectType.color || '#2d72d2' }}>
            <FoundryCube size={22} />
          </div>
          <div className={styles.ovHeaderText}>
            <h1 className={styles.ovName}>{objectType.name}</h1>
            <div className={styles.ovSubtitle}>
              Object type · {objectCount} object{objectCount !== 1 ? 's' : ''}
            </div>
          </div>

          <div ref={actionsRef} style={{ position: 'relative', marginLeft: 'auto' }}>
            <button
              onClick={() => setShowActions(v => !v)}
              style={{
                display: 'flex', alignItems: 'center', gap: 6,
                padding: '6px 14px', borderRadius: 4,
                border: '1px solid #dce0e5',
                background: showActions ? '#f0f0f0' : '#fff',
                color: '#1c2127', fontSize: 13, fontWeight: 500,
                cursor: 'pointer', fontFamily: 'inherit',
              }}
            >
              Actions
              <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M4 6l4 4 4-4" />
              </svg>
            </button>

            {showActions && (
              <div style={{
                position: 'absolute', top: '100%', right: 0, marginTop: 4,
                width: 220, borderRadius: 6,
                background: '#fff', border: '1px solid #dce0e5',
                boxShadow: '0 4px 16px rgba(0,0,0,0.12)',
                zIndex: 100, overflow: 'hidden',
              }}>
                <button
                  onClick={() => { setShowActions(false); onEdit?.(); }}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10,
                    width: '100%', padding: '10px 14px', border: 'none',
                    background: 'transparent', color: '#1c2127',
                    fontSize: 13, cursor: 'pointer', fontFamily: 'inherit',
                    textAlign: 'left',
                  }}
                  onMouseEnter={e => (e.currentTarget.style.background = '#f5f7fa')}
                  onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                  </svg>
                  Edit object view
                  <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="#8a9ba8" strokeWidth="1.5" style={{ marginLeft: 'auto' }}>
                    <path d="M5 3l6 5-6 5" />
                  </svg>
                </button>
                <div style={{ height: 1, background: '#eff1f3', margin: '4px 0' }} />
                <button
                  onClick={() => { setShowActions(false); setShowDeleteConfirm(true); }}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10,
                    width: '100%', padding: '10px 14px', border: 'none',
                    background: 'transparent', color: '#c23030',
                    fontSize: 13, cursor: 'pointer', fontFamily: 'inherit',
                    textAlign: 'left',
                  }}
                  onMouseEnter={e => (e.currentTarget.style.background = '#fff5f5')}
                  onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#c23030" strokeWidth="1.8" strokeLinecap="round">
                    <polyline points="3 6 5 6 21 6" />
                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                  </svg>
                  Delete
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Metadata */}
        <div className={styles.ovMeta}>
          <div className={styles.ovMetaRow}>
            <span className={styles.ovMetaLabel}>Plural name</span>
            <span className={styles.ovMetaValue}>{objectType.plural_name || `${objectType.name}s`}</span>
          </div>
          <div className={styles.ovMetaRow}>
            <span className={styles.ovMetaLabel}>Description</span>
            <span className={styles.ovMetaValue}>
              {objectType.description || <span className={styles.ovMetaMuted}>No description</span>}
            </span>
          </div>
          {objectType.dataset_name && (
            <div className={styles.ovMetaRow}>
              <span className={styles.ovMetaLabel}>Source dataset</span>
              <span className={styles.ovMetaValue} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <ServiceIcon service={objectType.source_service || ''} />
                {objectType.dataset_name}
              </span>
            </div>
          )}
          <div className={styles.ovMetaRow}>
            <span className={styles.ovMetaLabel}>Primary key</span>
            <span className={styles.ovMetaValue}>
              <code style={{ fontFamily: "'SF Mono', 'Menlo', monospace", fontSize: 12, background: '#f0faf3', padding: '1px 5px', borderRadius: 3, color: '#1a7f37' }}>
                {objectType.primary_key_column || 'id'}
              </code>
            </span>
          </div>
          <div className={styles.ovMetaRow}>
            <span className={styles.ovMetaLabel}>Title column</span>
            <span className={styles.ovMetaValue}>
              <code style={{ fontFamily: "'SF Mono', 'Menlo', monospace", fontSize: 12, background: '#fff8c5', padding: '1px 5px', borderRadius: 3, color: '#7d4e00' }}>
                {objectType.title_column || 'name'}
              </code>
            </span>
          </div>
        </div>

        {/* Link Types */}
        {linkTypes.length > 0 && (
          <div className={styles.section}>
            <div className={styles.sectionHeader}>
              <span className={styles.sectionTitle}>
                Link types
                <span className={styles.sectionCount}>{linkTypes.length}</span>
              </span>
            </div>
            <div className={styles.sectionBody}>
              {linkTypes.map(lt => (
                <div key={lt.id} className={styles.linkRow}
                  onClick={() => setSelectedLinkType(lt)}
                  style={{ cursor: 'pointer' }} title="Click to view details">
                  <span className={styles.linkSource}>{lt.source_type_name || 'Source'}</span>
                  <span className={styles.linkArrow}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M5 12h14M12 5l7 7-7 7" /></svg>
                  </span>
                  <span className={styles.linkVerb}>{lt.name}</span>
                  <span className={styles.linkArrow}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M5 12h14M12 5l7 7-7 7" /></svg>
                  </span>
                  <span className={styles.linkTarget}>{lt.target_type_name || 'Target'}</span>
                  <span className={styles.linkCardinality}>{cardinalityLabel(lt.cardinality)}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ═══ ACTION TYPES — Conversational Interface ═══ */}
        <ActionTypesChat
          objectTypeId={objectType.id}
          objectTypeName={objectType.name}
          objectTypeDescription={objectType.description || ''}
          objectCount={objectCount}
          propertyCount={properties.length}
          linkTypeCount={linkTypes.length}
          userId={userId}
          color={objectType.color || '#2d72d2'}
        />
      </div>

      {/* ── Sidebar ── */}
      <div className={styles.overviewSidebar}>
        <div className={styles.sideCard}>
          <div className={styles.sideCardHeader}>Status</div>
          <div className={styles.sideCardBody}>
            <div className={styles.sideRow}>
              <span className={styles.sideRowLabel}>Status</span>
              <span className={`${styles.statusBadge} ${statusClass}`}>{objectType.status || 'active'}</span>
            </div>
            <div className={styles.sideRow}>
              <span className={styles.sideRowLabel}>Properties</span>
              <span className={styles.sideRowValue}>{properties.length}</span>
            </div>
            <div className={styles.sideRow}>
              <span className={styles.sideRowLabel}>Objects</span>
              <span className={styles.sideRowValue}>{objectCount}</span>
            </div>
            <div className={styles.sideRow}>
              <span className={styles.sideRowLabel}>Link types</span>
              <span className={styles.sideRowValue}>{linkTypes.length}</span>
            </div>
          </div>
        </div>

        <div className={styles.sideCard}>
          <div className={styles.sideCardHeader}>Identity</div>
          <div className={styles.sideCardBody}>
            <div className={styles.idRow}>
              <span className={styles.idLabel}>ID</span>
              <span className={styles.idValue} title={objectType.id}>{objectType.id}</span>
            </div>
            <div className={styles.idRow}>
              <span className={styles.idLabel}>Created</span>
              <span className={styles.idValue}>{new Date(objectType.created_at).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}</span>
            </div>
            <div className={styles.idRow}>
              <span className={styles.idLabel}>Updated</span>
              <span className={styles.idValue}>{new Date(objectType.updated_at).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}</span>
            </div>
          </div>
        </div>
      </div>

      {/* ── Delete confirmation ── */}
      {showDeleteConfirm && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 9999,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: 'rgba(0,0,0,0.4)',
        }} onClick={e => { if (e.target === e.currentTarget) setShowDeleteConfirm(false); }}>
          <div style={{
            width: 420, borderRadius: 10, background: '#fff',
            boxShadow: '0 8px 32px rgba(0,0,0,0.2)', overflow: 'hidden',
          }}>
            <div style={{
              padding: '16px 20px', borderBottom: '1px solid #eff1f3',
              display: 'flex', alignItems: 'center', gap: 10,
            }}>
              <div style={{
                width: 32, height: 32, borderRadius: 8,
                background: '#fff5f5', display: 'flex',
                alignItems: 'center', justifyContent: 'center',
              }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#c23030" strokeWidth="2" strokeLinecap="round">
                  <polyline points="3 6 5 6 21 6" />
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                </svg>
              </div>
              <span style={{ fontSize: 15, fontWeight: 600, color: '#1c2127' }}>
                Delete {objectType.name}?
              </span>
            </div>

            <div style={{ padding: '16px 20px' }}>
              <p style={{ fontSize: 13, color: '#5c7080', lineHeight: 1.6, margin: 0 }}>
                This will permanently delete <strong>{objectType.name}</strong> and everything associated with it:
              </p>
              <ul style={{ fontSize: 13, color: '#5c7080', lineHeight: 1.8, margin: '12px 0', paddingLeft: 20 }}>
                <li><strong>{objectCount}</strong> object{objectCount !== 1 ? 's' : ''}</li>
                <li><strong>{properties.length}</strong> propert{properties.length !== 1 ? 'ies' : 'y'}</li>
                <li><strong>{linkTypes.length}</strong> link type{linkTypes.length !== 1 ? 's' : ''} and relationships</li>
                <li>All action type directives and project file references</li>
              </ul>
              <div style={{
                padding: '10px 12px', borderRadius: 6,
                background: '#fff5f5', border: '1px solid #fecdd3',
                fontSize: 12, color: '#9b1c1c', fontWeight: 500,
              }}>
                This action cannot be undone.
              </div>
            </div>

            <div style={{
              padding: '12px 20px', borderTop: '1px solid #eff1f3',
              display: 'flex', justifyContent: 'flex-end', gap: 8,
            }}>
              <button onClick={() => setShowDeleteConfirm(false)} style={{
                padding: '8px 16px', borderRadius: 6,
                border: '1px solid #dce0e5', background: '#fff',
                color: '#1c2127', fontSize: 13, fontWeight: 500,
                cursor: 'pointer', fontFamily: 'inherit',
              }}>Cancel</button>
              <button onClick={handleDelete} disabled={deleting} style={{
                padding: '8px 16px', borderRadius: 6,
                border: 'none', background: '#c23030',
                color: '#fff', fontSize: 13, fontWeight: 600,
                cursor: deleting ? 'not-allowed' : 'pointer',
                fontFamily: 'inherit', opacity: deleting ? 0.7 : 1,
              }}>{deleting ? 'Deleting...' : `Delete ${objectType.name}`}</button>
            </div>
          </div>
        </div>
      )}

      {selectedLinkType && (
        <LinkTypeModal
          linkType={{ ...selectedLinkType, source_type_color: objectType.color, target_type_color: objectType.color }}
          userId={userId}
          onClose={() => setSelectedLinkType(null)}
        />
      )}
    </div>
  );
}