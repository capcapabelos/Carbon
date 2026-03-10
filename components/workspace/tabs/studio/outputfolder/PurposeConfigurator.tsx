// components/workspace/tabs/studio/outputfolder/PurposeConfigurator.tsx
/**
 * Purpose Configurator — Capa 2 UI
 *
 * Fetches the digest (Capa 1), sends it to the Purpose Engine (Capa 2),
 * and displays intelligent purpose suggestions as editable cards.
 *
 * The user can:
 *  - Select one or more purposes
 *  - Edit any field (title, description, system prompt, etc.)
 *  - See which data sources are relevant to each purpose
 *  - See confidence scores and estimated training examples
 *  - View data quality notes
 *
 * Props:
 *   userId       — Clerk user id
 *   digest       — The digest text from Capa 1 (already fetched)
 *   baseModel    — Selected base model name
 *   modelType    — 'llm-finetune' | 'classical' | 'extraction'
 *   provider     — 'openai' | 'google' | 'anthropic' | etc.
 *   selected     — Currently selected purposes
 *   onSelectionChange(purposes) — Callback
 */

'use client';

import React, { useState, useEffect, useCallback } from 'react';
import styles from './outputfolder.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface PurposeSuggestion {
  id: string;
  title: string;
  description: string;
  taskType: string;
  systemPrompt: string;
  inputTemplate: string;
  outputFormat: string;
  relevantSources: string[];
  estimatedExamples: number;
  confidence: number;
  tags: string[];
}

interface PurposeConfiguratorProps {
  userId: string;
  digest: string;
  baseModel: string;
  modelType: string;
  provider: string;
  selected: PurposeSuggestion[];
  onSelectionChange: (purposes: PurposeSuggestion[]) => void;
}

interface PurposeAPIResponse {
  purposes: PurposeSuggestion[];
  globalContext: string;
  suggestedEpochs: number;
  dataQualityNotes: string[];
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function PurposeConfigurator({
  userId, digest, baseModel, modelType, provider,
  selected, onSelectionChange,
}: PurposeConfiguratorProps) {
  const [suggestions, setSuggestions] = useState<PurposeAPIResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editingField, setEditingField] = useState<{ id: string; field: string } | null>(null);

  // ── Fetch purposes on mount ──
  const fetchPurposes = useCallback(async () => {
    if (!digest || isLoading) return;
    setIsLoading(true);
    setError(null);

    try {
      const resp = await fetch('/api/studio/purpose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ digest, baseModel, modelType, provider }),
      });

      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.error || `Failed (${resp.status})`);
      }

      const data: PurposeAPIResponse = await resp.json();
      setSuggestions(data);

