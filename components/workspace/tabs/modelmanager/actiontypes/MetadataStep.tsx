// ═══════════════════════════════════════════════════════════════════
// MetadataStep.tsx
// Name (auto-derived "{prefix} {ObjectTypeName}") + optional description.
// OT selection lives in Step 1 (delete) or Step 2 (other variants).
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useEffect, useRef, useCallback } from 'react';
import wz from '../modelmanager.module.css';
import s from './actionwizard.module.css';
import type { ActionTypeStep1Value, ObjectOperation } from './ActionTypeStep';
import type { SelectedObjectType } from './mapping/types';

export interface ActionTypeMetadata {
  name: string;
  description: string;
}

interface Props {
  step1: ActionTypeStep1Value;
  metadata: ActionTypeMetadata;
  onChange: (m: ActionTypeMetadata) => void;
  /** Effective OT derived by the wizard: from the active mapping for non-delete, from step1 for delete. */
  effectiveOt: SelectedObjectType | null;
}

const PREFIX_BY_OP: Record<ObjectOperation, string> = {
  create: 'create',
  modify: 'modify',
  modify_or_create: 'upsert',
  delete: 'delete',
};

function defaultName(step1: ActionTypeStep1Value, ot: SelectedObjectType | null): string {
  if (step1.kind === 'object') {
    if (!step1.objectOperation || !ot) return '';
    return `${PREFIX_BY_OP[step1.objectOperation]} ${ot.name}`;
  }
  if (step1.kind === 'connector' && step1.connectorSelection) {
    const sel = step1.connectorSelection;
    const rawAction = (sel.action.operation || sel.action.displayName || '').trim();
    const service = sel.app.displayName;
    const otPart = ot ? ` ${ot.name}` : '';
    return `${rawAction} on ${service}${otPart}`.trim();
  }
  return '';
}

export default function MetadataStep({ step1, metadata, onChange, effectiveOt }: Props) {
  const isDelete = step1.kind === 'object' && step1.objectOperation === 'delete';
  const stepNumber = isDelete ? 2 : 3;

  const nameDirtyRef = useRef<boolean>(!!metadata.name);

  useEffect(() => {
    if (nameDirtyRef.current) return;
    const nextName = defaultName(step1, effectiveOt);
    if (nextName !== metadata.name) {
      onChange({ ...metadata, name: nextName });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step1.kind, step1.objectOperation, step1.connectorSelection?.action.id, effectiveOt?.id]);

  const handleNameChange = useCallback((next: string) => {
    nameDirtyRef.current = true;
    onChange({ ...metadata, name: next });
  }, [metadata, onChange]);

  const handleDescChange = useCallback((next: string) => {
    onChange({ ...metadata, description: next });
  }, [metadata, onChange]);

  return (
    <div>
      <div className={wz.wizStepLabel}>STEP {stepNumber}</div>
      <h2 className={wz.wizStepTitle}>Metadata</h2>
      <p className={wz.wizStepDesc}>Give this action a name and describe what it does.</p>

      <div className={s.formField}>
        <label className={s.formLabel}>Name</label>
        <input
          className={s.formInput}
          value={metadata.name}
          onChange={e => handleNameChange(e.target.value)}
          placeholder={defaultName(step1, effectiveOt)}
        />
      </div>

      <div className={s.formField}>
        <label className={s.formLabel}>
          Description
          <span className={s.formLabelHint}>(optional)</span>
        </label>
        <textarea
          className={`${s.formInput} ${s.formTextarea}`}
          value={metadata.description}
          onChange={e => handleDescChange(e.target.value)}
          placeholder="Describe what this action does…"
        />
      </div>
    </div>
  );
}
