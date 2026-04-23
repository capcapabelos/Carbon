// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/actiontypes/CreateActionTypeWizard.tsx
// Wizard de creación de Action Types.
// Steps: Action type · Mapping · Metadata · Submission criteria · Save location
// Delete action: skips Mapping.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import styles from '../modelmanager.module.css';
import s from './actionwizard.module.css';
import { renderIconByName } from '../objecttype';
import ActionTypeStep, {
  type ActionTypeStep1Value,
} from './ActionTypeStep';
import MappingStep from './mapping/MappingStep';
import MetadataStep, { type ActionTypeMetadata } from './MetadataStep';
import SubmissionCriteriaStep, { type SubmissionCriteria } from './SubmissionCriteriaStep';
import SaveLocationStep, { type SaveLocation } from './SaveLocationStep';
import type { CreateObjectMappingValue, ModifyObjectMappingValue, SelectedObjectType } from './mapping/types';
import type { ConnectorMappingValue } from './templates/types';

// ============================================================================
// TYPES
// ============================================================================

export type {
  ActionKind,
  ObjectOperation,
  LinkOperation,
  ActionTypeStep1Value,
} from './ActionTypeStep';
export type { ActionTypeMetadata } from './MetadataStep';
export type { SubmissionCriteria, SubmissionMode, WorkspaceRole, SubmittableRole } from './SubmissionCriteriaStep';
export type { SaveLocation } from './SaveLocationStep';

export interface ActionTypeConfig {
  step1: ActionTypeStep1Value;
  mapping: {
    createObject: CreateObjectMappingValue;
    modifyObject: ModifyObjectMappingValue;
    connector: ConnectorMappingValue;
  };
  metadata: ActionTypeMetadata;
  submission: SubmissionCriteria;
  saveLocation: SaveLocation | null;
}

interface CreateActionTypeWizardProps {
  onClose: () => void;
  onComplete: (config: ActionTypeConfig) => void;
  userId: string;
}

// ============================================================================
// STEPS
// ============================================================================

type StepId = 'type' | 'mapping' | 'metadata' | 'submission' | 'location';

interface StepDef { id: StepId; label: string; number: number }

const ALL_STEPS: Omit<StepDef, 'number'>[] = [
  { id: 'type', label: 'Action type' },
  { id: 'mapping', label: 'Mapping' },
  { id: 'metadata', label: 'Metadata' },
  { id: 'submission', label: 'Submission criteria' },
  { id: 'location', label: 'Save location' },
];

const ACTION_ACCENT = 'var(--ws-text-secondary, #5c7080)';

// ============================================================================
// COMPONENT
// ============================================================================

