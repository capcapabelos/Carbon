// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/objectnode/AutoDetectWizard.tsx — v3
// ═══════════════════════════════════════════════════════════════════
// AI-powered object detection wizard. 4 steps:
// 1) Select datasets/files/pages to analyze
// 2) Configure what to detect + natural language prompt
// 3) Assign output folder for all detected objects
// 4) Review AI proposals → confirm to save
//
// v3: Delegates extraction to entity-extraction-worker via BullMQ.
//     POST enqueues job → polls GET for status → shows progress.
//     Save still goes through /api/model batch_create after user review.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback, useRef, useEffect } from 'react';
import styles from '../modelmanager.module.css';
import SelectDataStep from './SelectDataStep';
import ConfigureDetectionStep from './ConfigureDetectionStep';
import OutputLocationStep from './OutputLocationStep';
import ReviewProposalsStep from './ReviewProposalsStep';
import type { ProposedObjectType, ProposedLink } from './ReviewProposalsStep';
import type { ObjectTypeConfig } from '../newobjecttype/CreateObjectWizard';

// ============================================================================
// TYPES
// ============================================================================

export interface SelectedDataItem {
  id: string;
  name: string;
  displayName?: string;
  type: string;            // 'dataset' | 'file' | 'page'
  projectId: string;
  projectName: string;
  sourceId?: string;
}

export interface DetectionCategory {
  id: string;
  label: string;
  icon: React.ReactNode;
  description: string;
  enabled: boolean;
}

export interface DetectionConfig {
  categories: DetectionCategory[];
  naturalLanguagePrompt: string;
  detectRelationships: boolean;
}

export interface OutputConfig {
  folderName: string;
  projectId: string;
  projectName: string;
  folderId: string | null;
  folderPath: string;
}

interface AutoDetectWizardProps {
  onClose: () => void;
  onComplete: (configs: ObjectTypeConfig[]) => void;
  userId: string;
}

// ============================================================================
// STEPS
// ============================================================================

const STEPS = [
  { id: 'select', label: 'Select data', number: 1 },
  { id: 'configure', label: 'Configure', number: 2 },
  { id: 'output', label: 'Output', number: 3 },
  { id: 'review', label: 'Review', number: 4 },
] as const;

type StepId = typeof STEPS[number]['id'];

// ============================================================================
// COMPONENT
// ============================================================================

