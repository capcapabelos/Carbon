// components/workspace/tabs/studio/outputfolder/PurposeConfigurator.tsx — v5
/**
 * Purpose Configurator — State lifted to parent wizard.
 *
 * v5 changes:
 *   - AI suggestions are NO LONGER auto-fetched on mount
 *   - Manual builder is the default view with an opt-in "Let AI suggest" button
 *   - Canvas Orchestrator: collapsible section in the builder for models
 *     that will orchestrate workflows on the canvas (n8n-style)
 *   - Canvas config is persisted in purpose tags for downstream use
 *
 * All persistent state (suggestions, manualPurposes) lives in TrainingWizard.
 * This component receives it via props and calls setters to update.
 */

'use client';

import React, { useState, useCallback, useRef } from 'react';
import styles from './PurposeConfigurator.module.css';

// ============================================================================
// TYPES (exported for parent)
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
  source: 'auto' | 'manual';
}

export interface PurposeAPIResponse {
  purposes: PurposeSuggestion[];
  globalContext: string;
  suggestedEpochs: number;
  dataQualityNotes: string[];
}

interface PurposeConfiguratorProps {
  userId: string;
  digest: string;
  baseModel: string;
  modelType: string;
  provider: string;

  // ── Selection (parent-owned) ──
  selected: PurposeSuggestion[];
  onSelectionChange: (purposes: PurposeSuggestion[]) => void;

  // ── Lifted state (parent-owned, survives unmount) ──
  suggestions: PurposeAPIResponse | null;
  onSuggestionsChange: (data: PurposeAPIResponse | null) => void;
  manualPurposes: PurposeSuggestion[];
  onManualPurposesChange: (purposes: PurposeSuggestion[]) => void;
}

type View = 'list' | 'builder';

// ── Task types ──
const TASK_TYPES = [
  { id: 'classification', label: 'Classification', desc: 'Categorize inputs into classes' },
  { id: 'generation', label: 'Generation', desc: 'Produce text, code, or content' },
  { id: 'extraction', label: 'Extraction', desc: 'Pull fields or entities from input' },
  { id: 'question-answering', label: 'Q&A', desc: 'Answer questions from context' },
  { id: 'summarization', label: 'Summarization', desc: 'Condense into key points' },
  { id: 'regression', label: 'Regression', desc: 'Predict numerical values' },
  { id: 'anomaly-detection', label: 'Anomaly Detection', desc: 'Identify outliers' },
  { id: 'recommendation', label: 'Recommendation', desc: 'Suggest items or actions' },
];

const KNOWN_TASK_IDS = new Set(TASK_TYPES.map(t => t.id));
const TASK_LABELS: Record<string, string> = {};
TASK_TYPES.forEach(t => { TASK_LABELS[t.id] = t.label; });
function getTaskLabel(t: string) {
  if (t.startsWith('canvas-agent') || t.startsWith('canvas-orchestrator')) return 'Canvas Agent';
  return TASK_LABELS[t] || t;
}

