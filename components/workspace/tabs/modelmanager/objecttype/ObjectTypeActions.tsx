// components/workspace/tabs/modelmanager/objecttype/ObjectTypeActions.tsx
'use client';

import React from 'react';
import styles from './objecttype.module.css';
import type { ActionData } from './ObjectTypeView';

interface Props {
  actions: ActionData[];
}

const ACTION_ICONS: Record<string, React.ReactNode> = {
  create: (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  ),
  modify: (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
    </svg>
  ),
  delete: (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </svg>
  ),
};

export default function ObjectTypeActions({ actions }: Props) {
  // Default actions if none defined
  const displayActions = actions.length > 0 ? actions : [
    { id: 'default_create', action_type: 'create', enabled: true },
    { id: 'default_modify', action_type: 'modify', enabled: true },
    { id: 'default_delete', action_type: 'delete', enabled: true },
  ];

  return (
    <div className={styles.section}>
      <div className={styles.sectionHeader}>
        <span className={styles.sectionTitle}>
          Action types
          <span className={styles.sectionCount}>{displayActions.length}</span>
        </span>
      </div>
      <div className={styles.sectionBody}>
        {displayActions.map(a => (
          <div key={a.id} className={styles.actionRow}>
            <span className={styles.actionName} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ color: '#8b949e' }}>
                {ACTION_ICONS[a.action_type] || null}
              </span>
              {a.action_type}
            </span>
            <span className={`${styles.actionBadge} ${a.enabled ? styles.actionEnabled : styles.actionDisabled}`}>
              {a.enabled ? 'Enabled' : 'Disabled'}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}