// components/workspace/tabs/modelmanager/objecttype/ObjectTypeOverview.tsx
// v3 — Adds clickable link types that open LinkTypeModal
'use client';

import React, { useState } from 'react';
import styles from './objecttype.module.css';
import type { ObjectTypeData, PropertyData, LinkTypeData } from './ObjectTypeView';
import LinkTypeModal from '../LinkTypeModal';

interface Props {
  objectType: ObjectTypeData;
  properties: PropertyData[];
  linkTypes: LinkTypeData[];
  objectCount: number;
  userId: string;
}

// ── Foundry 3D cube icon (matches ModelTab cards) ──
function FoundryCube({ color = '#2d72d2', size = 22 }: { color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
      <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
      <line x1="12" y1="22.08" x2="12" y2="12" />
    </svg>
  );
}

// ── SVG service icons (no emojis) ──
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
  // Default database icon
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#57606a" strokeWidth="1.8" strokeLinecap="round"><ellipse cx="12" cy="5" rx="9" ry="3" /><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3" /><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" /></svg>;
}

export default function ObjectTypeOverview({ objectType, properties, linkTypes, objectCount, userId }: Props) {
  const [selectedLinkType, setSelectedLinkType] = useState<LinkTypeData | null>(null);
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
        {/* Header — Foundry cube + type name */}
        <div className={styles.ovHeader}>
          <div
            className={styles.ovIcon}
            style={{ background: objectType.color || '#2d72d2' }}
          >
            <FoundryCube size={22} />
          </div>
          <div className={styles.ovHeaderText}>
            <h1 className={styles.ovName}>{objectType.name}</h1>
            <div className={styles.ovSubtitle}>
              Object type · {objectCount} object{objectCount !== 1 ? 's' : ''}
            </div>
          </div>
        </div>

        {/* Metadata */}
        <div className={styles.ovMeta}>
          <div className={styles.ovMetaRow}>
            <span className={styles.ovMetaLabel}>Plural name</span>
            <span className={styles.ovMetaValue}>
              {objectType.plural_name || `${objectType.name}s`}
            </span>
          </div>
          <div className={styles.ovMetaRow}>
            <span className={styles.ovMetaLabel}>Description</span>
            <span className={styles.ovMetaValue}>
              {objectType.description || (
                <span className={styles.ovMetaMuted}>No description</span>
              )}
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
              <code style={{
                fontFamily: "'SF Mono', 'Menlo', monospace",
                fontSize: 12,
                background: '#f0faf3',
                padding: '1px 5px',
                borderRadius: 3,
                color: '#1a7f37',
              }}>
                {objectType.primary_key_column || 'id'}
              </code>
            </span>
          </div>
          <div className={styles.ovMetaRow}>
            <span className={styles.ovMetaLabel}>Title column</span>
            <span className={styles.ovMetaValue}>
              <code style={{
                fontFamily: "'SF Mono', 'Menlo', monospace",
                fontSize: 12,
                background: '#fff8c5',
                padding: '1px 5px',
                borderRadius: 3,
                color: '#7d4e00',
              }}>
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
                  style={{ cursor: 'pointer' }}
                  title="Click to view details"
                >
                  <span className={styles.linkSource}>
                    {lt.source_type_name || 'Source'}
                  </span>
                  <span className={styles.linkArrow}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M5 12h14M12 5l7 7-7 7" /></svg>
                  </span>
                  <span className={styles.linkVerb}>{lt.name}</span>
                  <span className={styles.linkArrow}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M5 12h14M12 5l7 7-7 7" /></svg>
                  </span>
                  <span className={styles.linkTarget}>
                    {lt.target_type_name || 'Target'}
                  </span>
                  <span className={styles.linkCardinality}>
                    {cardinalityLabel(lt.cardinality)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* ── Sidebar ── */}
      <div className={styles.overviewSidebar}>
        {/* Status card */}
        <div className={styles.sideCard}>
          <div className={styles.sideCardHeader}>Status</div>
          <div className={styles.sideCardBody}>
            <div className={styles.sideRow}>
              <span className={styles.sideRowLabel}>Status</span>
              <span className={`${styles.statusBadge} ${statusClass}`}>
                {objectType.status || 'active'}
              </span>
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

        {/* Identity card */}
        <div className={styles.sideCard}>
          <div className={styles.sideCardHeader}>Identity</div>
          <div className={styles.sideCardBody}>
            <div className={styles.idRow}>
              <span className={styles.idLabel}>ID</span>
              <span className={styles.idValue} title={objectType.id}>
                {objectType.id}
              </span>
            </div>
            <div className={styles.idRow}>
              <span className={styles.idLabel}>Created</span>
              <span className={styles.idValue}>
                {new Date(objectType.created_at).toLocaleDateString('en-US', {
                  year: 'numeric', month: 'short', day: 'numeric',
                })}
              </span>
            </div>
            <div className={styles.idRow}>
              <span className={styles.idLabel}>Updated</span>
              <span className={styles.idValue}>
                {new Date(objectType.updated_at).toLocaleDateString('en-US', {
                  year: 'numeric', month: 'short', day: 'numeric',
                })}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Link Type Modal */}
      {selectedLinkType && (
        <LinkTypeModal
          linkType={{
            ...selectedLinkType,
            source_type_color: objectType.color,
            target_type_color: objectType.color,
          }}
          userId={userId}
          onClose={() => setSelectedLinkType(null)}
        />
      )}
    </div>
  );
}