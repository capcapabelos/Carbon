// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/actiontypes/ActionTypeStep.tsx
// Step 1 of Create Action Type wizard — choose kind + operation.
// Three categories: Object | Link | Connector
// ═══════════════════════════════════════════════════════════════════
'use client';

import React from 'react';
import wz from '../modelmanager.module.css';
import s from './actionwizard.module.css';
import ObjectTypeSelector from './ObjectTypeSelector';
import ConnectorPicker, { type ConnectorSelection } from './ConnectorPicker';
import { renderIconByName } from '../objecttype/IconColorPicker';
import type { SelectedObjectType } from './mapping/types';

// ============================================================================
// TYPES
// ============================================================================

export type ActionKind = 'object' | 'link' | 'connector';
export type ObjectOperation = 'create' | 'modify' | 'modify_or_create' | 'delete';
export type LinkOperation = 'add_link' | 'delete_link' | 'add_interface_link' | 'delete_interface_link';

export interface ActionTypeStep1Value {
  kind: ActionKind;
  objectOperation: ObjectOperation | null;
  linkOperation: LinkOperation | null;
  /** Target OT chosen inline when objectOperation === 'delete'. */
  deleteObjectType: SelectedObjectType | null;
  connectorSelection: ConnectorSelection | null;
}

interface Props {
  value: ActionTypeStep1Value;
  onChange: (v: ActionTypeStep1Value) => void;
}

// ============================================================================
// ACTION OPTIONS
// ============================================================================

interface ObjectOptionDef {
  id: ObjectOperation;
  title: string;
  desc: string;
  icon: React.ReactNode;
}

interface LinkOptionDef {
  id: LinkOperation;
  title: string;
  desc: string;
  icon: React.ReactNode;
}

function Icon({ children }: { children: React.ReactNode }) {
  return <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 18, height: 18 }}>{children}</span>;
}

const OBJECT_OPS: ObjectOptionDef[] = [
  {
    id: 'create',
    title: 'Create object',
    desc: 'Configure an action type that adds a new object instance',
    icon: <Icon>{renderIconByName('cube-add', 16, 'currentColor')}</Icon>,
  },
  {
    id: 'modify',
    title: 'Modify object(s)',
    desc: 'Configure an action type that edits existing object instances.',
    icon: <Icon>{renderIconByName('cube-edit', 16, 'currentColor')}</Icon>,
  },
  {
    id: 'modify_or_create',
    title: 'Modify or create object',
    desc: 'Modify an existing instance, otherwise create a new instance.',
    icon: <Icon>{renderIconByName('refresh', 16, 'currentColor')}</Icon>,
  },
  {
    id: 'delete',
    title: 'Delete object(s)',
    desc: 'Configure an action type that removes existing object instances.',
    icon: <Icon>{renderIconByName('cube-remove', 16, 'currentColor')}</Icon>,
  },
];

const LINK_OPS: LinkOptionDef[] = [
  {
    id: 'add_link',
    title: 'Add link',
    desc: 'Create a new link between two objects',
    icon: <Icon><svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><circle cx="3.5" cy="8" r="1.5"/><circle cx="12.5" cy="5.5" r="1.5"/><path d="M4.7 7.3l6.6-1.5v1L4.9 8.3z"/><path d="M12 10.5h1v1.5h1.5v1H13V14.5h-1V13h-1.5v-1H12z"/></svg></Icon>,
  },
  {
    id: 'delete_link',
    title: 'Delete link',
    desc: 'Remove an existing link between objects',
    icon: <Icon><svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><circle cx="3.5" cy="8" r="1.5"/><circle cx="12.5" cy="5.5" r="1.5"/><path d="M4.7 7.3l6.6-1.5v1L4.9 8.3z"/><path d="m10.7 12.2 1.4-1.4 1.4 1.4.7-.7-1.4-1.4 1.4-1.4-.7-.7-1.4 1.4-1.4-1.4-.7.7 1.4 1.4-1.4 1.4z"/></svg></Icon>,
  },
  {
    id: 'add_interface_link',
    title: 'Add interface link',
    desc: 'Create a link between interface objects',
    icon: <Icon><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="3.5" cy="8" r="2"/><circle cx="12.5" cy="5.5" r="2"/><path d="M5.5 7.3 10.5 6"/><path d="M12 10.5V14M10.5 12.25H13.5" strokeLinecap="round"/></svg></Icon>,
  },
  {
    id: 'delete_interface_link',
    title: 'Delete interface link',
    desc: 'Remove a link between interface objects',
    icon: <Icon><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3"><circle cx="3.5" cy="8" r="2"/><circle cx="12.5" cy="5.5" r="2"/><path d="M5.5 7.3 10.5 6"/><path d="m10.7 12.2 2.6-2.6M10.7 9.6l2.6 2.6" strokeLinecap="round"/></svg></Icon>,
  },
];

