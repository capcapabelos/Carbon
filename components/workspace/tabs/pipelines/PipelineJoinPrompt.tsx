'use client';

import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import styles from './pipelineJoinPrompt.module.css';

// Kind discriminator for the chip's icon + colour. `'dataset'` keeps
// the legacy behaviour (BP `th` in DATASET_COLOR via renderDatasetIcon);
// the other three render the family glyph + hue we use elsewhere on
// the canvas so the Right slot reads instantly as the artifact you
// just clicked.
export type JoinEntryKind = 'dataset' | 'transform_path' | 'pipeline_join' | 'pipeline_split' | 'model';

export interface JoinDatasetEntry {
  /** UUID of the actual dataset to join against — either a raw dataset
   *  id or an upstream artifact's `output_dataset_id` / branch output. */
  id: string;
  /** Label shown in the chip. Already enriched per kind by the caller
   *  (e.g. "Split (2) · True" for a split branch). */
  display: string;
  /** Artifact family driving the chip icon. Optional for backwards
   *  compatibility — undefined falls back to the dataset glyph. */
  kind?: JoinEntryKind;
  /** For split branches: WHICH branch produced this entry. Lets the
   *  prompt render a toggle so the user can switch between True
   *  (matched) and False (unmatched) without re-clicking the node.
   *  Always undefined for non-split entries. */
  sourceHandle?: 'matched' | 'unmatched';
}

// Family hues — mirror the artifact constants in PipelineCanvas.tsx /
// the canvas hover island. Kept inline here so this component stays
// self-contained.
const TINT: Record<JoinEntryKind, string | undefined> = {
  dataset:        undefined,           // dataset uses its own helper
  transform_path: '#7C3AED',           // violet-600
  pipeline_join:  '#166534',           // green-800 (shared with Split)
  pipeline_split: '#166534',           // green-800
  model:          '#8B5CF6',           // violet-500 (ML family)
};

const GLYPH: Record<Exclude<JoinEntryKind, 'dataset'>, string> = {
  transform_path: 'path',
  pipeline_join:  'join-table',
  pipeline_split: 'split-columns',
  model:          'learning',
};

function renderChipIcon(kind: JoinEntryKind | undefined) {
  if (!kind || kind === 'dataset') return renderDatasetIcon(12);
  return renderIconByName(GLYPH[kind], 12, TINT[kind]);
}

interface Props {
  left: JoinDatasetEntry;
  right: JoinDatasetEntry | null;
  onStart: () => void;
  onClose: () => void;
  /** Fired when the user picks a branch from the split Right dropdown.
   *  Parent updates the join-side branch state and `joinRight`
   *  recomputes with the matching output id. Optional — the dropdown
   *  only renders when this is provided AND the right is a split. */
  onSelectRightBranch?: (branch: 'matched' | 'unmatched') => void;
  /** Name of a clicked operator (transform/split/join) that can't be a join
   *  input yet because it isn't applied — surfaced as an "Apply first" hint in
   *  the Right slot so the click isn't a silent no-op. */
  rightBlockedName?: string | null;
}

export default function PipelineJoinPrompt({
  left, right, onStart, onClose, onSelectRightBranch, rightBlockedName,
}: Props) {
  const enabled = !!right;
  const rightIsSplit = right?.kind === 'pipeline_split';

  // Local open/closed for the True/False dropdown. Click-outside
  // closes it; pressing Escape also closes. Lives only here because
  // it's a pure UI affordance — the parent owns the actual branch
  // state via `onSelectRightBranch`.
  const [branchMenuOpen, setBranchMenuOpen] = useState(false);
  const dropdownRef = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (!branchMenuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (!dropdownRef.current) return;
      if (!dropdownRef.current.contains(e.target as Node)) {
        setBranchMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBranchMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [branchMenuOpen]);

  // Reset the dropdown if the user replaces Right (e.g. clicks a
  // different node) — keeps the chip-and-menu in sync.
  useEffect(() => { setBranchMenuOpen(false); }, [right?.id]);

  const handlePick = (branch: 'matched' | 'unmatched') => {
    onSelectRightBranch?.(branch);
    setBranchMenuOpen(false);
  };

  return (
    <div className={styles.root} role="status" aria-live="polite">
      <div className={styles.body}>
        <p className={styles.text}>
          Select another table on the graph to start configuring the join.
        </p>
        <div className={styles.tables}>
          <div className={styles.tableRow}>
            <span className={styles.tableLabel}>Left:</span>
            <span className={styles.chip} title={left.display}>
              <span className={styles.chipIcon}>{renderChipIcon(left.kind)}</span>
              <span className={styles.chipName}>{left.display}</span>
            </span>
          </div>
          <div className={styles.tableRow}>
            <span className={styles.tableLabel}>Right:</span>
            {right ? (
              <span className={styles.chip} title={right.display}>
                <span className={styles.chipIcon}>{renderChipIcon(right.kind)}</span>
                <span className={styles.chipName}>{right.display.replace(/ · (True|False)$/, '')}</span>
                {rightIsSplit && onSelectRightBranch && (
                  // Dropdown menu for splits — opens to a tiny True /
                  // False list rather than just toggling, so the
                  // current branch is always visible AND the user
                  // can pick directly without cycling.
                  <span ref={dropdownRef} className={styles.branchDropdown}>
                    <button
                      type="button"
                      className={styles.branchDropdownTrigger}
                      onClick={() => setBranchMenuOpen((v) => !v)}
                      aria-haspopup="menu"
                      aria-expanded={branchMenuOpen}
                      aria-label="Change branch"
                    >
                      <span className={styles.branchDropdownLabel}>
                        {right.sourceHandle === 'unmatched' ? 'False' : 'True'}
                      </span>
                      <span className={styles.branchDropdownCaret}>▾</span>
                    </button>
                    {branchMenuOpen && (
                      <div className={styles.branchDropdownMenu} role="menu">
                        <button
                          type="button"
                          role="menuitemradio"
                          aria-checked={right.sourceHandle !== 'unmatched'}
                          className={`${styles.branchDropdownItem} ${right.sourceHandle !== 'unmatched' ? styles.branchDropdownItemActive : ''}`}
                          onClick={() => handlePick('matched')}
                        >
                          True
                        </button>
                        <button
                          type="button"
                          role="menuitemradio"
                          aria-checked={right.sourceHandle === 'unmatched'}
                          className={`${styles.branchDropdownItem} ${right.sourceHandle === 'unmatched' ? styles.branchDropdownItemActive : ''}`}
                          onClick={() => handlePick('unmatched')}
                        >
                          False
                        </button>
                      </div>
                    )}
                  </span>
                )}
              </span>
            ) : rightBlockedName ? (
              <span
                className={styles.placeholder}
                style={{ color: '#b45309' }}
                title={`"${rightBlockedName}" has no output yet — apply it first to join against it.`}
              >
                Apply “{rightBlockedName}” first
              </span>
            ) : (
              <span className={styles.placeholder}>Select on graph</span>
            )}
          </div>
        </div>
      </div>
      <div className={styles.actions}>
        <button
          type="button"
          className={`${styles.startBtn} ${enabled ? styles.startBtnEnabled : ''}`}
          disabled={!enabled}
          onClick={enabled ? onStart : undefined}
        >
          Start
        </button>
        <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Cancel join">
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
