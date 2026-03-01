// ═══════════════════════════════════════════════════════════════════
// lensdock/details/EvalDetailView.tsx v2.1 — Foundry detail view
//
// Split layout with RESIZABLE divider:
//   LEFT  → WorkflowPreview (ReactFlow canvas)
//   RIGHT → CiroChat (conversational interface)
//
// Features:
//   - Drag divider to resize panels
//   - Click node → opens real NodePropertiesPanel (portal modal)
//   - ESC → close panel / back to Intelligence tab
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import type { Node } from 'reactflow';
import type { AIEvaluation } from '../types';
import type { CiroMessage, WorkflowDraft, WorkflowStep } from './types';
import WorkflowPreview from './preview/WorkflowPreview';
import { NodePropertiesPanel } from '@/components/dashboard/canvas/NodePropertiesPanel/NodePropertiesPanel';
import { NodeRegistry, adaptNodeToCanvas } from '@/lib/canvas';
import CiroChat from './CiroChat';
import styles from './EvalDetailView.module.css';

// ── ID generator ──
let _counter = 0;
function uid(prefix: string) {
  return `${prefix}_${Date.now().toString(36)}_${(++_counter).toString(36)}`;
}

interface EvalDetailViewProps {
  evaluation: AIEvaluation;
  userId: string;
  canvasId: string;
  onBack: () => void;
}

