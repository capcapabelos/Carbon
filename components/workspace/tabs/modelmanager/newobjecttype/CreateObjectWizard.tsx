// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/newobjecttype/CreateObjectWizard.tsx — v3
// ═══════════════════════════════════════════════════════════════════
// 4-step wizard (Actions step removed — actions are configured post-creation
// via the Action Types conversation interface on the ObjectType view):
// 1) Datasource  2) Metadata  3) Properties  4) Save location
// Clean Node style, no emojis.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback, useEffect } from 'react';
import styles from '../modelmanager.module.css';
import { useFavoriteLocation } from '../../projects/useFavoriteLocation';
import { useCreateAutosave } from '@/lib/projects/useCreateAutosave';
import ButtonSpinner from '@/components/workspace/shared/ButtonSpinner';
import DataSourceStep from './DataSourceStep';
import MetadataStep from './MetadataStep';
import PropertiesStep from './PropertiesStep';
import SaveLocationStep from './SaveLocationStep';
import { renderIconByName } from '../objecttype';
import WarehousePickerModal from '@/components/workspace/shared/WarehousePickerModal';
import type { WarehousePick } from '@/components/workspace/shared/WarehousePickerModal';

// ============================================================================
// TYPES
// ============================================================================

export interface SourceSelection {
  sourceId: string;
  sourceName: string;
  sourceIcon: string;
  sourceService: string;
  datasetId: string;
  datasetName: string;
}

export interface ObjectMetadata {
  name: string;
  pluralName: string;
  description: string;
  icon: string;
  iconColor: string;
}

export interface PropertyDef {
  columnName: string;
  displayName: string;
  type: string;
  rawType: string;
  enabled: boolean;
  role: 'primary' | 'title' | 'both' | null;
}

export interface SaveLocation {
  projectId: string;
  projectName: string;
  folderId: string | null;
  folderPath: string;
}

export interface ObjectTypeConfig {
  source: SourceSelection;
  metadata: ObjectMetadata;
  properties: PropertyDef[];
  saveLocation: SaveLocation;
}

interface CreateObjectWizardProps {
  onClose: () => void;
  onComplete: (config: ObjectTypeConfig) => void;
  isFirstTime?: boolean;
  userId: string;
  /** Pre-selected backing source — opens the wizard with the dataset
   *  already chosen (e.g. the Pipelines "Create new object type" action). */
  initialSource?: SourceSelection | null;
  /** Pre-populated save location (the +New deep-create seed). When present it
   *  wins over the workspace favorite-location default; absence = favorite. */
  initialLocation?: SaveLocation | null;
}

// ============================================================================
// STEPS
// ============================================================================

const STEPS = [
  { id: 'datasource', label: 'Datasource', number: 1 },
  { id: 'metadata', label: 'Metadata', number: 2 },
  { id: 'properties', label: 'Properties', number: 3 },
  { id: 'location', label: 'Save location', number: 4 },
] as const;

type StepId = typeof STEPS[number]['id'];

// ============================================================================
// COMPONENT
// ============================================================================