const TABS: { id: ActionKind; label: string }[] = [
  { id: 'object', label: 'Object' },
  { id: 'link', label: 'Link' },
  { id: 'connector', label: 'Connector' },
];

// ============================================================================
// COMPONENT
// ============================================================================

export default function ActionTypeStep({ value, onChange }: Props) {
  const setKind = (kind: ActionKind) => onChange({ ...value, kind });
  const setObjectOp = (op: ObjectOperation) => onChange({ ...value, objectOperation: op });
  const setLinkOp = (op: LinkOperation) => onChange({ ...value, linkOperation: op });
  const setDeleteOt = (ot: SelectedObjectType | null) => onChange({ ...value, deleteObjectType: ot });
  const setConnector = (sel: ConnectorSelection) => onChange({ ...value, connectorSelection: sel });

  return (
    <div>
      <div className={wz.wizStepLabel}>STEP 1</div>
      <h2 className={wz.wizStepTitle}>Select an action type you want to configure</h2>
      <p className={wz.wizStepDesc}>Enable users to make changes to the ontology by configuring actions they can execute.</p>

      {/* Tabs */}
      <div className={s.tabs}>
        {TABS.map(t => (
          <button
            key={t.id}
            type="button"
            className={[s.tab, value.kind === t.id ? s.tabActive : ''].filter(Boolean).join(' ')}
            onClick={() => setKind(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Object tab */}
      {value.kind === 'object' && (
        <>
          <div className={s.sectionLabel}>Object actions</div>
          <div className={s.cardGroup}>
            {OBJECT_OPS.map(op => {
              const selected = value.objectOperation === op.id;
              return (
                <div
                  key={op.id}
                  className={[s.card, selected ? s.cardSelected : ''].join(' ')}
                  onClick={() => setObjectOp(op.id)}
                >
                  <span className={[s.cardRadio, selected ? s.cardRadioSelected : ''].join(' ')} />
                  <span className={s.cardIcon}>{op.icon}</span>
                  <div className={s.cardBody}>
                    <div className={s.cardTitle}>{op.title}</div>
                    <div className={s.cardDesc}>{op.desc}</div>
                  </div>
                </div>
              );
            })}
          </div>

          {value.objectOperation === 'delete' && (
            <>
              <div className={s.sectionLabel} style={{ marginTop: 20 }}>Object type</div>
              <ObjectTypeSelector value={value.deleteObjectType} onChange={setDeleteOt} />
            </>
          )}
        </>
      )}

      {/* Link tab */}
      {value.kind === 'link' && (
        <>
          <div className={s.sectionLabel}>Link actions</div>
          <div className={s.cardGroup}>
            {LINK_OPS.map(op => {
              const selected = value.linkOperation === op.id;
              return (
                <div
                  key={op.id}
                  className={[s.card, selected ? s.cardSelected : ''].join(' ')}
                  onClick={() => setLinkOp(op.id)}
                >
                  <span className={[s.cardRadio, selected ? s.cardRadioSelected : ''].join(' ')} />
                  <span className={s.cardIcon}>{op.icon}</span>
                  <div className={s.cardBody}>
                    <div className={s.cardTitle}>{op.title}</div>
                    <div className={s.cardDesc}>{op.desc}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Connector tab */}
      {value.kind === 'connector' && (
        <div style={{ height: 'calc(100% - 140px)', minHeight: 320 }}>
          <ConnectorPicker onSelect={setConnector} />
        </div>
      )}
    </div>
  );
}
