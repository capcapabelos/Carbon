// ═══════════════════════════════════════════════════════════════════
// MetadataStep.tsx
// Name (auto-derived "{prefix} {ObjectTypeName}") + optional description.
// OT selection lives in Step 1 (delete) or Step 2 (other variants).
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useEffect, useCallback } from 'react';
import wz from '../modelmanager.module.css';
import s from './actionwizard.module.css';
import type { ActionTypeStep1Value, ObjectOperation, LinkOperation } from './ActionTypeStep';
import type { SelectedObjectType } from './mapping/types';

export interface ActionTypeMetadata {
  name: string;
  description: string;
}

/** Object names plumbed in for the link-action default name. */
export interface LinkObjectsInfo {
  sourceName: string | null;
  targetName: string | null;
}

interface Props {
  step1: ActionTypeStep1Value;
  metadata: ActionTypeMetadata;
  onChange: (m: ActionTypeMetadata) => void;
  /** Effective OT derived by the wizard: from the active mapping for non-delete, from step1 for delete. */
  effectiveOt: SelectedObjectType | null;
  /** Source/target object names — only used for link actions. */
  linkObjects?: LinkObjectsInfo;
  /** Owned by the wizard so the dirty flag survives MetadataStep remounts.
   *  Without it, navigating away and back resets the local "user typed"
   *  state and the auto-name would refuse to recompute, leaving stale
   *  prefixes (e.g. "Delete X" after switching from Create to Delete). */
  nameDirty?: boolean;
  onNameDirty?: () => void;
}

// Capitalised by design — every action's default name reads as a
// human sentence ("Create Customer", "Delete Order", "Modify Lead").
// `modify_or_create` collapses to "Modify" since the user-facing
// behaviour is still a write to an existing instance most of the time.
const PREFIX_BY_OP: Record<ObjectOperation, string> = {
  create:           'Create',
  modify:           'Modify',
  modify_or_create: 'Modify',
  delete:           'Delete',
};

const PREFIX_BY_LINK_OP: Record<LinkOperation, string> = {
  add_link:               'Create',
  delete_link:            'Delete',
  add_interface_link:     'Create',
  delete_interface_link:  'Delete',
};

function defaultName(
  step1: ActionTypeStep1Value,
  ot: SelectedObjectType | null,
  linkObjects?: LinkObjectsInfo,
): string {
  if (step1.kind === 'object') {
    if (!step1.objectOperation || !ot) return '';
    return `${PREFIX_BY_OP[step1.objectOperation]} ${ot.name}`;
  }
  if (step1.kind === 'link' && step1.linkOperation) {
    const prefix = PREFIX_BY_LINK_OP[step1.linkOperation];
    const src = linkObjects?.sourceName?.trim();
    const tgt = linkObjects?.targetName?.trim();
    if (src && tgt) return `${prefix} ${src} → ${tgt}`;
    if (src)        return `${prefix} link from ${src}`;
    return `${prefix} link`;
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

export default function MetadataStep({
  step1, metadata, onChange, effectiveOt, linkObjects,
  nameDirty = false, onNameDirty,
}: Props) {
  const isDelete = step1.kind === 'object' && step1.objectOperation === 'delete';
  const stepNumber = isDelete ? 2 : 3;

  // Auto-name derivation. Runs whenever the inputs that build the
  // default change. The `nameDirty` prop is owned by the wizard, so
  // it survives unmount/remount of this step — preventing the stale
  // prefix bug ("Delete X" lingering after switching to Create).
  useEffect(() => {
    if (nameDirty) return;
    const nextName = defaultName(step1, effectiveOt, linkObjects);
    if (nextName && nextName !== metadata.name) {
      onChange({ ...metadata, name: nextName });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    nameDirty,
    step1.kind,
    step1.objectOperation,
    step1.linkOperation,
    step1.connectorSelection?.action.id,
    effectiveOt?.id,
    linkObjects?.sourceName,
    linkObjects?.targetName,
  ]);

  const handleNameChange = useCallback((next: string) => {
    if (!nameDirty) onNameDirty?.();
    onChange({ ...metadata, name: next });
  }, [metadata, onChange, nameDirty, onNameDirty]);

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
          placeholder={defaultName(step1, effectiveOt, linkObjects)}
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
