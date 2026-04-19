// components/workspace/tabs/modelmanager/objecttype/ObjectTypeActionTypes.tsx
// Summary panel showing action types targeting this object type.
// Sits next to ObjectTypeProperties in the Overview tab.
'use client';

import React, { useEffect, useState, useMemo } from 'react';
import styles from './objecttype.module.css';
import { renderIconByName } from './IconColorPicker';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import type { ActionTypeRecord } from '../actiontypes/types';

interface Props {
  objectTypeId: string;
  objectTypeName: string;
}

const KIND_LABEL: Record<string, string> = {
  object:       'Object',
  link:         'Link',
  connector:    'Connector',
  function:     'Function',
  webhook:      'Webhook',
  interface:    'Interface',
  notification: 'Notification',
};

const OPERATION_LABEL: Record<string, string> = {
  create:             'Create',
  modify:             'Modify',
  modify_or_create:   'Upsert',
  delete:             'Delete',
  add_link:           'Add link',
  delete_link:        'Delete link',
  add_interface_link: 'Add interface link',
};

function statusTone(status: string): { color: string; bg: string; label: string } {
  switch (status) {
    case 'active':   return { label: 'Active',   color: '#1a7f37', bg: 'rgba(26,127,55,0.1)' };
    case 'draft':    return { label: 'Draft',    color: '#9a6700', bg: 'rgba(154,103,0,0.1)' };
    case 'archived': return { label: 'Archived', color: '#8a9ba8', bg: 'rgba(139,148,158,0.12)' };
    default:         return { label: status,     color: '#8a9ba8', bg: 'rgba(139,148,158,0.12)' };
  }
}

export default function ObjectTypeActionTypes({ objectTypeId, objectTypeName }: Props) {
  const ws = useWorkspace();
  const [items, setItems] = useState<ActionTypeRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetch(`/api/actiontypes?objectTypeId=${objectTypeId}`)
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (cancelled) return;
        setItems(Array.isArray(data?.actionTypes) ? data.actionTypes : []);
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [objectTypeId]);

  const sorted = useMemo(() => {
    return [...items].sort((a, b) => a.name.localeCompare(b.name));
  }, [items]);

  const openActionType = (id: string, label: string) => {
    ws.navigateTo({
      type: 'model',
      label,
      deepState: { actionTypeId: id },
    });
  };

  return (
    <div className={styles.section} style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* Header */}
      <div className={styles.sectionHeader}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{
            padding: '6px 14px', fontSize: 13, fontWeight: 600,
            color: 'var(--ws-text, #24292f)',
            borderBottom: '2px solid #2d72d2',
            marginBottom: -1,
          }}>
            Action types
            <span className={styles.sectionCount}>{items.length}</span>
          </span>
        </div>
      </div>

      {/* Body */}
      <div className={styles.sectionBody} style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
        {loading ? (
          <div className={styles.sectionEmpty} style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)' }}>
              Loading…
            </div>
          </div>
        ) : sorted.length === 0 ? (
          <div className={styles.sectionEmpty} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
            <div className={styles.sectionEmptyIconOutlined}>
              {renderIconByName('take-action', 72, '#8b8b96')}
            </div>
            <div style={{ whiteSpace: 'nowrap' }}>
              No action types target <strong>{objectTypeName}</strong> yet.
            </div>
          </div>
        ) : (
          <ul className={styles.scrollList} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {sorted.map(a => {
              const tone = statusTone(a.status);
              const kind = KIND_LABEL[a.kind] || a.kind;
              const operation = OPERATION_LABEL[a.operation] || a.operation;
              return (
                <li key={a.id} style={{ borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.04))' }}>
                  <button
                    type="button"
                    onClick={() => openActionType(a.id, a.name)}
                    aria-label={`Open action type ${a.name}`}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr auto auto',
                      alignItems: 'center',
                      gap: 10,
                      width: '100%',
                      padding: '10px 14px',
                      border: 'none',
                      background: 'transparent',
                      textAlign: 'left',
                      fontFamily: 'inherit',
                      cursor: 'pointer',
                      transition: 'background 0.12s ease',
                      outline: 'none',
                    }}
                    onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-hover, rgba(0,0,0,0.03))')}
                    onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                    onFocus={e => (e.currentTarget.style.background = 'var(--ws-bg-hover, rgba(0,0,0,0.03))')}
                    onBlur={e => (e.currentTarget.style.background = 'transparent')}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      <span style={{ display: 'inline-flex', flexShrink: 0 }}>
                        {renderIconByName(a.icon || 'take-action', 14, 'var(--ws-text-secondary, #5c7080)')}
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div style={{
                          fontSize: 13, fontWeight: 500, color: 'var(--ws-text, #24292f)',
                          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        }}>
                          {a.name}
                        </div>
                        <div style={{
                          fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', marginTop: 1,
                          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        }}>
                          {kind} · {operation}
                        </div>
                      </div>
                    </div>
                    <span style={{
                      fontSize: 10, fontWeight: 600, padding: '2px 7px', borderRadius: 3,
                      color: tone.color, background: tone.bg, flexShrink: 0,
                      textTransform: 'capitalize',
                    }}>
                      {tone.label}
                    </span>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-quaternary, #b1bac4)" strokeWidth="2" strokeLinecap="round" style={{ flexShrink: 0 }}>
                      <polyline points="9 18 15 12 9 6" />
                    </svg>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