export default function CreateActionTypeWizard({
  onClose, onComplete, userId,
}: CreateActionTypeWizardProps) {
  const [currentStep, setCurrentStep] = useState<StepId>('type');
  const [submitting, setSubmitting] = useState(false);

  const [step1, setStep1] = useState<ActionTypeStep1Value>({
    kind: 'object',
    objectOperation: null,
    linkOperation: null,
    deleteObjectType: null,
    connectorSelection: null,
  });
  const [createObjectMapping, setCreateObjectMapping] = useState<CreateObjectMappingValue>({
    objectType: null,
    rows: [],
  });
  const [modifyObjectMapping, setModifyObjectMapping] = useState<ModifyObjectMappingValue>({
    objectType: null,
    rows: [],
  });
  const [metadata, setMetadata] = useState<ActionTypeMetadata>({
    name: '',
    description: '',
  });
  const [submission, setSubmission] = useState<SubmissionCriteria>({
    mode: 'organization',
    roles: [],
    userIds: [],
  });
  const [saveLocation, setSaveLocation] = useState<SaveLocation | null>(null);
  const [connectorMapping, setConnectorMapping] = useState<ConnectorMappingValue>({
    service: '',
    resource: '',
    operation: '',
    objectType: null,
    rows: [],
  });

  // ── Dynamic step order (Delete + Governed skip Mapping) ──
  const isDelete = step1.kind === 'object' && step1.objectOperation === 'delete';
  // Fase 8.7 — `governed` connectors no tienen mapping ontológico.
  // Los params del service viven en el node instance del canvas; el
  // wizard solo declara identity + policy.
  const isGoverned = step1.kind === 'connector' && connectorMapping.contract === 'governed';
  const skipsMapping = isDelete || isGoverned;

  const steps: StepDef[] = useMemo(() => {
    const filtered = skipsMapping ? ALL_STEPS.filter(s => s.id !== 'mapping') : ALL_STEPS;
    return filtered.map((s, i) => ({ ...s, number: i + 1 }));
  }, [skipsMapping]);

  const stepOrder = useMemo(() => steps.map(s => s.id), [steps]);
  const currentIdx = steps.findIndex(s => s.id === currentStep);

  // Bounce off the mapping step if the current selection no longer needs it
  // (delete operation OR governed contract — both skip mapping entirely).
  React.useEffect(() => {
    if (currentStep === 'mapping' && skipsMapping) setCurrentStep('metadata');
  }, [skipsMapping, currentStep]);

  // Fase 8.5 — auto-sync derived contract from connector selection into
  // the connectorMapping state. User can override later in the mapping
  // header; this ensures the default propagates without manual threading.
  React.useEffect(() => {
    const sel = step1.connectorSelection;
    if (!sel) return;
    const derived = sel.action.contract;
    if (!derived) return;
    setConnectorMapping(prev =>
      prev.contract === derived ? prev : { ...prev, contract: derived }
    );
  }, [step1.connectorSelection]);

  // ── Derive the effective OT for the current operation ──
  const effectiveOt: SelectedObjectType | null = (() => {
    if (step1.kind === 'object') {
      if (!step1.objectOperation) return null;
      if (step1.objectOperation === 'create') return createObjectMapping.objectType;
      if (step1.objectOperation === 'modify' || step1.objectOperation === 'modify_or_create') return modifyObjectMapping.objectType;
      if (step1.objectOperation === 'delete') return step1.deleteObjectType;
      return null;
    }
    if (step1.kind === 'connector' && !isGoverned && connectorMapping.objectType) {
      const ot = connectorMapping.objectType;
      return { id: ot.id, name: ot.name, icon: ot.icon, color: ot.color, status: 'active', primaryKeyColumn: ot.primaryKeyColumn };
    }
    return null;
  })();

  const canNext = useCallback(() => {
    switch (currentStep) {
      case 'type':
        if (step1.kind === 'object') {
          if (!step1.objectOperation) return false;
          if (step1.objectOperation === 'delete') return !!step1.deleteObjectType;
          return true;
        }
        if (step1.kind === 'link') return !!step1.linkOperation;
        if (step1.kind === 'connector') return !!step1.connectorSelection;
        return false;
      case 'mapping':
        if (step1.kind === 'object' && step1.objectOperation === 'create') {
          return !!createObjectMapping.objectType && createObjectMapping.rows.length > 0;
        }
        if (step1.kind === 'object' && (step1.objectOperation === 'modify' || step1.objectOperation === 'modify_or_create')) {
          return !!modifyObjectMapping.objectType && modifyObjectMapping.rows.length > 0;
        }
        if (step1.kind === 'connector') {
          // Need a backing OT and — for reads — at least one output row
          // mapped to the OT's primary_key_column (identity anchor).
          if (!connectorMapping.objectType) return false;
          const op = (connectorMapping.operation || '').toLowerCase();
          const needsIdentity = !['create', 'update', 'delete'].includes(op);
          if (!needsIdentity) return true;
          const pk = connectorMapping.objectType.primaryKeyColumn;
          if (!pk) return false;
          return connectorMapping.rows.some(r =>
            (r.field.direction === 'output' || r.field.direction === 'bidirectional') &&
            r.mapping.strategy === 'direct' &&
            r.mapping.propertyColumn === pk,
          );
        }
        return true;
      case 'metadata':
        return metadata.name.trim().length > 0;
      case 'submission':
        if (submission.mode === 'organization') return true;
        if (submission.mode === 'roles') return submission.roles.length > 0;
        if (submission.mode === 'users') return submission.userIds.length > 0;
        return false;
      case 'location': return !!saveLocation;
      default: return false;
    }
  }, [currentStep, step1, createObjectMapping, modifyObjectMapping, connectorMapping, metadata, submission, saveLocation]);

  // ── Explain why Next is disabled (powers the hover tooltip) ──
  const nextDisabledReason = useMemo((): string | null => {
    if (canNext()) return null;
    if (currentStep === 'mapping' && step1.kind === 'connector') {
      const ot = connectorMapping.objectType;
      if (!ot) return 'Select a backing Object Type first';
      const op = (connectorMapping.operation || '').toLowerCase();
      const needsIdentity = !['create', 'update', 'delete'].includes(op);
      if (needsIdentity) {
        if (!ot.primaryKeyColumn) {
          return `"${ot.name}" has no primary key configured — set one in Model Manager`;
        }
        const pkPropName = ot.primaryKeyColumn;
        return `Map at least one output field to "${pkPropName}" (PK of ${ot.name}) so the ontology can be populated without duplicates`;
      }
    }
    if (currentStep === 'type' && step1.kind === 'connector' && !step1.connectorSelection) {
      return 'Pick an app and an action in the connector picker';
    }
    if (currentStep === 'metadata' && !metadata.name.trim()) {
      return 'Give this action a name';
    }
    if (currentStep === 'submission') {
      if (submission.mode === 'roles' && submission.roles.length === 0) return 'Select at least one role';
      if (submission.mode === 'users' && submission.userIds.length === 0) return 'Select at least one user';
    }
    if (currentStep === 'location' && !saveLocation) return 'Pick a save location';
    return null;
  }, [canNext, currentStep, step1, connectorMapping, metadata, submission, saveLocation]);

  const [nextTip, setNextTip] = useState<{ top: number; left: number } | null>(null);
  const nextBtnRef = useRef<HTMLButtonElement>(null);

  const advance = useCallback(() => {
    const idx = stepOrder.indexOf(currentStep);
    if (idx < stepOrder.length - 1) {
      setCurrentStep(stepOrder[idx + 1]);
    } else if (!submitting) {
      setSubmitting(true);
      onComplete({
        step1,
        mapping: { createObject: createObjectMapping, modifyObject: modifyObjectMapping, connector: connectorMapping },
        metadata,
        submission,
        saveLocation,
      });
    }
  }, [stepOrder, currentStep, step1, createObjectMapping, modifyObjectMapping, connectorMapping, metadata, submission, saveLocation, onComplete, submitting]);

  const handleSkip = useCallback(() => { advance(); }, [advance]);

  const handleBack = useCallback(() => {
    const idx = stepOrder.indexOf(currentStep);
    if (idx > 0) setCurrentStep(stepOrder[idx - 1]);
  }, [stepOrder, currentStep]);

  const goToStep = useCallback((stepId: StepId) => {
    const targetIdx = steps.findIndex(s => s.id === stepId);
    if (targetIdx >= 0 && targetIdx < currentIdx) setCurrentStep(stepId);
  }, [steps, currentIdx]);

  const handleOverlayClick = useCallback((e: React.MouseEvent) => {
    if (e.target === e.currentTarget) onClose();
  }, [onClose]);

  return (
    <div className={styles.wizOverlay} onClick={handleOverlayClick}>
      <div className={styles.wizModal}>
        <div className={styles.wizHeader}>
          <span className={styles.wizHeaderTitle}>
            {renderIconByName('take-action', 18, ACTION_ACCENT)}
            Create a new action type
          </span>
          <button className={styles.wizHeaderClose} onClick={onClose}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className={styles.wizBody}>
          <div className={styles.wizSteps}>
            {steps.map((step, idx) => {
              const isCurrent = step.id === currentStep;
              const isDone = idx < currentIdx;
              return (
                <div key={step.id}
                  className={[styles.wizStepItem, isCurrent ? styles.wizStepItemActive : '', isDone ? styles.wizStepItemDone : ''].join(' ')}
                  onClick={() => isDone && goToStep(step.id)}
                >
                  <span className={styles.wizStepNumber}>
                    {isDone ? <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><polyline points="20 6 9 17 4 12" /></svg> : step.number}
                  </span>
                  {step.label}
                </div>
              );
            })}
          </div>

          <div className={styles.wizContent}>
            <div className={styles.wizContentInner}>
              {currentStep === 'type' && (
                <ActionTypeStep value={step1} onChange={setStep1} />
              )}
              {currentStep === 'mapping' && (
                <MappingStep
                  step1={step1}
                  createObjectValue={createObjectMapping}
                  onChangeCreateObject={setCreateObjectMapping}
                  modifyObjectValue={modifyObjectMapping}
                  onChangeModifyObject={setModifyObjectMapping}
                  connectorValue={connectorMapping}
                  onChangeConnector={setConnectorMapping}
                />
              )}
              {currentStep === 'metadata' && (
                <MetadataStep
                  step1={step1}
                  metadata={metadata}
                  onChange={setMetadata}
                  effectiveOt={effectiveOt}
                />
              )}
              {currentStep === 'submission' && (
                <SubmissionCriteriaStep
                  step1={step1}
                  value={submission}
                  onChange={setSubmission}
                />
              )}
              {currentStep === 'location' && (
                <SaveLocationStep
                  step1={step1}
                  value={saveLocation}
                  onChange={setSaveLocation}
                  userId={userId}
                />
              )}
            </div>

            <div className={styles.wizFooter}>
              {currentStep !== 'location' && (
                <button className={s.skipBtn} onClick={handleSkip}>Skip</button>
              )}
              {currentIdx > 0 && (
                <button className={styles.wizFooterBtn} onClick={handleBack}>Back</button>
              )}
              <span
                style={{ display: 'inline-flex' }}
                onMouseEnter={() => {
                  if (!nextDisabledReason || !nextBtnRef.current) return;
                  const r = nextBtnRef.current.getBoundingClientRect();
                  setNextTip({ top: r.top - 10, left: r.left + r.width / 2 });
                }}
                onMouseLeave={() => setNextTip(null)}
              >
                <button
                  ref={nextBtnRef}
                  className={`${styles.wizFooterBtn} ${currentStep === 'location' ? styles.wizFooterBtnCreate : styles.wizFooterBtnPrimary}`}
                  onClick={advance} disabled={!canNext() || submitting}
                >
                  {submitting ? 'Creating…' : currentStep === 'location' ? 'Create' : 'Next'}
                </button>
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* ── Portal: Next-disabled tooltip ── */}
      {nextTip && nextDisabledReason && typeof document !== 'undefined' && createPortal(
        <div style={{
          position: 'fixed',
          top: nextTip.top,
          left: nextTip.left,
          transform: 'translate(-50%, -100%)',
          maxWidth: 320,
          padding: '7px 14px',
          borderRadius: 6,
          background: '#1b1f23',
          color: '#e6edf3',
          fontSize: 11.5,
          fontWeight: 500,
          lineHeight: 1.5,
          pointerEvents: 'none',
          zIndex: 10002,
          boxShadow: '0 4px 16px rgba(0,0,0,0.3)',
          whiteSpace: 'normal',
          textAlign: 'center',
        }}>
          {nextDisabledReason}
          <span style={{
            position: 'absolute',
            bottom: -5,
            left: '50%',
            transform: 'translateX(-50%)',
            width: 0, height: 0,
            borderLeft: '5px solid transparent',
            borderRight: '5px solid transparent',
            borderTop: '5px solid #1b1f23',
          }} />
        </div>,
        document.body,
      )}
    </div>
  );
}

// ============================================================================
// INTERNAL: placeholder step body
// ============================================================================

function StepPlaceholder({
  title, description, children,
}: { title: string; description: string; children?: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600, color: 'var(--ws-text, #24292f)' }}>{title}</h3>
        <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--ws-text-tertiary, #8b949e)', lineHeight: 1.5 }}>{description}</p>
      </div>
      {children}
    </div>
  );
}