export default function CreateObjectWizard({
  onClose, onComplete, isFirstTime = true, userId, initialSource = null, initialLocation = null,
}: CreateObjectWizardProps) {
  const [currentStep, setCurrentStep] = useState<StepId>('datasource');
  const [showTips, setShowTips] = useState(isFirstTime);
  // Whether the Warehouse picker is open. It layers on top of the wizard
  // (both mounted at once) — same pattern as CreateLinkTypeWizard's join
  // table FileBrowserModal: the picker self-portals to document.body with
  // a higher z-index, so it pops centered above the still-visible wizard.
  const [browsingSource, setBrowsingSource] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [source, setSource] = useState<SourceSelection | null>(initialSource);
  const [metadata, setMetadata] = useState<ObjectMetadata>({
    name: '', pluralName: '', description: '', icon: 'cube', iconColor: '#E07B39',
  });
  const [properties, setProperties] = useState<PropertyDef[]>([]);
  const [saveLocation, setSaveLocation] = useState<SaveLocation | null>(initialLocation);

  const { favorite } = useFavoriteLocation(userId);
  // Seeded +New flow pre-populates the location itself; don't override with
  // the favorite default. Manual Browse still overrides either source.
  useEffect(() => { if (favorite && !saveLocation && !initialLocation) setSaveLocation(favorite); }, [favorite, saveLocation, initialLocation]);

  const { markDone } = useCreateAutosave({
    enabled: metadata.name.trim().length > 0 && !!saveLocation?.projectId,
    type: 'object_type',
    name: metadata.name,
    projectId: saveLocation?.projectId ?? null,
    folderId: saveLocation?.folderId ?? null,
  });

  const currentIdx = STEPS.findIndex(s => s.id === currentStep);

  const canNext = useCallback(() => {
    switch (currentStep) {
      case 'datasource': return !!source;
      case 'metadata': return metadata.name.trim().length > 0;
      case 'properties': return properties.some(p => p.enabled) && properties.some(p => p.role === 'primary' || p.role === 'both');
      case 'location': return !!saveLocation;
      default: return false;
    }
  }, [currentStep, source, metadata, properties, saveLocation]);

  const stepOrder: StepId[] = ['datasource', 'metadata', 'properties', 'location'];

  const handleNext = useCallback(() => {
    const idx = stepOrder.indexOf(currentStep);
    if (idx < stepOrder.length - 1) {
      setCurrentStep(stepOrder[idx + 1]);
    } else if (source && saveLocation && !submitting) {
      setSubmitting(true);
      markDone();
      onComplete({
        source,
        metadata,
        properties: properties.filter(p => p.enabled),
        saveLocation,
      });
    }
  }, [currentStep, source, metadata, properties, saveLocation, onComplete, submitting, markDone]);

  const handleBack = useCallback(() => {
    const idx = stepOrder.indexOf(currentStep);
    if (idx > 0) setCurrentStep(stepOrder[idx - 1]);
  }, [currentStep]);

  const goToStep = useCallback((stepId: StepId) => {
    const targetIdx = STEPS.findIndex(s => s.id === stepId);
    if (targetIdx < currentIdx) setCurrentStep(stepId);
  }, [currentIdx]);

  const handleClose = useCallback(() => {
    markDone();
    onClose();
  }, [markDone, onClose]);

  const handleOverlayClick = useCallback((e: React.MouseEvent) => {
    if (e.target === e.currentTarget) handleClose();
  }, [handleClose]);

  const handlePickConfirm = useCallback((picks: WarehousePick[]) => {
    const p = picks[0];
    if (p) {
      // datasets.id straight into both slots: `datasetId` drives the backing
      // (resolveDatasetId Strategy A) and PropertiesStep's schema fetch
      // (/api/model/schema Strategy A); `sourceName` carries the Warehouse
      // coordinate `catalog.schema` (shown on the selected card).
      setSource({
        sourceId: p.datasetId,
        sourceName: p.projectName,
        sourceIcon: '',
        sourceService: p.type,
        datasetId: p.datasetId,
        datasetName: p.displayName,
      });
    }
    setBrowsingSource(false);
  }, []);

  return (
    <>
    <div className={styles.wizOverlay} onClick={handleOverlayClick}>
      <div className={`${styles.wizModal} ${styles.wizCompact}`}>
        <div className={styles.wizHeader}>
          <span className={styles.wizHeaderTitle}>
            {renderIconByName('cube', 18, '#E07B39')}
            Create a new object type
          </span>
          <button className={styles.wizHeaderClose} onClick={handleClose}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className={styles.wizBody}>
          <div className={styles.wizSteps}>
            {STEPS.map((step, idx) => {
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
              {currentStep === 'datasource' && <DataSourceStep value={source} onBrowse={() => setBrowsingSource(true)} />}
              {currentStep === 'metadata' && <MetadataStep value={metadata} onChange={setMetadata} sourceName={source?.datasetName || ''} showTip={showTips} onDismissTip={() => setShowTips(false)} />}
              {currentStep === 'properties' && <PropertiesStep value={properties} onChange={setProperties} datasetId={source?.datasetId || ''} showTip={showTips} onDismissTip={() => setShowTips(false)} />}
              {currentStep === 'location' && <SaveLocationStep value={saveLocation} onChange={setSaveLocation} userId={userId} />}
            </div>

            <div className={styles.wizFooter}>
              {currentIdx > 0 && <button className={styles.wizFooterBtn} onClick={handleBack}>Back</button>}
              <button
                className={`${styles.wizFooterBtn} ${currentStep === 'location' ? styles.wizFooterBtnCreate : styles.wizFooterBtnPrimary}`}
                onClick={handleNext} disabled={!canNext() || submitting}
              >
                {submitting ? <ButtonSpinner /> : (currentStep === 'location' ? 'Create' : 'Next')}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    {browsingSource && (
      <WarehousePickerModal
        mode="single"
        title="Select a dataset"
        confirmLabel="Select"
        selectableTypes={['dataset']}
        onConfirm={handlePickConfirm}
        onClose={() => setBrowsingSource(false)}
      />
    )}
    </>
  );
}
