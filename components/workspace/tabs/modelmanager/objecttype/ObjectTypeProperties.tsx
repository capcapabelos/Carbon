// components/workspace/tabs/modelmanager/objecttype/ObjectTypeProperties.tsx
'use client';

import React from 'react';
import styles from './objecttype.module.css';
import type { PropertyData } from './ObjectTypeView';

interface Props {
  properties: PropertyData[];
}

const TYPE_ICONS: Record<string, string> = {
  Text: 'Aa',
  Number: '#',
  Decimal: '1.2',
  Boolean: '◉',
  'Yes/No': '◉',
  Date: '📅',
  'Date & time': '📅',
  Email: '@',
  URL: '🔗',
  Data: '{}',
};

export default function ObjectTypeProperties({ properties }: Props) {
  return (
    <div className={styles.section}>
      <div className={styles.sectionHeader}>
        <span className={styles.sectionTitle}>
          Properties
          <span className={styles.sectionCount}>{properties.length}</span>
        </span>
        <div className={styles.sectionActions}>
          <button className={styles.sectionBtn}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
          </button>
        </div>
      </div>
      <div className={styles.sectionBody}>
        {properties.length === 0 ? (
          <div className={styles.sectionEmpty}>
            <div className={styles.sectionEmptyIcon}>
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#d0d7de" strokeWidth="1.5" strokeLinecap="round">
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <path d="M3 9h18M9 3v18" />
              </svg>
            </div>
            No properties defined
          </div>
        ) : (
          <table className={styles.propTable}>
            <thead>
              <tr>
                <th>Column</th>
                <th>Display name</th>
                <th>Type</th>
                <th>Role</th>
                <th>Searchable</th>
              </tr>
            </thead>
            <tbody>
              {properties.map(p => (
                <tr key={p.id}>
                  <td>
                    <span className={styles.propName}>{p.column_name}</span>
                  </td>
                  <td>{p.display_name}</td>
                  <td>
                    <span className={styles.propType}>
                      <span className={styles.propTypeIcon}>
                        {TYPE_ICONS[p.data_type] || '·'}
                      </span>
                      {p.data_type}
                    </span>
                  </td>
                  <td>
                    {p.role === 'primary' && (
                      <span className={`${styles.propRole} ${styles.propRolePrimary}`}>
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                          <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
                        </svg>
                        PK
                      </span>
                    )}
                    {p.role === 'title' && (
                      <span className={`${styles.propRole} ${styles.propRoleTitle}`}>
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                          <path d="M4 7V4h16v3M9 20h6M12 4v16" />
                        </svg>
                        Title
                      </span>
                    )}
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
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}