export default function EvalDetailView({
  evaluation,
  userId,
  canvasId,
  onBack,
}: EvalDetailViewProps) {
  // ── Workflow state ──
  const initialWorkflow = useRef<WorkflowDraft>(deriveWorkflow(evaluation));
  const [workflow, setWorkflow] = useState<WorkflowDraft>(initialWorkflow.current);

  // ── Chat state ──
  const [messages, setMessages] = useState<CiroMessage[]>(() => [buildGreeting(evaluation)]);
  const [isTyping, setIsTyping] = useState(false);

  // ── Persistence state ──
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [savedVersion, setSavedVersion] = useState<number | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const hasLoadedRef = useRef(false);

  // ── Split panel state ──
  const [splitPercent, setSplitPercent] = useState(45);
  const [isDragging, setIsDragging] = useState(false);
  const splitRef = useRef<HTMLDivElement>(null);

  // ── Node selection ──
  const [selectedStepId, setSelectedStepId] = useState<string>('');

  /** Build a ReactFlow Node from a WorkflowStep so NodePropertiesPanel can consume it */
  const selectedNode = useMemo((): Node | null => {
    if (!selectedStepId) return null;
    const step = workflow.steps.find(s => s.id === selectedStepId);
    if (!step) return null;

    const registryNode = NodeRegistry.getByName(step.nodeName);
    let canvasData: any = null;
    if (registryNode) {
      try { canvasData = adaptNodeToCanvas(registryNode as any, { isConnecting: false, isReadOnly: true }); } catch {}
    }

    return {
      id: step.id,
      type: 'n8nNode',
      position: { x: 0, y: 0 },
      data: {
        label: canvasData?.label || registryNode?.displayName || step.nodeName.split('.').pop() || step.nodeName,
        nodeName: step.nodeName,
        type: step.nodeName,
        name: step.nodeName,
        description: step.description,
        parameters: {},
        params: {},
      },
    };
  }, [selectedStepId, workflow.steps]);

  // ── Handle node click from preview ──
  const handleNodeClick = useCallback((stepId: string) => {
    setSelectedStepId(prev => prev === stepId ? '' : stepId);
  }, []);

  // ══════════════════════════════════════════════════════
  // RESIZABLE SPLIT — Mouse drag on divider
  // ══════════════════════════════════════════════════════

  const handleDividerMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  useEffect(() => {
    if (!isDragging) return;

    const handleMouseMove = (e: MouseEvent) => {
      if (!splitRef.current) return;
      const rect = splitRef.current.getBoundingClientRect();
      const pct = ((e.clientX - rect.left) / rect.width) * 100;
      setSplitPercent(Math.max(25, Math.min(75, pct)));
    };

    const handleMouseUp = () => setIsDragging(false);

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [isDragging]);

  // ══════════════════════════════════════════════════════
  // PERSISTENCE — Load from Supabase on mount, save on button
  // ══════════════════════════════════════════════════════

  // Load saved draft on mount
  useEffect(() => {
    if (hasLoadedRef.current || !userId || !canvasId) return;
    hasLoadedRef.current = true;

    (async () => {
      try {
        const res = await fetch('/api/canvas-workflows/drafts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId, canvasId, action: 'load',
            evalId: evaluation.id,
          }),
        });
        const json = await res.json();
        if (json.success && json.data) {
          const d = json.data;
          setWorkflow({
            evalId: d.evalId,
            title: d.title || evaluation.title,
            steps: d.steps || [],
            fullyAutomatable: d.fullyAutomatable ?? false,
          });
          if (d.messages?.length > 0) {
            setMessages(d.messages);
          }
          setSavedVersion(d.version);
          setLastSavedAt(d.updatedAt);
          setIsDirty(false);
          console.log(`[EvalDetail] Loaded saved draft v${d.version} for eval ${evaluation.id}`);
        }
      } catch (err) {
        console.warn('[EvalDetail] Could not load draft:', err);
      }
    })();
  }, [userId, canvasId, evaluation.id]);

  // Save handler
  const handleSave = useCallback(async () => {
    if (!userId || !canvasId || isSaving) return;
    setIsSaving(true);
    try {
      const res = await fetch('/api/canvas-workflows/drafts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId, canvasId, action: 'save',
          evalId: evaluation.id,
          title: workflow.title || evaluation.title,
          steps: workflow.steps,
          fullyAutomatable: workflow.fullyAutomatable,
          messages,
          status: 'saved',
        }),
      });
      const json = await res.json();
      if (json.success) {
        setSavedVersion(json.data.version);
        setLastSavedAt(json.data.updatedAt || json.data.createdAt);
        setIsDirty(false);
        console.log(`[EvalDetail] Saved draft v${json.data.version}`);
      }
    } catch (err) {
      console.error('[EvalDetail] Save failed:', err);
    } finally {
      setIsSaving(false);
    }
  }, [userId, canvasId, evaluation.id, evaluation.title, workflow, messages, isSaving]);

  // ══════════════════════════════════════════════════════
  // CIRO CHAT
  // ══════════════════════════════════════════════════════

  const handleSendMessage = useCallback(async (text: string) => {
    const userMsg: CiroMessage = {
      id: uid('msg'),
      role: 'user',
      content: text,
      timestamp: new Date().toISOString(),
    };
    setMessages(prev => [...prev, userMsg]);
    setIsTyping(true);

    try {
      const res = await fetch('/api/canvas-workflows/ciro/details', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'chat',
          userId,
          canvasId,
          evalId: evaluation.id,
          message: text,
          currentWorkflow: workflow,
          conversationHistory: messages.map(m => ({
            role: m.role,
            content: m.content,
          })),
        }),
      });

      const data = await res.json();

      if (data.success) {
        const ciroMsg: CiroMessage = {
          id: uid('msg'),
          role: 'ciro',
          content: data.response || 'I understand. Let me think about that.',
          timestamp: new Date().toISOString(),
          workflowUpdate: data.workflowUpdate || undefined,
          learned: data.learned || undefined,
        };
        setMessages(prev => [...prev, ciroMsg]);

        if (data.updatedWorkflow) {
          setWorkflow(data.updatedWorkflow);
          setSelectedStepId('');
          setIsDirty(true);
        }
      } else {
        setMessages(prev => [...prev, {
          id: uid('msg'),
          role: 'ciro',
          content: data.error
            ? `I ran into an issue: ${data.error}. Could you try rephrasing?`
            : 'I understand. The workflow editing system is still being set up — for now I can answer questions about this evaluation.',
          timestamp: new Date().toISOString(),
        }]);
      }
    } catch {
      setMessages(prev => [...prev, {
        id: uid('msg'),
        role: 'ciro',
        content: 'I\'m having trouble connecting right now. Try again in a moment.',
        timestamp: new Date().toISOString(),
      }]);
    } finally {
      setIsTyping(false);
    }
  }, [userId, canvasId, evaluation.id, workflow, messages]);

  // ── ESC ──
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedStepId) { setSelectedStepId(''); return; }
        onBack();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onBack, selectedStepId]);

  // ── Config ──
  const levelConfig = {
    proposal: { icon: '⚡', label: 'Workflow', color: 'var(--dk-accent)' },
    recommendation: { icon: '→', label: 'Action', color: 'var(--dk-teal)' },
    observation: { icon: '○', label: 'Insight', color: 'var(--dk-text-4)' },
  } as const;
  const config = levelConfig[evaluation.level] || levelConfig.observation;

  return (
    <div className={styles.detailRoot}>
      {/* ── Top bar ── */}
      <div className={styles.detailBar}>
        <button className={styles.detailBack} onClick={onBack}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M10 3L5 8l5 5" />
          </svg>
          Intelligence
        </button>
        <div className={styles.detailBarRight}>
          {/* Save status */}
          {savedVersion && !isDirty && (
            <span className={styles.savedTag}>v{savedVersion} saved</span>
          )}

          {/* Save button — only when dirty */}
          {isDirty && (
            <button
              className={styles.saveBtn}
              onClick={handleSave}
              disabled={isSaving}
            >
              {isSaving ? 'Saving...' : 'Save'}
            </button>
          )}

          <span className={styles.detailBadge} data-level={evaluation.level}>
            {config.icon} {config.label}
          </span>
          {evaluation.automatable && (
            <span className={styles.detailAutoBadge}>automatable</span>
          )}
        </div>
      </div>

      {/* ── Title ── */}
      <div className={styles.detailTitle}>{evaluation.title}</div>
      {evaluation.insight && (
        <div className={styles.detailInsight}>{evaluation.insight}</div>
      )}

      {/* ── Resizable split view ── */}
      <div className={styles.detailSplit} ref={splitRef}>
        {/* Left: Preview */}
        <div
          className={styles.detailLeft}
          style={{ flex: `0 0 ${splitPercent}%` }}
        >
          <div className={styles.previewArea}>
            <WorkflowPreview
              workflow={workflow}
              selectedStepId={selectedStepId}
              onNodeClick={handleNodeClick}
            />
          </div>
        </div>

        {/* Draggable divider */}
        <div
          className={`${styles.detailDivider} ${isDragging ? styles.detailDividerActive : ''}`}
          onMouseDown={handleDividerMouseDown}
        >
          <div className={styles.dividerGrip}>
            <div className={styles.dividerDot} />
            <div className={styles.dividerDot} />
            <div className={styles.dividerDot} />
          </div>
        </div>

        {/* Right: Chat */}
        <div className={styles.detailRight}>
          <CiroChat
            evalId={evaluation.id}
            userId={userId}
            canvasId={canvasId}
            initialMessage={messages[0]}
            messages={messages}
            isTyping={isTyping}
            onSendMessage={handleSendMessage}
          />
        </div>
      </div>

      {/* NodePropertiesPanel — real portal modal, opens on node click */}
      {selectedNode && (
        <NodePropertiesPanel
          node={selectedNode}
          onClose={() => setSelectedStepId('')}
          onUpdateNode={() => {}}
          darkMode
          readOnly
        />
      )}
    </div>
  );
}

