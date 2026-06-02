'use client';

// components/workspace/tabs/pipelines/PipelineModelSelectPrompt.tsx
// ═══════════════════════════════════════════════════════════════════
// Top-anchored "Select a model to use" prompt — the model-import twin
// of PipelineJoinPrompt. Launched from a dataset/artifact's hover
// island ("Trained model"). The user picks one of their imported
// (registered) models from the dropdown and clicks Start to drop a
// model node wired to the launching artifact.
//
// The dropdown is empty until the workspace has registered models;
// "Import a model" opens the Trained models modal to bring one in
// from Project & Files. Style is calqued from pipelineJoinPrompt so
// the two top prompts read as one family.
// ═══════════════════════════════════════════════════════════════════

import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import styles from './pipelineModelSelectPrompt.module.css';

const MODEL_COLOR = '#8B5CF6'; // violet-500 — model family

export interface ImportableModel {
  /** ml_registered_models.id — stamped onto the dropped node. */
  modelId: string;
  /** Slug used in /api/ml/predict/<name>@<alias>. */
  modelName: string;
  /** Alias body without leading '@' (first deployed alias), or null. */
  alias: string | null;
  /** Human label for the row (defaults to the model name). */
  displayName: string;
  /** Project & Files breadcrumb, e.g. "/Space/Project/raw". Optional. */
  path?: string | null;
}

interface Props {
  models: ImportableModel[];
  selectedModelId: string | null;
  onSelect: (modelId: string) => void;
  onStart: () => void;
  onClose: () => void;
  onImport: () => void;
}

export default function PipelineModelSelectPrompt({
  models, selectedModelId, onSelect, onStart, onClose, onImport,
}: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const ddRef = useRef<HTMLDivElement>(null);
  const selected = models.find((m) => m.modelId === selectedModelId) ?? null;
  const enabled = !!selected;

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (ddRef.current && !ddRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menuOpen]);

  return (
    <div className={styles.root} role="status" aria-live="polite">
      <div className={styles.body}>
        <p className={styles.text}>Select a model to use.</p>

        <div className={styles.row}>
          <div ref={ddRef} className={styles.dropdown}>
            <button
              type="button"
              className={styles.ddTrigger}
              onClick={() => setMenuOpen((v) => !v)}
              aria-haspopup="listbox"
              aria-expanded={menuOpen}
              disabled={models.length === 0}
            >
              {selected ? (
                <span className={styles.ddValue}>
                  <span className={styles.ddIcon}>{renderIconByName('learning', 14, MODEL_COLOR)}</span>
                  <span className={styles.ddName}>{selected.displayName}</span>
                </span>
              ) : (
                <span className={styles.ddPlaceholder}>
                  {models.length === 0 ? 'No models imported yet' : 'Select a model'}
                </span>
              )}
              <span className={styles.ddCaret}>▾</span>
            </button>

            {menuOpen && models.length > 0 && (
              <div className={styles.ddMenu} role="listbox">
                {models.map((m) => (
                  <button
                    key={m.modelId}
                    type="button"
                    role="option"
                    aria-selected={m.modelId === selectedModelId}
                    className={`${styles.ddItem} ${m.modelId === selectedModelId ? styles.ddItemActive : ''}`}
                    onClick={() => { onSelect(m.modelId); setMenuOpen(false); }}
                  >
                    <span className={styles.ddIcon}>{renderIconByName('learning', 14, MODEL_COLOR)}</span>
                    <span className={styles.ddItemBody}>
                      <span className={styles.ddName}>{m.displayName}</span>
                      {m.path && <span className={styles.ddPath}>{m.path}</span>}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            className={`${styles.startBtn} ${enabled ? styles.startBtnEnabled : ''}`}
            disabled={!enabled}
            onClick={enabled ? onStart : undefined}
          >
            Start
          </button>
          <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Cancel">
            <X size={14} />
          </button>
        </div>

        <button type="button" className={styles.importLink} onClick={onImport}>
          Don&apos;t see your model? <span className={styles.importLinkAccent}>Import a model</span>
        </button>
      </div>
    </div>
  );
}
