// components/workspace/tabs/modelmanager/objecttype/ObjectTypeProperties.tsx
'use client';

import React, { useState } from 'react';
import styles from './objecttype.module.css';
import type { ObjectTypeData, PropertyData } from './ObjectTypeView';
import { renderDataTypeIcon } from './IconColorPicker';
import ColumnMapping from './ColumnMapping';

type SubTab = 'properties' | 'column_mapping';

interface Props {
  properties: PropertyData[];
  objectType?: ObjectTypeData;
  userId?: string;
  onPropertiesChanged?: () => void;
  onSidebarToggle?: (open: boolean) => void;
}

const SOURCE_STYLES: Record<string, { bg: string; color: string; label: string }> = {
  dataset:    { bg: 'rgba(35,133,81,0.08)', color: '#238551', label: 'Dataset' },
  enrichment: { bg: 'rgba(45,114,210,0.08)', color: '#2d72d2', label: 'AI' },
  manual:     { bg: 'rgba(139,148,158,0.08)', color: 'var(--ws-text-tertiary, #8b949e)', label: 'Manual' },
  computed:   { bg: 'rgba(110,64,201,0.08)', color: '#6e40c9', label: 'Computed' },
};

export default function ObjectTypeProperties({ properties, objectType, userId, onPropertiesChanged, onSidebarToggle }: Props) {
  const [subTab, setSubTab] = useState<SubTab>('properties');

  // Only show column mapping sub-tab if we have objectType + userId (full context)
  const showColumnMapping = !!objectType && !!userId;

  return (
    <div className={styles.section}>
      {/* Header with sub-tabs */}
      <div className={styles.sectionHeader}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 0 }}>
          <button
            onClick={() => setSubTab('properties')}
            style={{
              padding: '6px 14px', fontSize: 13, fontWeight: subTab === 'properties' ? 600 : 400,
              color: subTab === 'properties' ? 'var(--ws-text, #24292f)' : 'var(--ws-text-tertiary, #8b949e)',
              background: 'transparent', border: 'none', cursor: 'pointer', fontFamily: 'inherit',
              borderBottom: subTab === 'properties' ? '2px solid #2d72d2' : '2px solid transparent',
              marginBottom: -1,
            }}
          >
            Properties
            <span className={styles.sectionCount}>{properties.length}</span>
          </button>
          {showColumnMapping && (
            <button
              onClick={() => setSubTab('column_mapping')}
              style={{
                padding: '6px 14px', fontSize: 13, fontWeight: subTab === 'column_mapping' ? 600 : 400,
                color: subTab === 'column_mapping' ? 'var(--ws-text, #24292f)' : 'var(--ws-text-tertiary, #8b949e)',
                background: 'transparent', border: 'none', cursor: 'pointer', fontFamily: 'inherit',
                borderBottom: subTab === 'column_mapping' ? '2px solid #2d72d2' : '2px solid transparent',
                marginBottom: -1,
              }}
            >
              Column mapping
            </button>
          )}
        </div>
        {subTab === 'properties' && (
          <div className={styles.sectionActions}>
            <button className={styles.sectionBtn}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
            </button>
          </div>
        )}
      </div>

      {/* Properties table */}
      {subTab === 'properties' && (
        <div className={styles.sectionBody}>
          {properties.length === 0 ? (
            <div className={styles.sectionEmpty}>
              <div className={styles.sectionEmptyIcon}>
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-quaternary, #d0d7de)" strokeWidth="1.5" strokeLinecap="round">
                  <rect x="3" y="3" width="18" height="18" rx="2" />
                  <path d="M3 9h18M9 3v18" />
                </svg>
              </div>
              No properties defined yet.
              <div style={{ fontSize: 12, marginTop: 4, color: 'var(--ws-text-tertiary, #8b949e)' }}>
                Link a dataset to auto-detect properties from its columns.
              </div>
            </div>
          ) : (
            <table className={styles.propTable}>
              <thead>
                <tr>
                  <th>Column</th>
                  <th>Display name</th>
                  <th>Type</th>
                  <th>Role</th>
                  <th>Source</th>
                  <th>Searchable</th>
                </tr>
              </thead>
              <tbody>
                {properties.map(p => {
                  const src = SOURCE_STYLES[p.source || 'dataset'] || SOURCE_STYLES.dataset;
                  return (
                    <tr key={p.id}>
                      <td>
                        <span className={styles.propName}>{p.column_name}</span>
                      </td>
                      <td>{p.display_name}</td>
                      <td>
                        <span className={styles.propType}>
                          <span className={styles.propTypeIcon}>
                            {renderDataTypeIcon(p.data_type, 14)}
                          </span>
                          {p.data_type}
                        </span>
                      </td>
                      <td>
                        {objectType?.primary_key_column === p.column_name && (
                          <span className={`${styles.propRole} ${styles.propRolePrimary}`}>
                            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                              <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
                            </svg>
                            PK
                          </span>
                        )}
                        {objectType?.title_column === p.column_name && (
                          <span className={`${styles.propRole} ${styles.propRoleTitle}`}>
                            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                              <path d="M4 7V4h16v3M9 20h6M12 4v16" />
                            </svg>
                            Title
                          </span>
                        )}
                      </td>
                      <td>
                        <span style={{
                          fontSize: 10, fontWeight: 600, padding: '1px 6px', borderRadius: 3,
                          background: src.bg, color: src.color,
                          textTransform: 'uppercase', letterSpacing: '0.03em',
                        }}>
                          {src.label}
                        </span>
                      </td>
                      <td>
                        <span className={styles.propSearchable}>
                          {p.searchable ? (
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#1a7f37" strokeWidth="2" strokeLinecap="round">
                              <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
                            </svg>
                          ) : '—'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Column mapping */}
      {subTab === 'column_mapping' && objectType && userId && (
        <ColumnMapping
          objectType={objectType}
          properties={properties}
          userId={userId}
          onPropertiesChanged={onPropertiesChanged}
          onSidebarToggle={onSidebarToggle}
        />
      )}
    </div>
  );
}