// ============================================================================
// HELPERS
// ============================================================================

function deriveWorkflow(ev: AIEvaluation): WorkflowDraft {
  const steps: WorkflowStep[] = (ev.suggestedActions || []).map((action, idx) => ({
    id: `step_${idx}`,
    index: idx,
    actionId: action.actionId,
    nodeName: action.nodeName,
    description: action.description,
    automatable: action.automatable,
    domain: action.domain,
    status: 'pending' as const,
  }));

  return {
    evalId: ev.id,
    title: ev.title,
    steps,
    fullyAutomatable: ev.automatable && steps.every(s => s.automatable),
  };
}

function buildGreeting(ev: AIEvaluation): CiroMessage {
  const stepCount = ev.suggestedActions?.length || 0;
  const hasWorkflow = stepCount > 0;

  let greeting: string;

  if (ev.level === 'proposal' && hasWorkflow) {
    greeting = `I've put together a ${stepCount}-step workflow to address this. `
      + `${ev.insight ? ev.insight + ' ' : ''}`
      + `Take a look at the steps on the left — you can ask me to modify any of them, swap tools, add steps, or remove ones you don't need. `
      + `If I'm missing any context about your setup, just let me know.`;
  } else if (ev.level === 'recommendation' && hasWorkflow) {
    greeting = `I have a suggestion for this. ${ev.insight || ''} `
      + `I've outlined ${stepCount} step${stepCount > 1 ? 's' : ''} that could help. `
      + `Want me to expand this into a full workflow, or adjust anything?`;
  } else {
    greeting = `Here's what I'm seeing. ${ev.insight || ev.reasoning || ''} `
      + `I don't have a specific workflow for this yet, but tell me more about what you'd like to do and I'll put something together.`;
  }

  return {
    id: 'greeting',
    role: 'ciro',
    content: greeting.trim(),
    timestamp: new Date().toISOString(),
  };
}