function createEmptyPurpose(): PurposeSuggestion {
  return {
    id: `manual_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: '', description: '', taskType: 'generation',
    systemPrompt: '', inputTemplate: '', outputFormat: '',
    relevantSources: [], estimatedExamples: 0, confidence: 1.0,
    tags: [], source: 'manual',
  };
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function PurposeConfigurator({
  userId, digest, baseModel, modelType, provider,
  selected, onSelectionChange,
  suggestions, onSuggestionsChange,
  manualPurposes, onManualPurposesChange,
}: PurposeConfiguratorProps) {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>('list');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editingPurpose, setEditingPurpose] = useState<PurposeSuggestion>(createEmptyPurpose());
  const [editingExistingId, setEditingExistingId] = useState<string | null>(null);
  const [customTaskType, setCustomTaskType] = useState('');

  // ── Canvas agent state ──
  const [canvasMode, setCanvasMode] = useState(false);
  const [canvasOperatingMode, setCanvasOperatingMode] = useState<string>('collaborative');
  const [canvasMission, setCanvasMission] = useState('');

  const fetchingRef = useRef(false);

  const allPurposes = [
    ...(suggestions?.purposes || []).map(p => ({ ...p, source: 'auto' as const })),
    ...manualPurposes,
  ];
  const hasAnalysis = suggestions !== null;
  const hasPurposes = allPurposes.length > 0;

  // ══════════════════════════════════════════════════════════════
  // FETCH AI SUGGESTIONS — now opt-in, triggered by button
  // ══════════════════════════════════════════════════════════════

  const fetchAiSuggestions = useCallback(async () => {
    if (!digest || isLoading || fetchingRef.current) return;
    fetchingRef.current = true;
    setIsLoading(true);
    setError(null);

    try {
      const resp = await fetch('/api/studio/purpose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ digest, baseModel, modelType, provider }),
      });
      if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).error || `Failed (${resp.status})`);
      const data: PurposeAPIResponse = await resp.json();

      onSuggestionsChange(data);

      if (data.purposes.length > 0 && selected.length === 0) {
        const best = data.purposes.reduce((a, b) => a.confidence > b.confidence ? a : b);
        onSelectionChange([{ ...best, source: 'auto' }]);
      }
    } catch (err: any) {
      setError(err.message);
      fetchingRef.current = false;
    } finally {
      setIsLoading(false);
    }
  }, [digest, isLoading, baseModel, modelType, provider, onSuggestionsChange, selected.length, onSelectionChange]);

  // ══════════════════════════════════════════════════════════════
  // SELECTION
  // ══════════════════════════════════════════════════════════════

  const togglePurpose = useCallback((purpose: PurposeSuggestion) => {
    const exists = selected.find(p => p.id === purpose.id);
    if (exists) onSelectionChange(selected.filter(p => p.id !== purpose.id));
    else onSelectionChange([...selected, purpose]);
  }, [selected, onSelectionChange]);

  const isSelected = (id: string) => selected.some(p => p.id === id);

  const updatePurposeField = useCallback((purposeId: string, field: string, value: string) => {
    if (suggestions) {
      onSuggestionsChange({
        ...suggestions,
        purposes: suggestions.purposes.map(p => p.id === purposeId ? { ...p, [field]: value } : p),
      });
    }
    onManualPurposesChange(manualPurposes.map(p => p.id === purposeId ? { ...p, [field]: value } : p));
    onSelectionChange(selected.map(p => p.id === purposeId ? { ...p, [field]: value } : p));
  }, [suggestions, manualPurposes, selected, onSuggestionsChange, onManualPurposesChange, onSelectionChange]);

  // ══════════════════════════════════════════════════════════════
  // BUILDER
  // ══════════════════════════════════════════════════════════════

  const openBuilder = (existing?: PurposeSuggestion) => {
    if (existing) {
      setEditingPurpose({ ...existing });
      setEditingExistingId(existing.id);
      const baseTask = existing.taskType.startsWith('canvas-agent') ? existing.taskType : existing.taskType;
      setCustomTaskType(KNOWN_TASK_IDS.has(baseTask) ? '' : baseTask);

      // Restore canvas agent state from tags
      const isCanvas = existing.tags.includes('canvas:orchestrator');
      setCanvasMode(isCanvas);
      if (isCanvas) {
        const modeTag = existing.tags.find(t => t.startsWith('canvas:mode:'));
        setCanvasOperatingMode(modeTag ? modeTag.replace('canvas:mode:', '') : 'collaborative');
        const missionMatch = existing.description.match(/\[Canvas Agent Mission\]\n([\s\S]*?)$/);
        setCanvasMission(missionMatch ? missionMatch[1].trim() : '');
      } else {
        setCanvasOperatingMode('collaborative');
        setCanvasMission('');
      }
    } else {
      setEditingPurpose(createEmptyPurpose());
      setEditingExistingId(null);
      setCustomTaskType('');
      setCanvasMode(false);
      setCanvasOperatingMode('collaborative');
      setCanvasMission('');
    }
    setView('builder');
  };

  const isCustomTaskSelected = !KNOWN_TASK_IDS.has(editingPurpose.taskType) && editingPurpose.taskType !== 'generation';

  const setTaskType = (id: string) => {
    setEditingPurpose(p => ({ ...p, taskType: id }));
    if (KNOWN_TASK_IDS.has(id)) setCustomTaskType('');
  };

  const setCustomTask = (value: string) => {
    setCustomTaskType(value);
    setEditingPurpose(p => ({ ...p, taskType: value || 'custom' }));
  };

  const saveManualPurpose = () => {
    if (!editingPurpose.title.trim() || !editingPurpose.systemPrompt.trim()) return;

    const purpose: PurposeSuggestion = {
      ...editingPurpose,
      title: editingPurpose.title.trim(),
      confidence: 1.0,
      source: 'manual',
      // Canvas agent metadata — this is what the model reads when operating on the canvas
      ...(canvasMode ? {
        taskType: `canvas-agent:${canvasOperatingMode}`,
        // Enrich the system prompt with canvas directives — THIS is what the model learns
        systemPrompt: [
          editingPurpose.systemPrompt,
          '',
          '[Canvas Agent Directives]',
          `Operating mode: ${canvasOperatingMode}`,
          canvasOperatingMode === 'supervised'
            ? 'You build workflows and present them for approval before any execution. Never execute without explicit user confirmation.'
            : canvasOperatingMode === 'collaborative'
            ? 'You propose workflow designs, iterate based on user feedback, and execute when aligned. Explain your reasoning at each step.'
            : 'You plan, build, execute workflows, and report results. Operate independently but keep the user informed of outcomes and decisions.',
          '',
          canvasMission ? `[Agent Mission]\n${canvasMission}` : '',
          '',
          '[Output Format]',
          'You produce workflow definitions as JSON: { "nodes": SerializedNode[], "connections": N8nConnections }',
          'Each node has: { id, type, position, data: { label, nodeName, parameters, inputs, outputs } }',
          'Connections follow n8n format: { [sourceNodeId]: { [outputType]: [[{ node, type, index }]] } }',
        ].filter(Boolean).join('\n'),
        tags: [
          ...editingPurpose.tags.filter(t => !t.startsWith('canvas:')),
          'canvas:orchestrator',
          'canvas:persistent-agent',
          `canvas:mode:${canvasOperatingMode}`,
          ...(canvasMission ? ['canvas:goal'] : []),
        ],
        description: [
          editingPurpose.description,
          canvasMission ? `\n\n[Canvas Agent Mission]\n${canvasMission}` : '',
        ].filter(Boolean).join(''),
        outputFormat: '{ "nodes": SerializedNode[], "connections": N8nConnections }',
      } : {}),
    };

    if (editingExistingId) {
      onManualPurposesChange(manualPurposes.map(p => p.id === editingExistingId ? purpose : p));
      onSelectionChange(selected.map(p => p.id === editingExistingId ? purpose : p));
    } else {
      onManualPurposesChange([...manualPurposes, purpose]);
      onSelectionChange([...selected, purpose]);
    }
    setView('list');
  };

  const deleteManualPurpose = (id: string) => {
    onManualPurposesChange(manualPurposes.filter(p => p.id !== id));
    onSelectionChange(selected.filter(p => p.id !== id));
  };

  const canSaveBuilder = editingPurpose.title.trim().length > 0 && editingPurpose.systemPrompt.trim().length > 0;

  // ══════════════════════════════════════════════════════════════
  // RENDER: BUILDER
  // ══════════════════════════════════════════════════════════════

  if (view === 'builder') {
    return (
      <div className={styles.container}>
        <button className={styles.builderBack} onClick={() => setView('list')}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M19 12H5M12 19l-7-7 7-7" /></svg>
          Back to purposes
        </button>

        <div className={styles.builderTitle}>{editingExistingId ? 'Edit custom purpose' : 'Create custom purpose'}</div>
        <div className={styles.builderHint}>Define exactly what your fine-tuned model should do. The system prompt and structure directly shape training data.</div>

        {/* ══ Canvas Agent Toggle — top of form ══ */}
        <div
          className={`${styles.canvasToggle} ${canvasMode ? styles.canvasToggleActive : ''}`}
          onClick={() => setCanvasMode(!canvasMode)}
        >
          <div className={`${styles.canvasToggleIcon} ${canvasMode ? styles.canvasToggleActiveIcon : ''}`}>⚙</div>
          <div className={styles.canvasToggleText}>
            <span className={styles.canvasToggleTitle}>Canvas Agent</span>
            <span className={styles.canvasToggleHint}>
              {canvasMode
                ? 'This model will operate as a persistent agent across your canvases'
                : 'Enable to create a model that builds and manages workflows on the canvas'}
            </span>
          </div>
          <div className={`${styles.canvasToggleSwitch} ${canvasMode ? styles.canvasToggleSwitchActive : ''}`} />
        </div>

        {/* ══════════════════════════════════════════════════════════════
            CANVAS MODE — toggle absorbed the form
            Shared fields (name, description, system prompt) + canvas-specific fields
           ══════════════════════════════════════════════════════════════ */}
        {canvasMode && (
          <div className={styles.canvasSection}>
            <h5 className={styles.canvasSectionTitle}>Agent Configuration</h5>
            <span className={styles.canvasSectionHint}>
              This isn't a one-shot workflow builder. Your agent will work across multiple canvases,
              organize work in folders, learn from execution results, and refine itself over time.
            </span>

            {/* Purpose name */}
            <div className={styles.builderField}>
              <label className={styles.builderLabel}>Agent name</label>
              <input className={styles.builderInput} placeholder="e.g. Data Pipeline Architect" value={editingPurpose.title}
                onChange={e => setEditingPurpose(p => ({ ...p, title: e.target.value }))} autoFocus />
            </div>

            {/* Description */}
            <div className={styles.builderField}>
              <label className={styles.builderLabel}>Description <span className={styles.builderOptional}>optional</span></label>
              <textarea className={styles.builderTextarea} placeholder="What does this agent do at a high level?" value={editingPurpose.description}
                onChange={e => setEditingPurpose(p => ({ ...p, description: e.target.value }))} rows={2} />
            </div>

            {/* System prompt */}
            <div className={styles.builderField}>
              <label className={styles.builderLabel}>Base system prompt</label>
              <span className={styles.builderFieldHint}>The core expertise and personality of your agent. Canvas directives (output format, operating mode) are injected automatically.</span>
              <textarea className={styles.builderCode} placeholder="You are an automation specialist focused on data pipelines. You design robust workflows that connect cloud services, handle errors gracefully, and optimize for reliability..."
                value={editingPurpose.systemPrompt} onChange={e => setEditingPurpose(p => ({ ...p, systemPrompt: e.target.value }))} rows={5} />
            </div>

            {/* Operating mode */}
            <div className={styles.builderField}>
              <label className={styles.builderLabel}>Operating mode</label>
              <span className={styles.builderFieldHint}>
                How much autonomy does the agent have when working on canvases?
              </span>
              <div className={styles.complexityRow}>
                {[
                  { id: 'supervised', label: 'Supervised', desc: 'Builds workflows and waits for your approval before executing' },
                  { id: 'collaborative', label: 'Collaborative', desc: 'Proposes, iterates with you, and executes when aligned' },
                  { id: 'autonomous', label: 'Autonomous', desc: 'Plans, builds, executes, and reports — you review results' },
                ].map(mode => (
                  <div
                    key={mode.id}
                    className={`${styles.complexityOption} ${canvasOperatingMode === mode.id ? styles.complexityOptionActive : ''}`}
                    onClick={() => setCanvasOperatingMode(mode.id)}
                  >
                    <span className={styles.complexityOptionLabel}>{mode.label}</span>
                    <span className={styles.complexityOptionDesc}>{mode.desc}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Agent mission */}
            <div className={styles.builderField}>
              <label className={styles.builderLabel}>Agent mission</label>
              <span className={styles.builderFieldHint}>
                Describe the ongoing mission. Think long-term: what should the agent be doing across
                weeks and months? What problems does it solve repeatedly?
              </span>
              <textarea
                className={styles.builderCode}
                placeholder={'e.g. Monitor incoming data from OneDrive, process documents through Lambda, send summaries via Gmail. Organize work by data source — one canvas per integration pipeline. Learn from execution failures to build more robust workflows.'}
                value={canvasMission}
                onChange={e => setCanvasMission(e.target.value)}
                rows={5}
              />
            </div>

            {/* Info banners */}
            <div className={styles.canvasInfoBanner}>
              <span className={styles.canvasInfoIcon}>◈</span>
              <span>
                <strong style={{ color: 'var(--ws-text, #e0e0e0)' }}>Continuous learning: </strong>
                Workflow executions generate outcome data. These become new training pairs that
                periodically refine the model — the agent gets better at its mission the more it works.
              </span>
            </div>

            <div className={styles.canvasInfoBanner}>
              <span className={styles.canvasInfoIcon}>◈</span>
              <span>
                <strong style={{ color: 'var(--ws-text, #e0e0e0)' }}>Multi-canvas scope: </strong>
                The agent manages multiple canvas sheets within your project. Knowledge from one workflow
                informs decisions in another.
              </span>
            </div>
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════
            CLASSIC MODE — standard fine-tune fields (hidden when canvas active)
           ══════════════════════════════════════════════════════════════ */}
        {!canvasMode && (
          <>
            {/* Title */}
            <div className={styles.builderField}>
              <label className={styles.builderLabel}>Purpose name</label>
              <input className={styles.builderInput} placeholder="e.g. Customer Sentiment Analyzer" value={editingPurpose.title}
                onChange={e => setEditingPurpose(p => ({ ...p, title: e.target.value }))} autoFocus />
            </div>

            {/* Task type */}
            <div className={styles.builderField}>
              <label className={styles.builderLabel}>Task type</label>
              <div className={styles.taskGrid}>
                {TASK_TYPES.map(t => (
                  <div key={t.id} className={`${styles.taskCard} ${editingPurpose.taskType === t.id ? styles.taskCardActive : ''}`}
                    onClick={() => setTaskType(t.id)}>
                    <span className={styles.taskCardLabel}>{t.label}</span>
                    <span className={styles.taskCardDesc}>{t.desc}</span>
                  </div>
                ))}
                <div className={`${styles.taskCard} ${styles.taskCardCustom} ${isCustomTaskSelected || customTaskType ? styles.taskCardActive : ''}`}
                  onClick={() => { if (!isCustomTaskSelected && !customTaskType) setCustomTask(''); }}>
                  <span className={styles.taskCardLabel}>Custom</span>
                  <span className={styles.taskCardDesc}>Define your own task type</span>
                </div>
              </div>
              {(isCustomTaskSelected || customTaskType !== '') && (
                <input className={styles.builderInput} placeholder="e.g. entity-linking, code-review, translation…"
                  value={customTaskType} onChange={e => setCustomTask(e.target.value)} style={{ marginTop: 6 }} />
              )}
            </div>

            {/* Description */}
            <div className={styles.builderField}>
              <label className={styles.builderLabel}>Description <span className={styles.builderOptional}>optional</span></label>
              <textarea className={styles.builderTextarea} placeholder="What business problem does this solve?" value={editingPurpose.description}
                onChange={e => setEditingPurpose(p => ({ ...p, description: e.target.value }))} rows={2} />
            </div>

            {/* System prompt */}
            <div className={styles.builderField}>
              <label className={styles.builderLabel}>System prompt</label>
              <span className={styles.builderFieldHint}>The instructions your model will follow in production.</span>
              <textarea className={styles.builderCode} placeholder="You are a customer service quality analyst. Analyze the following…"
                value={editingPurpose.systemPrompt} onChange={e => setEditingPurpose(p => ({ ...p, systemPrompt: e.target.value }))} rows={5} />
            </div>

            {/* Input */}
            <div className={styles.builderField}>
              <label className={styles.builderLabel}>Input structure <span className={styles.builderOptional}>optional</span></label>
              <span className={styles.builderFieldHint}>How each training example is shaped. Use actual field names.</span>
              <textarea className={styles.builderCode} placeholder={'Customer: {customer_name}\nIssue: {issue_category}\nConversation: {transcript}'}
                value={editingPurpose.inputTemplate} onChange={e => setEditingPurpose(p => ({ ...p, inputTemplate: e.target.value }))} rows={3} />
            </div>

            {/* Output */}
            <div className={styles.builderField}>
              <label className={styles.builderLabel}>Expected output <span className={styles.builderOptional}>optional</span></label>
              <span className={styles.builderFieldHint}>What the model should produce.</span>
              <textarea className={styles.builderCode} placeholder={'{ "sentiment": "positive|negative|neutral", "confidence": 0.95 }'}
                value={editingPurpose.outputFormat} onChange={e => setEditingPurpose(p => ({ ...p, outputFormat: e.target.value }))} rows={3} />
            </div>
          </>
        )}

        <div className={styles.builderActions}>
          <button className={styles.builderCancelBtn} onClick={() => setView('list')}>Cancel</button>
          <button className={styles.builderSaveBtn} onClick={saveManualPurpose} disabled={!canSaveBuilder}>
            {editingExistingId ? 'Save changes' : canvasMode ? 'Add canvas agent' : 'Add purpose'}
          </button>
        </div>
      </div>
    );
  }

  // ══════════════════════════════════════════════════════════════
  // RENDER: LIST
  // ══════════════════════════════════════════════════════════════

  return (
    <div className={styles.container}>

      {/* ── AI Loading state ── */}
      {isLoading && (
        <div className={styles.loading}>
          <div className={styles.spinner} />
          <div className={styles.loadingText}>
            <span className={styles.loadingTitle}>Analyzing your data…</span>
            <span className={styles.loadingHint}>Generating purpose suggestions for {baseModel}</span>
          </div>
        </div>
      )}

      {/* ── Error ── */}
      {error && !isLoading && (
        <div className={styles.error}>
          <span className={styles.errorText}>{error}</span>
          <button className={styles.retryBtn} onClick={() => { fetchingRef.current = false; onSuggestionsChange(null); setError(null); }}>Retry</button>
        </div>
      )}

      {/* ── Main content: purposes exist ── */}
      {!isLoading && hasPurposes && (
        <>
          {suggestions?.globalContext && (
            <div className={styles.context}>
              <span className={styles.contextIcon}>◈</span>
              <span className={styles.contextText}>{suggestions.globalContext}</span>
            </div>
          )}

          {suggestions && suggestions.dataQualityNotes.length > 0 && (
            <div className={styles.notes}>
              {suggestions.dataQualityNotes.map((note, i) => (
                <div key={i} className={styles.note}><span className={styles.noteIcon}>⚠</span><span>{note}</span></div>
              ))}
            </div>
          )}

          <div className={styles.purposeList}>
            {allPurposes.map(purpose => {
              const sel = isSelected(purpose.id);
              const expanded = expandedId === purpose.id;
              const isManual = purpose.source === 'manual';
              const isCanvasOrchestrator = purpose.tags?.includes('canvas:orchestrator');
              return (
                <div key={purpose.id} className={`${styles.purposeCard} ${sel ? styles.purposeCardSelected : ''}`}>
                  <div className={styles.purposeHeader} onClick={() => togglePurpose(purpose)}>
                    <div className={`${styles.check} ${sel ? styles.checkActive : ''}`}>
                      {sel && <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="#fff" strokeWidth="2.5"><path d="M4 8l3 3 5-6" /></svg>}
                    </div>
                    <div className={styles.purposeHeaderInfo}>
                      <div className={styles.purposeTitleRow}>
                        <span className={styles.purposeTitle}>{purpose.title}</span>
                        {isManual && <span className={styles.manualBadge}>Custom</span>}
                        {isCanvasOrchestrator && <span className={styles.manualBadge} style={{ color: '#f59e0b', background: 'rgba(245,158,11,0.1)' }}>Canvas</span>}
                      </div>
                      <div className={styles.purposeMeta}>
                        <span className={styles.taskBadge}>{getTaskLabel(purpose.taskType)}</span>
                        {!isManual && <span className={styles.confidenceBadge} style={{ opacity: 0.4 + purpose.confidence * 0.6 }}>{Math.round(purpose.confidence * 100)}% match</span>}
                        {purpose.estimatedExamples > 0 && <span className={styles.exampleCount}>~{purpose.estimatedExamples.toLocaleString()} examples</span>}
                      </div>
                    </div>
                    <div className={styles.purposeActions}>
                      {isManual && (
                        <button className={styles.purposeActionBtn} onClick={e => { e.stopPropagation(); openBuilder(purpose); }} title="Edit">
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" /><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z" /></svg>
                        </button>
                      )}
                      <button className={styles.expandBtn} onClick={e => { e.stopPropagation(); setExpandedId(expanded ? null : purpose.id); }}>
                        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ transform: expanded ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s' }}><path d="M3 5l3 3 3-3" /></svg>
                      </button>
                    </div>
                  </div>
                  {purpose.description && (
                    <div className={styles.purposeDesc}>
                      {/* Strip canvas goal block from display */}
                      {purpose.description.replace(/\n\n\[Canvas (Orchestration Goal|Agent Mission)\]\n[\s\S]*$/, '')}
                    </div>
                  )}
                  {purpose.tags.length > 0 && (
                    <div className={styles.tags}>
                      {purpose.tags.filter(t => !t.startsWith('canvas:')).map(tag => (
                        <span key={tag} className={styles.tag}>{tag}</span>
                      ))}
                    </div>
                  )}
                  {expanded && (
                    <div className={styles.purposeExpanded}>
                      <div className={styles.editField}><div className={styles.editFieldHeader}><label className={styles.editLabel}>System Prompt</label><span className={styles.editHint}>Production instructions</span></div>
                        <textarea className={styles.editTextarea} value={purpose.systemPrompt} onChange={e => updatePurposeField(purpose.id, 'systemPrompt', e.target.value)} rows={4} /></div>
                      <div className={styles.editField}><label className={styles.editLabel}>Input Template</label>
                        <textarea className={styles.editTextarea} value={purpose.inputTemplate} onChange={e => updatePurposeField(purpose.id, 'inputTemplate', e.target.value)} rows={3} /></div>
                      <div className={styles.editField}><label className={styles.editLabel}>Expected Output</label>
                        <textarea className={styles.editTextarea} value={purpose.outputFormat} onChange={e => updatePurposeField(purpose.id, 'outputFormat', e.target.value)} rows={2} /></div>
                      {purpose.relevantSources.length > 0 && <div className={styles.editField}><label className={styles.editLabel}>Sources</label><div className={styles.sourceList}>{purpose.relevantSources.map(src => <span key={src} className={styles.sourceChip}>{src}</span>)}</div></div>}
                      {isManual && <button className={styles.deleteBtn} onClick={() => deleteManualPurpose(purpose.id)}>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2" /></svg>
                        Delete custom purpose
                      </button>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Create custom + AI suggest buttons */}
          <div style={{ display: 'flex', gap: 8 }}>
            <button className={styles.createCustomBtn} onClick={() => openBuilder()} style={{ flex: 1 }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
              Create custom purpose
            </button>
            {!hasAnalysis && (
              <button
                className={styles.createCustomBtn}
                onClick={fetchAiSuggestions}
                disabled={!digest}
                style={{ flex: 1, borderColor: '#2d72d2', color: '#2d72d2', opacity: digest ? 1 : 0.4 }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" /></svg>
                {digest ? 'Let AI suggest purposes' : 'Analyzing data…'}
              </button>
            )}
          </div>

          {selected.length > 0 && (
            <div className={styles.summary}>
              <span>{selected.length} purpose{selected.length > 1 ? 's' : ''} selected</span>
              <span className={styles.summaryDetail}>
                {[selected.filter(p => p.source === 'auto').length > 0 && `${selected.filter(p => p.source === 'auto').length} AI`,
                  selected.filter(p => p.source === 'manual').length > 0 && `${selected.filter(p => p.source === 'manual').length} custom`].filter(Boolean).join(' + ')}
                {suggestions?.suggestedEpochs ? ` · ${suggestions.suggestedEpochs} epochs` : ''}
              </span>
            </div>
          )}
        </>
      )}

      {/* ── Empty state: no purposes yet — builder-first with AI opt-in ── */}
      {!isLoading && !hasPurposes && !error && (
        <div className={styles.emptyState}>
          <div className={styles.emptyIcon}>
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <circle cx="12" cy="12" r="10" />
              <circle cx="12" cy="12" r="4" />
              <circle cx="12" cy="12" r="0.5" fill="currentColor" />
            </svg>
          </div>
          <div className={styles.emptyTitle}>Define your model's purpose</div>
          <div className={styles.emptyHint}>
            What should your fine-tuned model do? Create a purpose manually or let AI analyze your data for suggestions.
          </div>

          <div style={{ display: 'flex', gap: 10, marginTop: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
            <button className={styles.builderSaveBtn} onClick={() => openBuilder()} style={{ padding: '9px 24px' }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" style={{ marginRight: 6 }}>
                <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              Create purpose
            </button>
            <button
              className={styles.builderCancelBtn}
              onClick={fetchAiSuggestions}
              disabled={!digest}
              style={{ padding: '9px 24px', borderColor: 'rgba(45,114,210,0.3)', color: '#6c9eff', opacity: digest ? 1 : 0.4 }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" style={{ marginRight: 6 }}>
                <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
              </svg>
              {digest ? 'Let AI find ideas' : 'Analyzing data…'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}