export default function AutoDetectWizard({ onClose, onComplete, userId }: AutoDetectWizardProps) {
  const [currentStep, setCurrentStep] = useState<StepId>('select');

  // Step 1 — selected data items
  const [selectedItems, setSelectedItems] = useState<SelectedDataItem[]>([]);

  // Step 2 — detection config
  const [detectionConfig, setDetectionConfig] = useState<DetectionConfig>({
    categories: DEFAULT_CATEGORIES(),
    naturalLanguagePrompt: '',
    detectRelationships: true,
  });

  // Step 3 — output location
  const [outputConfig, setOutputConfig] = useState<OutputConfig>({
    folderName: 'Detected Objects',
    projectId: '',
    projectName: '',
    folderId: null,
    folderPath: '',
  });

  // Step 4 — AI proposals (populated after detection)
  const [proposals, setProposals] = useState<ProposedObjectType[]>([]);
  const [linkProposals, setLinkProposals] = useState<ProposedLink[]>([]);

  // Loading / error state
  const [isDetecting, setIsDetecting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [detectError, setDetectError] = useState<string | null>(null);
  const [progressMessage, setProgressMessage] = useState<string>('');
  const [showSuccess, setShowSuccess] = useState(false);
  const [successSummary, setSuccessSummary] = useState({ types: 0, links: 0 });
  const pollingRef = useRef<NodeJS.Timeout | null>(null);

  const currentIdx = STEPS.findIndex(s => s.id === currentStep);
  const stepOrder: StepId[] = ['select', 'configure', 'output', 'review'];

  const canNext = useCallback(() => {
    switch (currentStep) {
      case 'select': return selectedItems.length > 0;
      case 'configure': return detectionConfig.categories.some(c => c.enabled);
      case 'output': return outputConfig.projectId.length > 0 && outputConfig.folderName.trim().length > 0;
      case 'review': return proposals.some(p => p.accepted);
      default: return false;
    }
  }, [currentStep, selectedItems, detectionConfig, outputConfig, proposals]);

  // ── Run AI detection (enqueue + poll) ──
  const runDetection = useCallback(async () => {
    setIsDetecting(true);
    setDetectError(null);
    setProgressMessage('Submitting extraction job...');

    try {
      // Strip React nodes from categories (icons aren't serializable)
      const serializableConfig = {
        ...detectionConfig,
        categories: detectionConfig.categories.map(c => ({
          id: c.id,
          label: c.label,
          description: c.description,
          enabled: c.enabled,
        })),
      };

      // 1. Enqueue the extraction job
      const enqueueRes = await fetch('/api/model/auto-detect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          selectedItems,
          detectionConfig: serializableConfig,
          outputConfig,
        }),
      });

      const enqueueData = await enqueueRes.json();

      if (!enqueueRes.ok) {
        throw new Error(enqueueData.error || 'Failed to start detection');
      }

      const jobId = enqueueData.jobId;
      setProgressMessage('Job queued — reading your data...');

      // 2. Poll for status every 2 seconds
      const pollForResult = (): Promise<{ proposals: any[]; linkProposals: any[] }> => {
        return new Promise((resolve, reject) => {
          const poll = async () => {
            try {
              const statusRes = await fetch(
                // ⚠️ Aquí había `…${encodeURIComponent(jobId)})}` — dos caracteres de más
                // pegados al final de la query. El `jobId` viajaba con `)}` detrás, así que
                // el sondeo habría preguntado por un trabajo que no existe **aunque el
                // backend existiera**. Un fallo que sólo se ve leyendo la cadena.
                `/api/model/auto-detect?jobId=${encodeURIComponent(jobId)}`
              );
              const statusData = await statusRes.json();

              // Update progress message from worker
              if (statusData.progress?.message) {
                setProgressMessage(statusData.progress.message);
              }

              if (statusData.status === 'completed') {
                resolve({
                  proposals: statusData.proposals || [],
                  linkProposals: statusData.linkProposals || [],
                });
                return;
              }

              if (statusData.status === 'failed') {
                reject(new Error(statusData.error || 'Extraction failed'));
                return;
              }

              // Still waiting/active — poll again
              pollingRef.current = setTimeout(poll, 2000);
            } catch (err: any) {
              reject(err);
            }
          };

          // Start first poll after a short delay
          pollingRef.current = setTimeout(poll, 1500);
        });
      };

      const data = await pollForResult();

      // 3. Set proposals with accepted = true by default
      const objectProposals: ProposedObjectType[] = (data.proposals || []).map((p: any, idx: number) => ({
        ...p,
        tempId: p.tempId || `temp_${idx}`,
        accepted: true,
      }));

      const linkProps: ProposedLink[] = (data.linkProposals || []).map((l: any) => ({
        ...l,
        accepted: true,
      }));

      setProposals(objectProposals);
      setLinkProposals(linkProps);

      // Show success state before transitioning to review
      setSuccessSummary({ types: objectProposals.length, links: linkProps.length });
      setShowSuccess(true);
      setIsDetecting(false);
      setProgressMessage('');

      // Hold success state, then transition to review
      await new Promise(resolve => setTimeout(resolve, 2800));
      setShowSuccess(false);
      setCurrentStep('review');

    } catch (err: any) {
      console.error('[AutoDetect] Detection error:', err);
      setDetectError(err.message || 'Something went wrong during detection');
      setIsDetecting(false);
      setProgressMessage('');
    } finally {
      if (pollingRef.current) {
        clearTimeout(pollingRef.current);
        pollingRef.current = null;
      }
    }
  }, [userId, selectedItems, detectionConfig, outputConfig]);

  // Cleanup polling on unmount
  useEffect(() => {
    return () => {
      if (pollingRef.current) {
        clearTimeout(pollingRef.current);
      }
    };
  }, []);

  // ── Save accepted proposals to DB ──
  const saveProposals = useCallback(async () => {
    setIsSaving(true);

    try {
      const acceptedObjects = proposals.filter(p => p.accepted).map(p => ({
        tempId: p.tempId,
        name: p.name,
        pluralName: p.pluralName,
        description: p.description,
        color: p.color,
        datasetId: p.datasetId,
        datasetName: p.datasetName,
        sourceService: p.sourceService,
        sourceId: p.sourceId,
        primaryKeyColumn: p.primaryKeyColumn,
        titleColumn: p.titleColumn,
        properties: p.properties.filter(pr => pr.enabled),
        actions: p.actions || [],
      }));

      const acceptedLinks = linkProposals.filter(l => l.accepted);

      const res = await fetch('/api/model', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          action: 'batch_create',
          projectId: outputConfig.projectId,
          objectTypes: acceptedObjects,
          linkTypes: acceptedLinks,
          saveLocation: {
            projectId: outputConfig.projectId,
            folderName: outputConfig.folderName,
            folderId: outputConfig.folderId,
          },
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || 'Failed to save object types');
      }

      // Convert to ObjectTypeConfig format for parent component
      const configs: ObjectTypeConfig[] = acceptedObjects.map(ot => ({
        source: {
          sourceId: ot.sourceId || '',
          sourceName: ot.datasetName || '',
          sourceIcon: '',
          sourceService: ot.sourceService || '',
          datasetId: ot.datasetId || '',
          datasetName: ot.datasetName || '',
        },
        metadata: {
          name: ot.name,
          pluralName: ot.pluralName,
          description: ot.description,
          icon: 'cube',
          iconColor: ot.color,
        },
        properties: ot.properties.map(p => ({
          columnName: p.columnName,
          displayName: p.displayName,
          type: p.dataType,
          rawType: p.rawType || '',
          enabled: true,
          role: p.role,
        })),
        actions: (ot.actions || []).map(a => ({
          type: a.type,
          name: `${a.type.charAt(0).toUpperCase() + a.type.slice(1)} ${ot.name}`,
          description: '',
          enabled: a.enabled,
        })),
        permissions: { scope: 'organization', scopeValue: '' },
        saveLocation: {
          projectId: outputConfig.projectId,
          projectName: outputConfig.projectName,
          folderId: outputConfig.folderId,
          folderPath: outputConfig.folderPath,
        },
      }));

      onComplete(configs);

    } catch (err: any) {
      console.error('[AutoDetect] Save error:', err);
      setDetectError(err.message || 'Failed to save');
    } finally {
      setIsSaving(false);
    }
  }, [proposals, linkProposals, userId, outputConfig, onComplete]);

  const handleNext = useCallback(() => {
    const idx = stepOrder.indexOf(currentStep);

    if (currentStep === 'output') {
      // Moving to review → trigger AI detection
      runDetection();
      return;
    }

    if (currentStep === 'review') {
      // Final step — save to DB
      saveProposals();
      return;
    }

    if (idx < stepOrder.length - 1) {
      setCurrentStep(stepOrder[idx + 1]);
    }
  }, [currentStep, runDetection, saveProposals]);

  const handleBack = useCallback(() => {
    const idx = stepOrder.indexOf(currentStep);
    if (idx > 0) {
      setDetectError(null);
      setCurrentStep(stepOrder[idx - 1]);
    }
  }, [currentStep]);

  const goToStep = useCallback((stepId: StepId) => {
    const targetIdx = STEPS.findIndex(s => s.id === stepId);
    if (targetIdx < currentIdx) {
      setDetectError(null);
      setCurrentStep(stepId);
    }
  }, [currentIdx]);

  const handleOverlayClick = useCallback((e: React.MouseEvent) => {
    if (e.target === e.currentTarget && !isDetecting && !isSaving) onClose();
  }, [onClose, isDetecting, isSaving]);

  // Button labels
  const getNextLabel = () => {
    if (currentStep === 'output') return isDetecting ? 'Detecting…' : 'Detect objects';
    if (currentStep === 'review') return isSaving ? 'Saving…' : `Create ${proposals.filter(p => p.accepted).length} objects`;
    return 'Next';
  };

  const isNextDisabled = () => {
    if (isDetecting || isSaving) return true;
    return !canNext();
  };

  return (
    <div className={styles.wizOverlay} onClick={handleOverlayClick}>
      <div className={styles.wizModal} style={currentStep === 'review' ? { maxWidth: 860 } : undefined}>
        {/* Header */}
        <div className={styles.wizHeader}>
          <span className={styles.wizHeaderTitle}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#238551" strokeWidth="1.8" strokeLinecap="round">
              <path d="M12 2l1.09 3.41L16 4l-1.41 2.91L18 8l-3.41 1.09L16 12l-2.91-1.41L12 14l-1.09-3.41L8 12l1.41-2.91L6 8l3.41-1.09L8 4l2.91 1.41z" />
            </svg>
            Auto-detect object types
          </span>
          <button
            className={styles.wizHeaderClose}
            onClick={onClose}
            disabled={isDetecting || isSaving}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <div className={styles.wizBody}>
          {/* Steps sidebar */}
          <div className={styles.wizSteps}>
            {STEPS.map((step, idx) => {
              const isCurrent = step.id === currentStep;
              const isDone = idx < currentIdx;
              return (
                <div key={step.id}
                  className={[styles.wizStepItem, isCurrent ? styles.wizStepItemActive : '', isDone ? styles.wizStepItemDone : ''].join(' ')}
                  onClick={() => isDone && !isDetecting && !isSaving && goToStep(step.id)}
                >
                  <span className={styles.wizStepNumber}>
                    {isDone ? <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><polyline points="20 6 9 17 4 12" /></svg> : step.number}
                  </span>
                  {step.label}
                </div>
              );
            })}
          </div>

          {/* Content */}
          <div className={styles.wizContent}>
            <div className={styles.wizContentInner}>
              {/* Loading state while detecting */}
              {isDetecting && !showSuccess && (
                <div className={styles.detectingState}>
                  <div className={styles.detectingSpinner} />
                  <h3 className={styles.detectingTitle}>Analyzing your data…</h3>
                  <p className={styles.detectingDesc}>
                    {progressMessage || `The AI is examining ${selectedItems.length} dataset${selectedItems.length !== 1 ? 's' : ''} to identify entity types, properties, and relationships.`}
                  </p>
                </div>
              )}

              {/* Success state — spinner morphs to checkmark */}
              {showSuccess && (
                <div className={styles.detectingState} style={{ animation: 'fadeIn 0.3s ease' }}>
                  <div style={{
                    width: 56, height: 56, position: 'relative',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>
                    <svg width="56" height="56" viewBox="0 0 56 56" style={{ position: 'absolute' }}>
                      <circle
                        cx="28" cy="28" r="24"
                        fill="none" stroke="#238551" strokeWidth="2.5"
                        strokeDasharray="150.8" strokeDashoffset="150.8"
                        style={{
                          animation: 'successCircle 0.5s ease forwards',
                        }}
                      />
                    </svg>
                    <svg width="28" height="28" viewBox="0 0 24 24" fill="none"
                      stroke="#238551" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
                      style={{ opacity: 0, animation: 'successCheck 0.3s ease 0.4s forwards' }}
                    >
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  </div>
                  <h3 className={styles.detectingTitle} style={{ color: '#238551', marginTop: 16 }}>
                    Extraction complete
                  </h3>
                  <p className={styles.detectingDesc} style={{
                    opacity: 0, animation: 'fadeIn 0.3s ease 0.6s forwards',
                  }}>
                    Found {successSummary.types} entity type{successSummary.types !== 1 ? 's' : ''}
                    {successSummary.links > 0 && ` and ${successSummary.links} relationship${successSummary.links !== 1 ? 's' : ''}`}
                  </p>

                  {/* Inline keyframes */}
                  <style>{`
                    @keyframes successCircle {
                      to { stroke-dashoffset: 0; }
                    }
                    @keyframes successCheck {
                      0% { opacity: 0; transform: scale(0.5); }
                      50% { opacity: 1; transform: scale(1.15); }
                      100% { opacity: 1; transform: scale(1); }
                    }
                    @keyframes fadeIn {
                      from { opacity: 0; transform: translateY(6px); }
                      to { opacity: 1; transform: translateY(0); }
                    }
                  `}</style>
                </div>
              )}

              {/* Error state */}
              {detectError && !isDetecting && (
                <div className={styles.detectError}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#c23030" strokeWidth="2" strokeLinecap="round">
                    <circle cx="12" cy="12" r="10" /><line x1="15" y1="9" x2="9" y2="15" /><line x1="9" y1="9" x2="15" y2="15" />
                  </svg>
                  <div>
                    <strong>Detection failed</strong>
                    <p>{detectError}</p>
                  </div>
                  <button className={styles.detectErrorRetry} onClick={runDetection}>
                    Retry
                  </button>
                </div>
              )}

              {/* Step content */}
              {!isDetecting && !showSuccess && !detectError && (
                <>
                  {currentStep === 'select' && (
                    <SelectDataStep
                      selectedItems={selectedItems}
                      onChange={setSelectedItems}
                      userId={userId}
                    />
                  )}
                  {currentStep === 'configure' && (
                    <ConfigureDetectionStep
                      config={detectionConfig}
                      onChange={setDetectionConfig}
                      selectedCount={selectedItems.length}
                    />
                  )}
                  {currentStep === 'output' && (
                    <OutputLocationStep
                      config={outputConfig}
                      onChange={setOutputConfig}
                      userId={userId}
                    />
                  )}
                  {currentStep === 'review' && (
                    <ReviewProposalsStep
                      proposals={proposals}
                      linkProposals={linkProposals}
                      onProposalsChange={setProposals}
                      onLinksChange={setLinkProposals}
                    />
                  )}
                </>
              )}
            </div>

            {/* Footer */}
            {!isDetecting && !showSuccess && (
              <div className={styles.wizFooter}>
                {currentIdx > 0 && (
                  <button
                    className={styles.wizFooterBtn}
                    onClick={handleBack}
                    disabled={isSaving}
                  >
                    Back
                  </button>
                )}
                <button
                  className={`${styles.wizFooterBtn} ${
                    currentStep === 'output' ? styles.wizFooterBtnDetect :
                    currentStep === 'review' ? styles.wizFooterBtnCreate :
                    styles.wizFooterBtnPrimary
                  }`}
                  onClick={handleNext}
                  disabled={isNextDisabled()}
                >
                  {(currentStep === 'output' || currentStep === 'review') && (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      {currentStep === 'output' ? (
                        <path d="M12 2l1.09 3.41L16 4l-1.41 2.91L18 8l-3.41 1.09L16 12l-2.91-1.41L12 14l-1.09-3.41L8 12l1.41-2.91L6 8l3.41-1.09L8 4l2.91 1.41z" />
                      ) : (
                        <polyline points="20 6 9 17 4 12" />
                      )}
                    </svg>
                  )}
                  {getNextLabel()}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// DEFAULT CATEGORIES
// ============================================================================

function DEFAULT_CATEGORIES(): DetectionCategory[] {
  return [
    {
      id: 'people',
      label: 'People & contacts',
      description: 'Customers, employees, leads, users, authors',
      enabled: true,
      icon: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></svg>,
    },
    {
      id: 'organizations',
      label: 'Organizations',
      description: 'Companies, teams, departments, vendors',
      enabled: true,
      icon: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><rect x="2" y="7" width="20" height="14" rx="2" ry="2" /><path d="M16 7V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v3" /></svg>,
    },
    {
      id: 'transactions',
      label: 'Transactions & events',
      description: 'Orders, payments, invoices, subscriptions',
      enabled: true,
      icon: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><rect x="1" y="4" width="22" height="16" rx="2" ry="2" /><line x1="1" y1="10" x2="23" y2="10" /></svg>,
    },
    {
      id: 'products',
      label: 'Products & items',
      description: 'Products, SKUs, inventory, assets, documents',
      enabled: true,
      icon: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /></svg>,
    },
    {
      id: 'locations',
      label: 'Locations & places',
      description: 'Addresses, stores, warehouses, regions',
      enabled: false,
      icon: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></svg>,
    },
    {
      id: 'time',
      label: 'Time-based',
      description: 'Schedules, milestones, sprints, deadlines',
      enabled: false,
      icon: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></svg>,
    },
  ];
}
