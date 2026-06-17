'use client';

import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useUser } from '@clerk/nextjs';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import ProjectLocationPicker, {
  type LocationSelection,
} from '../projects/ProjectLocationPicker';
import { useFavoriteLocation } from '../projects/useFavoriteLocation';
import { useCreateAutosave } from '@/lib/projects/useCreateAutosave';
import ButtonSpinner from '@/components/workspace/shared/ButtonSpinner';
import styles from './pipelines.module.css';
import AppTopBar from '@/components/workspace/shared/AppTopBar';
import type { CreatePipelineInput, PipelineRow } from './PipelinesTab';

type Kind = PipelineRow['kind'];
type Compute = PipelineRow['compute'];

interface Props {
  onBack: () => void;
  onCreate: (input: CreatePipelineInput) => Promise<boolean>;
  creating: boolean;
  /** Pre-seeded destination from a +New deep-link (Project & Files). When
   *  present it pre-populates the location INSTEAD OF the useFavoriteLocation
   *  default; the picker stays available as a manual override. */
  createLocation?: { projectId: string; folderId: string | null; folderName: string | null } | null;
}

function PlayIcon({ size = 18, color = '#9ca3af' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden focusable="false">
      <path d="M3.5 2.2v11.6c0 .55.62.87 1.07.55l8.86-5.8a.66.66 0 000-1.1L4.57 1.65a.66.66 0 00-1.07.55z" fill={color} />
    </svg>
  );
}

function defaultName(): string {
  const d = new Date();
  const fmt = d.toLocaleString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true,
  });
  return `New pipeline (${fmt})`;
}

