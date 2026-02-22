// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/newobject/ActionsStep.tsx
// ═══════════════════════════════════════════════════════════════════
// Step 4: Generate action types — Create, Modify, Delete
// + Permission scope: Organization / Group / User
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback } from 'react';
import styles from '../modelmanager.module.css';
import type { ActionDef, ActionPermissions } from './CreateObjectWizard';

interface ActionsStepProps {
  actions: ActionDef[];
  onActionsChange: (val: ActionDef[]) => void;
  permissions: ActionPermissions;
  onPermissionsChange: (val: ActionPermissions) => void;
  objectName: string;
  showTip: boolean;
  onDismissTip: () => void;
}

const ACTION_META: Record<string, { icon: React.ReactNode; color: string; desc: string }> = {
  create: {
    color: '#2d72d2',
    desc: 'Set Primary Key',
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2" strokeLinecap="round">
        <circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="16" /><line x1="8" y1="12" x2="16" y2="12" />
      </svg>
    ),
  },
  modify: {
    color: '#d97706',
    desc: 'Modify properties of object instances',
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#d97706" strokeWidth="2" strokeLinecap="round">
        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
      </svg>
    ),
  },
  delete: {
    color: '#c23030',
    desc: 'Allows deleting object instances and all of their properties',
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#c23030" strokeWidth="2" strokeLinecap="round">
        <polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      </svg>
    ),
  },
};

const SCOPE_OPTIONS: { id: ActionPermissions['scope']; label: string; icon: React.ReactNode }[] = [
  {
    id: 'organization', label: 'Organization',
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><rect x="2" y="7" width="20" height="14" rx="2" ry="2" /><path d="M16 7V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v3" /><path d="M7 11h10M7 15h6" /></svg>,
  },
  {
    id: 'group', label: 'Group',
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg>,
  },
  {
    id: 'user', label: 'User',
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></svg>,
  },
];

export default function ActionsStep({
  actions, onActionsChange, permissions, onPermissionsChange,
  objectName, showTip, onDismissTip,
}: ActionsStepProps) {
  const toggleAction = useCallback((idx: number) => {
    const next = [...actions];
    next[idx] = { ...next[idx], enabled: !next[idx].enabled };
    onActionsChange(next);
  }, [actions, onActionsChange]);

  return (
    <>
      <div className={styles.wizStepLabel}>STEP 4</div>
      <h2 className={styles.wizStepTitle}>Generate action types</h2>

      {showTip && (
        <div className={styles.aiTip}>
          <svg className={styles.aiTipIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="12" cy="12" r="10" /><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" /><line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
          <div className={styles.aiTipContent}>
            <div className={styles.aiTipTitle}>Actions let you operate on your data</div>
            <div className={styles.aiTipText}>
              These are the operations people can perform on <strong>{objectName || 'this object'}</strong> records.
              Create and Delete are enabled by default. You can add Modify later.
            </div>
          </div>
          <button className={styles.aiTipDismiss} onClick={onDismissTip}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      )}

      {/* Select action types to generate */}
      <div className={styles.dsLabel}>Select action types to generate</div>
      <div className={styles.actionsGrid}>
        {actions.map((action, idx) => {
          const meta = ACTION_META[action.type];
          return (
            <label key={action.type} className={`${styles.actionRow} ${action.enabled ? styles.actionRowActive : ''}`}>
              <input
                type="checkbox"
                className={styles.propsCheckbox}
                checked={action.enabled}
                onChange={() => toggleAction(idx)}
              />
              <span className={styles.actionIcon}>{meta.icon}</span>
              <div className={styles.actionInfo}>
                <span className={styles.actionName}>
                  {action.type.charAt(0).toUpperCase() + action.type.slice(1)} {objectName || '…'}
                </span>
                <span className={styles.actionDesc}>{meta.desc}</span>
              </div>
            </label>
          );
        })}
      </div>

      {/* Permission scope */}
      <div className={styles.defFormGroup} style={{ marginTop: 24 }}>
        <label className={styles.defFormLabel}>Choose who can submit this action type</label>
        <div className={styles.scopeGrid}>
          {SCOPE_OPTIONS.map(opt => (
            <label
              key={opt.id}
              className={`${styles.scopeCard} ${permissions.scope === opt.id ? styles.scopeCardActive : ''}`}
            >
              <input
                type="radio"
                name="scope"
                checked={permissions.scope === opt.id}
                onChange={() => onPermissionsChange({ ...permissions, scope: opt.id })}
                style={{ display: 'none' }}
              />
              <span className={styles.scopeRadio}>
                {permissions.scope === opt.id && <span className={styles.scopeRadioDot} />}
              </span>
              {opt.icon}
              {opt.label}
            </label>
          ))}
        </div>
        <div className={styles.scopeInfo}>
          {permissions.scope === 'organization' && 'Everyone in this organization can submit'}
          {permissions.scope === 'group' && 'Only members of the selected group can submit'}
          {permissions.scope === 'user' && 'Only the selected user can submit'}
        </div>
      </div>
    </>
  );
}