      // Auto-select the highest confidence purpose
      if (data.purposes.length > 0 && selected.length === 0) {
        const best = data.purposes.reduce((a, b) => a.confidence > b.confidence ? a : b);
        onSelectionChange([best]);
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsLoading(false);
    }
  }, [digest, baseModel, modelType, provider, isLoading, selected.length, onSelectionChange]);

  useEffect(() => {
    if (digest && !suggestions && !isLoading) {
      fetchPurposes();
    }
  }, [digest, suggestions, isLoading, fetchPurposes]);

  // ── Toggle selection ──
  const togglePurpose = useCallback((purpose: PurposeSuggestion) => {
    const exists = selected.find(p => p.id === purpose.id);
    if (exists) {
      onSelectionChange(selected.filter(p => p.id !== purpose.id));
    } else {
      onSelectionChange([...selected, purpose]);
    }
  }, [selected, onSelectionChange]);

  // ── Edit a field on a selected purpose ──
  const updatePurposeField = useCallback((purposeId: string, field: string, value: string) => {
    // Update in suggestions
    if (suggestions) {
      setSuggestions({
        ...suggestions,
        purposes: suggestions.purposes.map(p =>
          p.id === purposeId ? { ...p, [field]: value } : p
        ),
      });
    }
    // Update in selected
    onSelectionChange(
      selected.map(p => p.id === purposeId ? { ...p, [field]: value } : p)
    );
  }, [suggestions, selected, onSelectionChange]);

  const isSelected = (id: string) => selected.some(p => p.id === id);

  // ── Task type labels ──
  const taskLabels: Record<string, string> = {
    'classification': 'Classification',
    'extraction': 'Extraction',
    'generation': 'Generation',
    'question-answering': 'Q&A',
    'summarization': 'Summarization',
    'regression': 'Regression',
    'anomaly-detection': 'Anomaly Detection',
    'recommendation': 'Recommendation',
  };

  // ════════════════════════════════════════════════════════════════
  // RENDER
  // ════════════════════════════════════════════════════════════════

  return (
    <div className={styles.container}>
      {/* ── Loading state ── */}
      {isLoading && (
        <div className={styles.loading}>
          <div className={styles.spinner} />
          <div className={styles.loadingText}>
            <span className={styles.loadingTitle}>Analyzing your data…</span>
            <span className={styles.loadingHint}>Generating purpose suggestions based on your {baseModel} configuration</span>
          </div>
        </div>
      )}

      {/* ── Error state ── */}
      {error && !isLoading && (
        <div className={styles.error}>
          <span className={styles.errorText}>{error}</span>
          <button className={styles.retryBtn} onClick={() => { setSuggestions(null); fetchPurposes(); }}>Retry</button>
        </div>
      )}

      {/* ── Results ── */}
      {suggestions && !isLoading && (
        <>
          {/* Global context */}
          {suggestions.globalContext && (
            <div className={styles.context}>
              <span className={styles.contextIcon}>◈</span>
              <span className={styles.contextText}>{suggestions.globalContext}</span>
            </div>
          )}

          {/* Data quality notes */}
          {suggestions.dataQualityNotes.length > 0 && (
            <div className={styles.notes}>
              {suggestions.dataQualityNotes.map((note, i) => (
                <div key={i} className={styles.note}>
                  <span className={styles.noteIcon}>⚠</span>
                  <span>{note}</span>
                </div>
              ))}
            </div>
          )}

          {/* Purpose cards */}
          <div className={styles.purposeList}>
            {suggestions.purposes.map(purpose => {
              const sel = isSelected(purpose.id);
              const expanded = expandedId === purpose.id;

              return (
                <div
                  key={purpose.id}
                  className={`${styles.purposeCard} ${sel ? styles.purposeCardSelected : ''}`}
                >
                  {/* Header — click to select */}
                  <div className={styles.purposeHeader} onClick={() => togglePurpose(purpose)}>
                    <div className={`${styles.check} ${sel ? styles.checkActive : ''}`}>
                      {sel && <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="#fff" strokeWidth="2.5"><path d="M4 8l3 3 5-6" /></svg>}
                    </div>
                    <div className={styles.purposeHeaderInfo}>
                      <div className={styles.purposeTitle}>{purpose.title}</div>
                      <div className={styles.purposeMeta}>
                        <span className={styles.taskBadge}>{taskLabels[purpose.taskType] || purpose.taskType}</span>
                        <span className={styles.confidenceBadge} style={{ opacity: 0.4 + purpose.confidence * 0.6 }}>
                          {Math.round(purpose.confidence * 100)}% match
                        </span>
                        <span className={styles.exampleCount}>~{purpose.estimatedExamples.toLocaleString()} examples</span>
                      </div>
                    </div>
                    <button
                      className={styles.expandBtn}
                      onClick={(e) => { e.stopPropagation(); setExpandedId(expanded ? null : purpose.id); }}
                    >
                      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ transform: expanded ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s' }}>
                        <path d="M3 5l3 3 3-3" />
                      </svg>
                    </button>
                  </div>

                  {/* Description */}
                  <div className={styles.purposeDesc}>{purpose.description}</div>

                  {/* Tags */}
                  {purpose.tags.length > 0 && (
                    <div className={styles.tags}>
                      {purpose.tags.map(tag => (
                        <span key={tag} className={styles.tag}>{tag}</span>
                      ))}
                    </div>
                  )}

                  {/* Expanded: editable fields */}
                  {expanded && (
                    <div className={styles.purposeExpanded}>
                      {/* System Prompt */}
                      <div className={styles.editField}>
                        <div className={styles.editFieldHeader}>
                          <label className={styles.editLabel}>System Prompt</label>
                          <span className={styles.editHint}>The base instructions for your fine-tuned model</span>
                        </div>
                        <textarea
                          className={styles.editTextarea}
                          value={purpose.systemPrompt}
                          onChange={e => updatePurposeField(purpose.id, 'systemPrompt', e.target.value)}
                          rows={4}
                        />
                      </div>

                      {/* Input Template */}
                      <div className={styles.editField}>
                        <div className={styles.editFieldHeader}>
                          <label className={styles.editLabel}>Input Template</label>
                          <span className={styles.editHint}>How each training example input is structured</span>
                        </div>
                        <textarea
                          className={styles.editTextarea}
                          value={purpose.inputTemplate}
                          onChange={e => updatePurposeField(purpose.id, 'inputTemplate', e.target.value)}
                          rows={3}
                        />
                      </div>

                      {/* Output Format */}
                      <div className={styles.editField}>
                        <div className={styles.editFieldHeader}>
                          <label className={styles.editLabel}>Expected Output</label>
                          <span className={styles.editHint}>What the model should produce</span>
                        </div>
                        <textarea
                          className={styles.editTextarea}
                          value={purpose.outputFormat}
                          onChange={e => updatePurposeField(purpose.id, 'outputFormat', e.target.value)}
                          rows={2}
                        />
                      </div>

                      {/* Relevant Sources */}
                      {purpose.relevantSources.length > 0 && (
                        <div className={styles.editField}>
                          <label className={styles.editLabel}>Relevant Data Sources</label>
                          <div className={styles.sourceList}>
                            {purpose.relevantSources.map(src => (
                              <span key={src} className={styles.sourceChip}>{src}</span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Selection summary */}
          {selected.length > 0 && (
            <div className={styles.summary}>
              <span>{selected.length} purpose{selected.length > 1 ? 's' : ''} selected</span>
              <span className={styles.summaryDetail}>
                ~{selected.reduce((s, p) => s + p.estimatedExamples, 0).toLocaleString()} training examples
                {suggestions.suggestedEpochs && ` · ${suggestions.suggestedEpochs} epochs recommended`}
              </span>
            </div>
          )}
        </>
      )}
    </div>
  );
}