'use client';

// "Checkpoints" strategy modal — opened from the artifact menu's
// Checkpoint ▸ Configure strategy (enabled once the node is marked a
// checkpoint). Centered overlay (ReadModeExampleModal pattern) with an
// info banner + a radio list of retention strategies for the node's
// intermediate checkpoint results. Save persists the choice into
// spec.checkpointStrategies; the deploy worker materialises it (P4b —
// see lib/workers/pipelines/checkpoint-ephemeral.ts).

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Info, ArrowUpRight } from 'lucide-react';
import { renderIconByName } from './../modelmanager/objecttype/IconColorPicker';
import type { CheckpointStrategy } from '@/lib/pipelines/checkpointStrategy';
import styles from './checkpointStrategyModal.module.css';

interface Strategy {
  id: CheckpointStrategy;
  label: string;
  badge?: { text: string; tone: 'default' | 'fastest' };
  desc: string;
  warning?: string;
}

const STRATEGIES: Strategy[] = [
  {
    id: 'disk',
    label: 'Save in short-term disk',
    badge: { text: 'Default', tone: 'default' },
    desc: 'Keep a frozen snapshot of this checkpoint, retained across builds so a later build can resume from it instead of recomputing. Cleared once a newer deploy replaces it.',
  },
  {
    id: 'memory',
    label: 'Save in memory',
    desc: 'Keep a frozen snapshot only for the duration of this build, then discard it the moment the build finishes — nothing is retained for the next build.',
  },
  {
    id: 'output',
    label: 'Save as output dataset',
    desc: 'Store latest transaction results in a dataset that will be created when first deployed. Once saved, this can be configured in the Outputs side panel.',
  },
];

interface Props {
  open: boolean;
  /** The checkpointed artifact's display name + glyph, shown in the
   *  "Checkpointing strategy for …" heading. */
  artifactName: string;
  artifactIcon: React.ReactNode;
  /** The node's currently-persisted strategy (drives the pre-selected
   *  radio when the modal opens). */
  initialStrategy: CheckpointStrategy;
  /** Persist the chosen strategy (writes into spec.checkpointStrategies).
   *  Choosing 'output' also spawns a deliberate pipeline_output node (the
   *  caller does the spawn — this just reports the choice). */
  onSave: (strategy: CheckpointStrategy) => void;
  onClose: () => void;
  /** Whether the checkpoint has a materialised source dataset (i.e. it's
   *  been applied). When false the 'output' option shows an "apply first"
   *  hint and saving won't spawn the output dataset yet. Defaults true. */
  outputAvailable?: boolean;
  /** Opens the Outputs side panel on the checkpoint's existing output node.
   *  Provided ONLY when such a node already exists → enables the Edit
   *  button; undefined → Edit is disabled (Save creates it first). */
  onEditOutput?: () => void;
}

export default function CheckpointStrategyModal({ open, artifactName, artifactIcon, initialStrategy, onSave, onClose, outputAvailable = true, onEditOutput }: Props) {
  const [selected, setSelected] = useState<CheckpointStrategy>(initialStrategy);

  // Re-sync the radio to the node's persisted strategy each time the
  // modal opens (it's mounted-but-hidden between opens, and reused
  // across different nodes).
  useEffect(() => { if (open) setSelected(initialStrategy); }, [open, initialStrategy]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div className={styles.overlay} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={styles.modal} role="dialog" aria-modal="true" aria-label="Checkpoints">
        <div className={styles.header}>
          <span className={styles.headerIcon}>{renderIconByName('flag', 16, '#475569')}</span>
          <span className={styles.title}>Checkpoints</span>
          <button type="button" className={styles.close} onClick={onClose} aria-label="Close">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className={styles.body}>
          <div className={styles.banner}>
            <Info size={15} className={styles.bannerIcon} />
            <span>Outputs using the same checkpointed node must be in the same job grouping for the checkpoint to take effect</span>
          </div>

          <div className={styles.section}>
            <div className={styles.sectionTitle}>
              <span>Checkpointing strategy for</span>
              <span className={styles.artifactChip}>
                <span className={styles.artifactIcon}>{artifactIcon}</span>
                <span className={styles.artifactName}>{artifactName}</span>
              </span>
            </div>
            <p className={styles.sectionHint}>Select a method to store intermediate checkpoint results</p>

            <div className={styles.options}>
              {STRATEGIES.map((s) => {
                const active = selected === s.id;
                return (
                  <label key={s.id} className={`${styles.option} ${active ? styles.optionActive : ''}`}>
                    <input
                      type="radio"
                      name="checkpoint-strategy"
                      className={styles.radio}
                      checked={active}
                      onChange={() => setSelected(s.id)}
                    />
                    <span className={styles.optionBody}>
                      <span className={styles.optionLabelRow}>
                        <span className={styles.optionLabel}>{s.label}</span>
                        {s.badge && (
                          <span className={`${styles.badge} ${s.badge.tone === 'fastest' ? styles.badgeFastest : styles.badgeDefault}`}>
                            {s.badge.text}
                          </span>
                        )}
                      </span>
                      <span className={styles.optionDesc}>{s.desc}</span>
                      {s.warning && (
                        <span className={styles.warnBox}>
                          <span className={styles.warnIcon}>{renderIconByName('warning-sign', 14, '#d9822b')}</span>
                          {s.warning}
                        </span>
                      )}
                      {s.id === 'output' && active && (
                        outputAvailable ? (
                          <span className={styles.outputRow}>
                            <span className={styles.outputIcon}>{renderIconByName('th-add', 16, '#2D8659')}</span>
                            <span className={styles.outputName}>Checkpoint for {artifactName}</span>
                            <button
                              type="button"
                              className={styles.outputEdit}
                              disabled={!onEditOutput}
                              onClick={(e) => { e.preventDefault(); onEditOutput?.(); }}
                              title={onEditOutput ? 'Configure in the Outputs side panel' : 'Save to create the output dataset, then configure it here'}
                            >
                              <ArrowUpRight size={13} />
                              <span>Edit</span>
                            </button>
                          </span>
                        ) : (
                          <span className={styles.warnBox}>
                            <span className={styles.warnIcon}>{renderIconByName('warning-sign', 14, '#d9822b')}</span>
                            Apply this checkpoint first — its output dataset is created from the applied result.
                          </span>
                        )
                      )}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        </div>

        <div className={styles.footer}>
          <button type="button" className={styles.cancelBtn} onClick={onClose}>Cancel</button>
          <button type="button" className={styles.saveBtn} onClick={() => { onSave(selected); onClose(); }}>Save</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
