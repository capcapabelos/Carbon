// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/newobjecttype/CreateObjectWizard.tsx — v3
// ═══════════════════════════════════════════════════════════════════
// 4-step wizard (Actions step removed — actions are configured post-creation
// via the Action Types conversation interface on the ObjectType view):
// 1) Datasource  2) Metadata  3) Properties  4) Save location
// Clean Foundry style, no emojis.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback } from 'react';
import styles from '../modelmanager.module.css';
import DataSourceStep from './DataSourceStep';
import MetadataStep from './MetadataStep';
import PropertiesStep from './PropertiesStep';
import SaveLocationStep from './SaveLocationStep';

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
  iconColor: string;
}

export interface PropertyDef {
  columnName: string;
  displayName: string;
  type: string;
  rawType: string;
  enabled: boolean;
  role: 'primary' | 'title' | null;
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
  onClose, onComplete, isFirstTime = true, userId,
}: CreateObjectWizardProps) {
  const [currentStep, setCurrentStep] = useState<StepId>('datasource');
  const [showTips, setShowTips] = useState(isFirstTime);

  const [source, setSource] = useState<SourceSelection | null>(null);
  const [metadata, setMetadata] = useState<ObjectMetadata>({
    name: '', pluralName: '', description: '', iconColor: '#2d72d2',
  });
  const [properties, setProperties] = useState<PropertyDef[]>([]);
  const [saveLocation, setSaveLocation] = useState<SaveLocation | null>(null);

  const currentIdx = STEPS.findIndex(s => s.id === currentStep);

  const canNext = useCallback(() => {
    switch (currentStep) {
      case 'datasource': return !!source;
      case 'metadata': return metadata.name.trim().length > 0;
      case 'properties': return properties.some(p => p.enabled) && properties.some(p => p.role === 'primary');
      case 'location': return !!saveLocation;
      default: return false;
    }
  }, [currentStep, source, metadata, properties, saveLocation]);

  const stepOrder: StepId[] = ['datasource', 'metadata', 'properties', 'location'];

  const handleNext = useCallback(() => {
    const idx = stepOrder.indexOf(currentStep);
    if (idx < stepOrder.length - 1) {
      setCurrentStep(stepOrder[idx + 1]);
    } else if (source && saveLocation) {
      onComplete({
        source,
        metadata,
        properties: properties.filter(p => p.enabled),
        saveLocation,
      });
    }
  }, [currentStep, source, metadata, properties, saveLocation, onComplete]);

  const handleBack = useCallback(() => {
    const idx = stepOrder.indexOf(currentStep);
    if (idx > 0) setCurrentStep(stepOrder[idx - 1]);
  }, [currentStep]);

  const goToStep = useCallback((stepId: StepId) => {
    const targetIdx = STEPS.findIndex(s => s.id === stepId);
    if (targetIdx < currentIdx) setCurrentStep(stepId);
  }, [currentIdx]);

  const handleOverlayClick = useCallback((e: React.MouseEvent) => {
    if (e.target === e.currentTarget) onClose();
  }, [onClose]);

  return (
    <div className={styles.wizOverlay} onClick={handleOverlayClick}>
      <div className={styles.wizModal}>
        <div className={styles.wizHeader}>
          <span className={styles.wizHeaderTitle}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="1.8" strokeLinecap="round">
              <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
              <polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" />
            </svg>
            Create a new object type
          </span>
          <button className={styles.wizHeaderClose} onClick={onClose}>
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
              {currentStep === 'datasource' && <DataSourceStep value={source} onChange={setSource} showTip={showTips} onDismissTip={() => setShowTips(false)} userId={userId} />}
              {currentStep === 'metadata' && <MetadataStep value={metadata} onChange={setMetadata} sourceName={source?.datasetName || ''} showTip={showTips} onDismissTip={() => setShowTips(false)} />}
              {currentStep === 'properties' && <PropertiesStep value={properties} onChange={setProperties} datasetId={source?.datasetId || ''} showTip={showTips} onDismissTip={() => setShowTips(false)} />}
              {currentStep === 'location' && <SaveLocationStep value={saveLocation} onChange={setSaveLocation} userId={userId} />}
            </div>

            <div className={styles.wizFooter}>
              {currentIdx > 0 && <button className={styles.wizFooterBtn} onClick={handleBack}>Back</button>}
              <button
                className={`${styles.wizFooterBtn} ${currentStep === 'location' ? styles.wizFooterBtnCreate : styles.wizFooterBtnPrimary}`}
                onClick={handleNext} disabled={!canNext()}
              >
                {currentStep === 'location' ? 'Create' : 'Next'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}