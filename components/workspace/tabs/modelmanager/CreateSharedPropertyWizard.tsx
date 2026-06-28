// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/CreateSharedPropertyWizard.tsx
// 3-step wizard to create a shared property (Ontology Manager style):
//   1) Metadata       — name, description, aliases, API name
//   2) Configuration  — base type, allow multiple, visibility, require values
//   3) Save location  — project / folder
// Shell, steps rail, footer and text inputs reuse modelmanager.module.css;
// the bespoke controls live in sharedproperty.module.css.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import styles from './modelmanager.module.css';
import sp from './sharedproperty.module.css';
import { renderIconByName, renderDataTypeIcon, getOntologyTypes, isArrayAllowed } from './objecttype/IconColorPicker';
import { getTypeLabel } from '@/lib/types/base-types';
import ProjectLocationPicker, { type LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import { useFavoriteLocation } from '@/components/workspace/tabs/projects/useFavoriteLocation';
import FolderChipIcon from '@/components/workspace/shared/FolderChipIcon';
import ButtonSpinner from '@/components/workspace/shared/ButtonSpinner';
import { useCreateAutosave } from '@/lib/projects/useCreateAutosave';

// ── Types ──
export interface SharedPropertyConfig {
  metadata: { name: string; description: string; aliases: string[]; apiName: string };
  configuration: {
    baseType: string;
    allowMultiple: boolean;
    visibility: 'normal' | 'prominent' | 'hidden';
    requireValues: boolean;
  };
  saveLocation: { projectId: string; projectName: string; folderId: string | null; folderPath: string } | null;
}

interface Props {
  userId: string;
  onClose: () => void;
  onComplete?: (config: SharedPropertyConfig) => void;
  /** Prefill the wizard (e.g. when converting an existing property). */
  initialName?: string;
  initialBaseType?: string;
  /** Pre-populated save location (the +New deep-create seed). When present it
   *  wins over the workspace favorite-location default; absence = favorite. */
  initialLocation?: SharedPropertyConfig['saveLocation'];
}

const STEPS = [
  { id: 'metadata', label: 'Metadata', number: 1 },
  { id: 'configuration', label: 'Configuration', number: 2 },
  { id: 'location', label: 'Save location', number: 3 },
] as const;
type StepId = typeof STEPS[number]['id'];

const VISIBILITY: { id: SharedPropertyConfig['configuration']['visibility']; label: string; icon: string; sub: string }[] = [
  { id: 'normal', label: 'Normal', icon: 'eye-on', sub: 'Shown wherever the property appears' },
  { id: 'prominent', label: 'Prominent', icon: 'star', sub: 'Surfaced first, above other properties' },
  { id: 'hidden', label: 'Hidden', icon: 'eye-off', sub: 'Available but not shown by default' },
];

// camelCase API-name suggestion from a display name
function toApiName(name: string): string {
  const parts = name.trim().split(/[^A-Za-z0-9]+/).filter(Boolean);
  if (parts.length === 0) return '';
  return parts
    .map((w, i) => (i === 0 ? w.charAt(0).toLowerCase() + w.slice(1) : w.charAt(0).toUpperCase() + w.slice(1)))
    .join('');
}

// Small circled "?" with a native tooltip
function Help({ text }: { text: string }) {
  return (
    <span className={sp.help} title={text} aria-label={text}>
      {renderIconByName('help', 13, 'currentColor')}
    </span>
  );
}

export default function CreateSharedPropertyWizard({ userId, onClose, onComplete, initialName, initialBaseType, initialLocation = null }: Props) {
  const [currentStep, setCurrentStep] = useState<StepId>('metadata');

  // Metadata
  const [name, setName] = useState(initialName ?? '');
  const [description, setDescription] = useState('');
  const [aliases, setAliases] = useState('');
  const [apiName, setApiName] = useState(initialName ? toApiName(initialName) : '');
  const [apiNameEdited, setApiNameEdited] = useState(false);

  // Configuration
  const [baseType, setBaseType] = useState(initialBaseType ?? 'String');
  const [allowMultiple, setAllowMultiple] = useState(false);
  const [visibility, setVisibility] = useState<SharedPropertyConfig['configuration']['visibility']>('normal');
  const [requireValues, setRequireValues] = useState(false);

  // Save location
  const [saveLocation, setSaveLocation] = useState<SharedPropertyConfig['saveLocation']>(initialLocation);
  const [showPicker, setShowPicker] = useState(false);

  const { favorite } = useFavoriteLocation(userId);
  // Seeded +New flow pre-populates the location itself; don't override with
  // the favorite default. Manual Browse still overrides either source.
  useEffect(() => { if (favorite && !saveLocation && !initialLocation) setSaveLocation(favorite); }, [favorite, saveLocation, initialLocation]);

  const { markDone } = useCreateAutosave({
    enabled: name.trim().length > 0 && !!saveLocation?.projectId,
    type: 'shared_property',
    name,
    projectId: saveLocation?.projectId ?? null,
    folderId: saveLocation?.folderId ?? null,
  });

  // Dropdowns
  const [baseOpen, setBaseOpen] = useState(false);
  const [visOpen, setVisOpen] = useState(false);
  const visBtnRef = useRef<HTMLButtonElement>(null);
  const [visPos, setVisPos] = useState<{ top: number; left: number; width: number } | null>(null);

  const [submitting, setSubmitting] = useState(false);

  const currentIdx = STEPS.findIndex(s => s.id === currentStep);
  const isLast = currentStep === 'location';

  const updateName = useCallback((val: string) => {
    setName(val);
    if (!apiNameEdited) setApiName(toApiName(val));
  }, [apiNameEdited]);

  const hasName = name.trim().length > 0;
  const canAdvance = currentStep === 'metadata' ? hasName : true;
  const canCreate = hasName && !!saveLocation;

  const handleNext = useCallback(() => {
    if (!isLast) {
      setCurrentStep(STEPS[currentIdx + 1].id);
      return;
    }
    if (!canCreate || submitting) return;
    setSubmitting(true);
    markDone();
    onComplete?.({
      metadata: {
        name: name.trim(),
        description: description.trim(),
        aliases: aliases.split(',').map(a => a.trim()).filter(Boolean),
        apiName: (apiName.trim() || toApiName(name)),
      },
      configuration: { baseType, allowMultiple: allowMultiple && isArrayAllowed(baseType), visibility, requireValues },
      saveLocation,
    });
  }, [isLast, currentIdx, canCreate, submitting, name, description, aliases, apiName, baseType, allowMultiple, visibility, requireValues, saveLocation, onComplete, markDone]);

  const handleBack = useCallback(() => {
    if (currentIdx > 0) setCurrentStep(STEPS[currentIdx - 1].id);
  }, [currentIdx]);

  const goToStep = useCallback((id: StepId) => {
    const idx = STEPS.findIndex(s => s.id === id);
    if (idx < currentIdx) setCurrentStep(id);
  }, [currentIdx]);

  const openVis = useCallback(() => {
    const r = visBtnRef.current?.getBoundingClientRect();
    if (r) setVisPos({ top: r.bottom + 4, left: r.left, width: Math.max(r.width, 220) });
    setVisOpen(true);
    setBaseOpen(false);
  }, []);

  const handleSelectLocation = useCallback((loc: LocationSelection) => {
    setSaveLocation({ projectId: loc.projectId, projectName: loc.projectName, folderId: loc.folderId, folderPath: loc.folderPath });
    setShowPicker(false);
  }, []);

  const handleClose = useCallback(() => {
    markDone();
    onClose();
  }, [markDone, onClose]);

  const visMeta = useMemo(() => VISIBILITY.find(v => v.id === visibility)!, [visibility]);

  return (
    <div className={styles.wizOverlay} onClick={e => { if (e.target === e.currentTarget) handleClose(); }}>
      <div className={styles.wizModal}>
        {/* Header */}
        <div className={styles.wizHeader}>
          <span className={styles.wizHeaderTitle}>Create shared property</span>
          <button className={styles.wizHeaderClose} onClick={handleClose}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className={styles.wizBody}>
          {/* Steps rail */}
          <div className={styles.wizSteps}>
            {STEPS.map((step, idx) => {
              const isCurrent = step.id === currentStep;
              const isDone = idx < currentIdx;
              return (
                <div
                  key={step.id}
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

          {/* Content */}
          <div className={styles.wizContent}>
            <div className={styles.wizContentInner}>
              {currentStep === 'metadata' && (
                <>
                  <div className={styles.wizStepLabel}>STEP 1</div>
                  <h2 className={styles.wizStepTitle}>Metadata</h2>
                  <p className={styles.wizStepDesc}>Give your shared property meaningful metadata that will help others make best use of it</p>

                  <div className={sp.field}>
                    <div className={sp.labelRow}><span className={sp.label}>Name</span></div>
                    <input className={styles.defInput} value={name} onChange={e => updateName(e.target.value)} placeholder="Give your shared property a name" autoFocus spellCheck={false} />
                  </div>

                  <div className={sp.field}>
                    <div className={sp.labelRow}><span className={sp.label}>Description</span></div>
                    <textarea className={styles.defInput} value={description} onChange={e => setDescription(e.target.value)} placeholder="Give your shared property a description" rows={2} style={{ resize: 'vertical', minHeight: 60 }} spellCheck={false} />
                  </div>

                  <div className={sp.field}>
                    <div className={sp.labelRow}>
                      <span className={sp.label}>Aliases</span>
                      <Help text="Alternative names used when searching for this shared property. Separate with commas." />
                    </div>
                    <input className={styles.defInput} value={aliases} onChange={e => setAliases(e.target.value)} placeholder="Give your shared property alternative names" spellCheck={false} />
                  </div>

                  <div className={sp.field}>
                    <div className={sp.labelRow}>
                      <span className={sp.label}>API Name</span>
                      <Help text="How to refer to this shared property in code and APIs. Defaults from the name." />
                    </div>
                    <input
                      className={styles.defInput}
                      value={apiName}
                      onChange={e => { setApiName(e.target.value); setApiNameEdited(true); }}
                      placeholder="Specify how to refer to this shared property in code"
                      spellCheck={false}
                    />
                  </div>
                </>
              )}

              {currentStep === 'configuration' && (
                <>
                  <div className={styles.wizStepLabel}>STEP 2</div>
                  <h2 className={styles.wizStepTitle}>Configuration</h2>

                  {/* Base type */}
                  <div className={sp.field}>
                    <div className={sp.labelRow}><span className={sp.label}>Base type</span></div>
                    <div className={sp.selectWrap}>
                      {baseOpen && <div className={sp.backdrop} onClick={() => setBaseOpen(false)} />}
                      <button type="button" className={`${sp.select} ${baseOpen ? sp.selectOpen : ''}`} onClick={() => { setBaseOpen(v => !v); setVisOpen(false); }}>
                        <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>{renderDataTypeIcon(baseType, 15)}</span>
                        <span className={sp.selectText}>{getTypeLabel(baseType)}</span>
                        <svg className={`${sp.chevron} ${baseOpen ? sp.chevronOpen : ''}`} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="6 9 12 15 18 9" /></svg>
                      </button>
                      {baseOpen && (
                        <div className={sp.dropdown}>
                          {(() => {
                            let lastGroup = '';
                            return getOntologyTypes().map(bt => {
                              const showGroup = bt.group !== lastGroup;
                              lastGroup = bt.group;
                              return (
                                <React.Fragment key={bt.value}>
                                  {showGroup && <div className={sp.group}>{bt.group}</div>}
                                  <button type="button" className={`${sp.option} ${bt.value === baseType ? sp.optionActive : ''}`} onClick={() => { setBaseType(bt.value); setBaseOpen(false); }}>
                                    <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>{renderDataTypeIcon(bt.value, 14)}</span>
                                    <span className={sp.optionLabel}>{bt.label ?? bt.value}</span>
                                    {bt.value === baseType && (
                                      <svg className={sp.optionCheck} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2.5" strokeLinecap="round"><polyline points="20 6 9 17 4 12" /></svg>
                                    )}
                                  </button>
                                </React.Fragment>
                              );
                            });
                          })()}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Allow multiple */}
                  <div className={sp.field}>
                    <div className={sp.toggleRow}>
                      <div className={sp.toggleMain}>
                        <div className={sp.labelRow} style={{ marginBottom: 0 }}>
                          <span className={sp.label}>Allow multiple</span>
                          <Help text="Let this shared property hold a list of values rather than a single one." />
                        </div>
                      </div>
                      <button type="button" className={`${sp.toggle} ${allowMultiple && isArrayAllowed(baseType) ? sp.toggleOn : ''}`} onClick={() => { if (isArrayAllowed(baseType)) setAllowMultiple(v => !v); }} disabled={!isArrayAllowed(baseType)} title={isArrayAllowed(baseType) ? undefined : 'Vector and Time series cannot be lists'} aria-pressed={allowMultiple && isArrayAllowed(baseType)} aria-label="Allow multiple">
                        <span className={sp.toggleThumb} />
                      </button>
                    </div>
                  </div>

                  {/* Visibility */}
                  <div className={sp.field}>
                    <div className={sp.labelRow}><span className={sp.label}>Visibility</span></div>
                    <div className={sp.visWrap}>
                      <button ref={visBtnRef} type="button" className={`${sp.visBtn} ${visOpen ? sp.visBtnOpen : ''}`} onClick={() => (visOpen ? setVisOpen(false) : openVis())}>
                        {renderIconByName(visMeta.icon, 13, '#2d72d2')}
                        {visMeta.label}
                        <svg className={`${sp.chevron} ${visOpen ? sp.chevronOpen : ''}`} width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="6 9 12 15 18 9" /></svg>
                      </button>
                    </div>
                  </div>

                  {/* Require values */}
                  <div className={sp.field} style={{ marginBottom: 0 }}>
                    <div className={sp.labelRow}><span className={sp.label}>Require values</span></div>
                    <p className={sp.requireDesc}>
                      If enabled, this property cannot receive null values from its backing column or user edits.
                      Actions with parameters containing null values will also fail to submit.
                    </p>
                    <div className={sp.toggleRow}>
                      <div className={sp.toggleMain}><span className={sp.label}>Require values</span></div>
                      <button type="button" className={`${sp.toggle} ${requireValues ? sp.toggleOn : ''}`} onClick={() => setRequireValues(v => !v)} aria-pressed={requireValues} aria-label="Require values">
                        <span className={sp.toggleThumb} />
                      </button>
                    </div>
                  </div>
                </>
              )}

              {currentStep === 'location' && (
                <>
                  <div className={styles.wizStepLabel}>STEP 3</div>
                  <h2 className={styles.wizStepTitle}>Save location</h2>
                  <p className={styles.wizStepDesc}>Select the project and folder to save this shared property to</p>

                  <div className={styles.locationSelector}>
                    <div className={styles.locationDisplay}>
                      {saveLocation ? (
                        <div className={styles.locationSelected}>
                          <FolderChipIcon folderId={saveLocation.folderId} />
                          <span className={styles.locationName}>{saveLocation.folderPath || saveLocation.projectName}</span>
                        </div>
                      ) : (
                        <div className={styles.locationEmpty}>
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                            <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
                          </svg>
                          <span>No location selected</span>
                        </div>
                      )}
                    </div>
                    <button className={styles.locationBrowseBtn} onClick={() => setShowPicker(true)}>
                      <FolderChipIcon size={14} />
                      Select folder
                    </button>
                  </div>
                </>
              )}
            </div>

            {/* Footer */}
            <div className={styles.wizFooter}>
              {currentIdx > 0 && <button className={styles.wizFooterBtn} onClick={handleBack}>Back</button>}
              <button
                className={`${styles.wizFooterBtn} ${isLast ? styles.wizFooterBtnCreate : styles.wizFooterBtnPrimary}`}
                onClick={handleNext}
                disabled={(isLast ? !canCreate : !canAdvance) || submitting}
              >
                {submitting ? <ButtonSpinner /> : (isLast ? 'Create' : 'Next')}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Visibility dropdown — portal so it is never clipped by the modal */}
      {visOpen && visPos && typeof document !== 'undefined' && createPortal(
        <>
          <div className={sp.backdrop} style={{ zIndex: 2000 }} onClick={() => setVisOpen(false)} />
          <div className={sp.visDropdown} style={{ position: 'fixed', top: visPos.top, left: visPos.left, minWidth: visPos.width, zIndex: 2001 }}>
            {VISIBILITY.map(v => (
              <button key={v.id} type="button" className={`${sp.option} ${v.id === visibility ? sp.optionActive : ''}`} onClick={() => { setVisibility(v.id); setVisOpen(false); }}>
                <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>{renderIconByName(v.icon, 14, v.id === visibility ? '#2d72d2' : 'var(--ws-text-secondary, #57606a)')}</span>
                <span className={sp.optionLabel}>
                  {v.label}
                  <span className={sp.visOptionSub}>{v.sub}</span>
                </span>
                {v.id === visibility && (
                  <svg className={sp.optionCheck} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2.5" strokeLinecap="round"><polyline points="20 6 9 17 4 12" /></svg>
                )}
              </button>
            ))}
          </div>
        </>,
        document.body,
      )}

      {/* Folder picker — portal so it isn't clipped by the modal */}
      {showPicker && typeof document !== 'undefined' && createPortal(
        <div style={{ position: 'fixed', inset: 0, zIndex: 2000 }}>
          <ProjectLocationPicker
            userId={userId}
            onSelect={handleSelectLocation}
            onClose={() => setShowPicker(false)}
            title="Select folder for shared property"
          />
        </div>,
        document.body,
      )}
    </div>
  );
}
