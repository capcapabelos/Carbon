// components/workspace/tabs/canvas/useagent/AgentModelSelector.tsx
// ═══════════════════════════════════════════════════════════════════════════════
// Agent Model Selector — Modal for choosing a fine-tuned canvas agent model.
//
// Shows only models with canvas:orchestrator tag and status 'ready'.
// If the user has no canvas-agent models, shows a prompt to train one first.
// ═══════════════════════════════════════════════════════════════════════════════

'use client';

import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import styles from './AgentModelSelector.module.css';
import type { CanvasAgentModel } from './useProjectAgent';

// ─── Icons (inline SVG — matches Foundry style) ────────────────────────────

const IconBot = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 8V4H8" /><rect x="5" y="8" width="14" height="12" rx="2" />
    <path d="M2 14h2M20 14h2M9 13v2M15 13v2" />
  </svg>
);

const IconCheck = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3.5 8.5l3 3 6-6" />
  </svg>
);

const IconX = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>
);

const IconSparkle = () => (
  <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
    <path d="M16 4l2.5 9.5L28 16l-9.5 2.5L16 28l-2.5-9.5L4 16l9.5-2.5z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
  </svg>
);

const IconUnlink = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
    <path d="M7 9l2-2M4.5 7.5L3 9a3 3 0 004.24 4.24L8.5 12M11.5 8.5L13 7a3 3 0 00-4.24-4.24L7.5 4" />
    <path d="M2 2l12 12" opacity="0.4" />
  </svg>
);

// ─── Props ──────────────────────────────────────────────────────────────────

interface AgentModelSelectorProps {
  isOpen: boolean;
  onClose: () => void;
  models: CanvasAgentModel[];
  isLoading: boolean;
  selectedModel: CanvasAgentModel | null;
  onSelect: (model: CanvasAgentModel) => void;
  onClear: () => void;
  projectName: string;
}

// ─── Helper ─────────────────────────────────────────────────────────────────

function formatDate(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

const modeLabels: Record<string, { label: string; color: string }> = {
  supervised: { label: 'Supervised', color: 'orange' },
  collaborative: { label: 'Collaborative', color: 'blue' },
  autonomous: { label: 'Autonomous', color: 'green' },
};

// ─── Component ──────────────────────────────────────────────────────────────

export function AgentModelSelector({
  isOpen,
  onClose,
  models,
  isLoading,
  selectedModel,
  onSelect,
  onClear,
  projectName,
}: AgentModelSelectorProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSelect = (model: CanvasAgentModel) => {
    onSelect(model);
    onClose();
  };

  const handleClear = () => {
    onClear();
    onClose();
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          className={styles.backdrop}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          onClick={onClose}
        >
          <motion.div
            className={styles.modal}
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ duration: 0.2, ease: [0.25, 0.1, 0.25, 1] }}
            onClick={e => e.stopPropagation()}
          >
            {/* Header */}
            <div className={styles.header}>
              <div className={styles.headerLeft}>
                <div className={styles.headerIcon}><IconBot /></div>
                <div>
                  <h2 className={styles.title}>Canvas Agent</h2>
                  <p className={styles.subtitle}>
                    Select a fine-tuned model for <strong>{projectName}</strong>
                  </p>
                </div>
              </div>
              <button className={styles.closeBtn} onClick={onClose}>
                <IconX />
              </button>
            </div>

            {/* Body */}
            <div className={styles.body}>
              {isLoading ? (
                <div className={styles.loadingState}>
                  <div className={styles.spinner} />
                  <span>Loading available models…</span>
                </div>
              ) : models.length === 0 ? (
                <div className={styles.emptyState}>
                  <IconSparkle />
                  <span className={styles.emptyTitle}>No canvas agents available</span>
                  <p className={styles.emptyText}>
                    Train a model with the <strong>Canvas Agent</strong> purpose enabled
                    in the Training Studio to use it here.
                  </p>
                </div>
              ) : (
                <div className={styles.modelList}>
                  {models.map(model => {
                    const isSelected = selectedModel?.trainingRunId === model.trainingRunId;
                    const isHovered = hoveredId === model.trainingRunId;
                    const mode = modeLabels[model.mode] || modeLabels.collaborative;

                    return (
                      <div
                        key={model.trainingRunId}
                        className={`${styles.modelCard} ${isSelected ? styles.modelSelected : ''}`}
                        onClick={() => handleSelect(model)}
                        onMouseEnter={() => setHoveredId(model.trainingRunId)}
                        onMouseLeave={() => setHoveredId(null)}
                      >
                        <div className={styles.modelHeader}>
                          <div className={styles.modelIcon}><IconBot /></div>
                          <div className={styles.modelInfo}>
                            <span className={styles.modelName}>{model.name}</span>
                            <span className={styles.modelMeta}>
                              {model.provider} · {model.baseModel || model.modelId.slice(0, 30)}
                            </span>
                          </div>
                          <div className={styles.modelStatus}>
                            {isSelected && (
                              <span className={styles.selectedBadge}>
                                <IconCheck /> Active
                              </span>
                            )}
                          </div>
                        </div>

                        {model.mission && (
                          <p className={styles.modelMission}>
                            {model.mission.length > 120
                              ? model.mission.slice(0, 120) + '…'
                              : model.mission}
                          </p>
                        )}

                        <div className={styles.modelTags}>
                          <span className={`${styles.modeTag} ${styles[`mode_${mode.color}`]}`}>
                            {mode.label}
                          </span>
                          {model.completedAt && (
                            <span className={styles.dateTag}>
                              Trained {formatDate(model.completedAt)}
                            </span>
                          )}
                        </div>

                        {(isHovered || isSelected) && !isSelected && (
                          <div className={styles.modelHoverAction}>
                            Select for this project
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Footer */}
            {selectedModel && (
              <div className={styles.footer}>
                <button className={styles.clearBtn} onClick={handleClear}>
                  <IconUnlink /> Remove agent from project
                </button>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}