export default function CreatePipelineView({ onBack, onCreate, creating, createLocation }: Props) {
  const { user } = useUser();
  const userId = user?.id ?? '';

  // Seed the location from a +New deep-link when present. The POST only reads
  // projectId/folderId, so a best-effort folderPath label is enough; the
  // picker overwrites all four fields if the user re-selects.
  const seededLocation: LocationSelection | null = createLocation
    ? {
        projectId: createLocation.projectId,
        projectName: '',
        folderId: createLocation.folderId,
        folderPath: createLocation.folderName ?? '/',
      }
    : null;

  const [name, setName] = useState<string>(defaultName());
  const [kind, setKind] = useState<Kind>('batch');
  const [compute, setCompute] = useState<Compute>('standard');
  const [location, setLocation] = useState<LocationSelection | null>(seededLocation);
  const [showPicker, setShowPicker] = useState(false);

  const { favorite } = useFavoriteLocation(userId);
  // The favorite is only a fallback default — never override a deep-link seed
  // (createLocation) nor a manual pick already in `location`.
  useEffect(() => { if (favorite && !location && !createLocation) setLocation(favorite); }, [favorite, location, createLocation]);

  const { markDone } = useCreateAutosave({
    enabled: name.trim().length > 0 && !!location?.projectId,
    type: 'pipeline',
    name,
    projectId: location?.projectId ?? null,
    folderId: location?.folderId ?? null,
  });

  const canCreate = !creating && name.trim().length > 0 && location !== null;

  const handleBack = () => {
    markDone();
    onBack();
  };

  const handleSubmit = async () => {
    if (!canCreate || !location) return;
    const ok = await onCreate({
      projectId: location.projectId,
      parentId: location.folderId,
      name: name.trim(),
      kind,
      compute,
    });
    if (ok) markDone();
  };

  return (
    <div className={styles.appFrame}>
      <AppTopBar icon="flow-branch" iconColor="#3b82f6" title="Pipeline Builder" shadedIcon />
      <div className={styles.shell}>
      <div className={styles.formInner}>
        <header className={styles.formHeader}>
          <h1 className={styles.formTitle}>Create new pipeline</h1>
          <p className={styles.formSubtitle}>Get started on transforming your data with a new pipeline</p>
        </header>

        <section className={styles.formCard}>
          <div className={styles.cardLabel}>Name and location</div>
          <div className={styles.nameRow}>
            <div className={styles.nameInputWrap}>
              <span className={styles.nameInputIcon}>
                {renderIconByName('flow-branch', 14, '#3b82f6')}
              </span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={styles.nameInput}
                placeholder="New pipeline"
              />
            </div>
            <button
              type="button"
              className={styles.primaryBtn}
              onClick={() => setShowPicker(true)}
              disabled={!userId}
            >
              <span className={styles.btnIcon}>{renderIconByName('folder-open', 14, '#fff')}</span>
              Select location
            </button>
            <button type="button" className={styles.outlineBtn} onClick={() => setShowPicker(true)} disabled={!userId}>
              <span className={styles.btnIcon}>{renderIconByName('folder-new', 14, '#374151')}</span>
              Create project
            </button>
          </div>
          <div className={location ? styles.locationOk : styles.locationHint}>
            {location ? location.folderPath : 'No location selected'}
          </div>
        </section>

        <section className={styles.formCard}>
          <div className={styles.cardLabel}>Configuration</div>

          <div className={styles.tileRow2}>
            <button
              type="button"
              onClick={() => setKind('batch')}
              className={`${styles.tile} ${kind === 'batch' ? styles.tileSelected : ''}`}
              aria-pressed={kind === 'batch'}
            >
              <div className={styles.tileIcon}>{renderIconByName('th', 18, '#3b82f6')}</div>
              <div className={styles.tileBody}>
                <div className={styles.tileTitle}>Batch pipeline</div>
                <div className={styles.tileDesc}>Builds and transforms entire datasets on each deploy. For data that is ingested periodically.</div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setKind('streaming')}
              className={`${styles.tile} ${kind === 'streaming' ? styles.tileSelected : ''}`}
              aria-pressed={kind === 'streaming'}
            >
              <div className={styles.tileIcon}><PlayIcon size={18} color="#9ca3af" /></div>
              <div className={styles.tileBody}>
                <div className={styles.tileTitle}>Streaming pipeline</div>
                <div className={styles.tileDesc}>Transforms data continuously as new data is made available. For high frequency ingestion.</div>
              </div>
            </button>
          </div>

          {kind === 'batch' && (
            <div className={styles.subCard}>
              <div className={styles.subHeaderRow}>
                <span className={styles.subLabel}>Select batch compute</span>
                <a href="#" className={styles.compareLink} onClick={(e) => e.preventDefault()}>Compare types</a>
              </div>

              <div className={styles.tileRow3}>
                <button
                  type="button"
                  onClick={() => setCompute('standard')}
                  className={`${styles.tile} ${compute === 'standard' ? styles.tileSelected : ''}`}
                  aria-pressed={compute === 'standard'}
                >
                  <div className={styles.tileTopRow}>
                    <div className={styles.tileIconSm}>{renderIconByName('chart', 16, '#3b82f6')}</div>
                    <span className={styles.badgeDefault}>Default</span>
                  </div>
                  <div className={styles.tileTitle}>Standard</div>
                  <div className={styles.tileDesc}>Build your pipelines using advanced expressions. Backed by Spark.</div>
                </button>

                <button
                  type="button"
                  onClick={() => setCompute('faster')}
                  className={`${styles.tile} ${compute === 'faster' ? styles.tileSelected : ''}`}
                  aria-pressed={compute === 'faster'}
                >
                  <div className={styles.tileTopRow}>
                    <div className={styles.tileIconSm}>{renderIconByName('flash', 16, '#3b82f6')}</div>
                    <span className={styles.badgeNew}>New</span>
                  </div>
                  <div className={styles.tileTitle}>Faster</div>
                  <div className={styles.tileDesc}>
                    Speed up your pipelines and save compute. Backed by DataFusion.{' '}
                    <a href="#" className={styles.inlineLink} onClick={(e) => e.preventDefault()}>Learn More</a>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setCompute('external')}
                  className={`${styles.tile} ${compute === 'external' ? styles.tileSelected : ''}`}
                  aria-pressed={compute === 'external'}
                >
                  <div className={styles.tileTopRow}>
                    <div className={styles.tileIconSm}>{renderIconByName('send-to', 16, '#3b82f6')}</div>
                    <span className={styles.badgeSpacer} />
                  </div>
                  <div className={styles.tileTitle}>External</div>
                  <div className={styles.tileDesc}>
                    Build your pipelines using external compute platforms.{' '}
                    <a href="#" className={styles.inlineLink} onClick={(e) => e.preventDefault()}>Learn More</a>
                  </div>
                </button>
              </div>
            </div>
          )}
        </section>

        <footer className={styles.formFooter}>
          <button type="button" className={styles.outlineBtn} onClick={handleBack} disabled={creating}>
            <span className={styles.btnIcon}>{renderIconByName('chevron-left', 14, '#374151')}</span>
            Back
          </button>
          <button
            type="button"
            disabled={!canCreate}
            className={`${styles.primaryBtn} ${styles.primaryBtnGreen}`}
            onClick={handleSubmit}
          >
            {creating ? <ButtonSpinner /> : 'Create pipeline'}
          </button>
        </footer>
      </div>

      {showPicker && typeof document !== 'undefined' && createPortal(
        <div style={{ position: 'fixed', inset: 0, zIndex: 400 }}>
          <ProjectLocationPicker
            userId={userId}
            title="Choose pipeline location"
            onSelect={(loc) => { setLocation(loc); setShowPicker(false); }}
            onClose={() => setShowPicker(false)}
          />
        </div>,
        document.body,
      )}
      </div>
    </div>
  );
}
