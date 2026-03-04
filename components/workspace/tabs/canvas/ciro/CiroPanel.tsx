// ═══════════════════════════════════════════════════════════════════
// CiroPanel.tsx — v3.0 Production Conversational Interface
//
// The chat IS the interface. Blocks arrive when earned.
// A conversation with a cognitive agent that can perceive,
// think, design actions, execute them, and learn from results.
//
// ARCHITECTURE:
//   CiroPanel (this file)
//   ├── CiroPanel.module.css   — Chat layout + tokens
//   ├── hooks/useCiroMind.ts   — Brain: mind state, actions, content parser
//   └── blocks/                — Content blocks (imported, rendered inline)
//       ├── ThinkingBlock      — Collapsible reasoning
//       ├── TaskTree           — Step execution tree
//       ├── ApprovalGate       — Action approval with preview
//       ├── ArtifactCard       — Health/enrichment/transform/workflow results
//       ├── MetabolicInsight   — What Ciro learned
//       ├── ProactiveCard      — Ciro-initiated suggestions
//       ├── InvestigationCard  — Multi-step investigation progress
//       ├── HypothesisCard     — Hypothesis lifecycle
//       ├── ReportArtifact     — Generated report with copy/expand
//       ├── PipelineTrace      — Workflow node chain
//       └── DataPreview        — Transform preview + rollback
//
// FLOW:
//   User sends message → API response → parseContentBlocks()
//   → ContentBlock[] → each block renders its component inline
//   If response is just text → just text. Clean chat.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, {
  useState, useEffect, useRef, useCallback, useMemo,
} from 'react';

// ── Hook ──
import {
  useCiroMind,
  parseContentBlocks,
  type ContentBlock,
  type Sentiment,
  type ActiveIntention,
  type ProactiveMessage,
  type CiroMindState,
} from './hooks/useCiroMind';

// ── Blocks ──
import ThinkingBlock from './blocks/ThinkingBlock';
import TaskTree from './blocks/TaskTree';
import ApprovalGate from './blocks/ApprovalGate';
import ArtifactCard from './blocks/ArtifactCard';
import MetabolicInsight from './blocks/MetabolicInsight';
import ProactiveCard from './blocks/ProactiveCard';
import InvestigationCard from './blocks/InvestigationCard';
import HypothesisCard from './blocks/HypothesisCard';
import ReportArtifact from './blocks/ReportArtifact';
import PipelineTrace from './blocks/PipelineTrace';
import DataPreview from './blocks/DataPreview';

// ── Styles ──
import s from './CiroPanel.module.css';

// ════════════════════════════════════════════════════════════════
// TYPES
// ════════════════════════════════════════════════════════════════

interface CiroPanelProps {
  userId: string;
  canvasId: string | null;
  canvasName?: string;
  /** Optional: inject a custom API function. If omitted, CiroPanel
   *  builds its own fetch to POST /api/canvas-workflows/ciro */
  ciroApi?: (payload: any) => Promise<any>;
  /** Entity type name from active lens (for context-aware prompts) */
  activeTypeName?: string | null;
  /** Called when Ciro executes an action that mutates data (pulse refresh) */
  onDataChange?: () => void;
  /** Called when user closes the panel */
  onClose?: () => void;
  /** Called when user wants to deploy a Ciro-generated workflow to the canvas */
  onDeployWorkflow?: (dragData: any) => void;
  /** Called when unread proactive message count changes */
  onUnreadChange?: (count: number) => void;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'ciro' | 'proactive';
  content?: string;
  blocks?: ContentBlock[];
  proactive?: ProactiveMessage;
  timestamp: number;
  actionId?: string;
  /** Ciro-generated workflow artifact (draggable to canvas) */
  workflowArtifact?: any;
}

interface Session {
  id: string;
  title: string;
  createdAt: number;
  messageCount: number;
}

// ════════════════════════════════════════════════════════════════
// CONSTANTS
// ════════════════════════════════════════════════════════════════

const SENTIMENT_COLORS: Record<Sentiment, string> = {
  critical_concern: '#ef4444',
  cautious: '#f59e0b',
  stable: '#22c55e',
  cautious_optimism: '#14b8a6',
  confident: '#10b981',
};

const URGENCY_COLORS: Record<string, string> = {
  low: '#94a3b8',
  moderate: '#60a5fa',
  pressing: '#f59e0b',
  critical: '#ef4444',
};

// ════════════════════════════════════════════════════════════════
// ICONS (inline SVG — no external dependency)
// ════════════════════════════════════════════════════════════════

const Icon = {
  Menu: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/></svg>,
  Plus: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>,
  X: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>,
  Send: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>,
  Loader: () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>,
  Activity: () => <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>,
  Zap: () => <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10"/></svg>,
  Pencil: () => <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg>,
  Trash: () => <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>,
  Check: () => <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><polyline points="20 6 9 17 4 12"/></svg>,
};

// ════════════════════════════════════════════════════════════════
// MAIN COMPONENT
// ════════════════════════════════════════════════════════════════

// ════════════════════════════════════════════════════════════════
// SSE STREAM CONSUMER — Reads text/event-stream into a response object
// ════════════════════════════════════════════════════════════════

/**
 * Transform a Ciro-generated n8n workflow JSON into DragData format
 * that CanvasBody's handleAddWorkflow/handleDrop can consume.
 *
 * n8n format: { nodes: [{ type, name, parameters, position }], connections: {...} }
 * DragData:   { type: 'workflow', nodes: [{ type, name, displayName, params, ... }], connections: [...] }
 */
function n8nWorkflowToDragData(workflow: any, workflowName: string): any {
  const nodes = (workflow.nodes || []).map((n: any, i: number) => {
    const nodeType = n.type || n.name || 'unknown';
    const isTrigger = i === 0 && (
      nodeType.toLowerCase().includes('trigger') ||
      nodeType.toLowerCase().includes('webhook') ||
      n.trigger === true
    );

    return {
      type: nodeType,
      name: nodeType,
      displayName: n.name || n.displayName || nodeType.split('.').pop() || `Step ${i + 1}`,
      description: n.notes || n.description || '',
      trigger: isTrigger,
      isAI: nodeType.toLowerCase().includes('ai') || nodeType.toLowerCase().includes('llm'),
      inputs: [{ type: 'main', index: 0 }],
      outputs: [{ type: 'main', index: 0 }],
      params: n.parameters || {},
      parameters: n.parameters || {},
      stepData: {
        technical_action: nodeType,
        display_title: n.name || nodeType.split('.').pop() || `Step ${i + 1}`,
        human_description: n.notes || '',
        status: 'ready',
        required_params: [],
      },
      workflowOrigin: {
        workflowId: `ciro-wf-${Date.now()}`,
        workflowName: workflowName,
        stepIndex: i,
        originalStep: {
          params: n.parameters || {},
          technical_action: nodeType,
        },
      },
    };
  });

  // Parse n8n connections format → simple { from: idx, to: idx }
  const connections: Array<{ from: number; to: number }> = [];
  const n8nConns = workflow.connections || {};

  // n8n connections: { "NodeName": { "main": [[{ "node": "OtherNode", "type": "main", "index": 0 }]] } }
  const nodeNameToIdx = new Map<string, number>();
  (workflow.nodes || []).forEach((n: any, i: number) => {
    nodeNameToIdx.set(n.name || n.displayName || `node_${i}`, i);
  });

  for (const [sourceName, outputs] of Object.entries(n8nConns)) {
    const sourceIdx = nodeNameToIdx.get(sourceName);
    if (sourceIdx === undefined) continue;
    const mainOutputs = (outputs as any)?.main;
    if (!Array.isArray(mainOutputs)) continue;
    for (const outputGroup of mainOutputs) {
      if (!Array.isArray(outputGroup)) continue;
      for (const conn of outputGroup) {
        const targetIdx = nodeNameToIdx.get(conn.node);
        if (targetIdx !== undefined) {
          connections.push({ from: sourceIdx, to: targetIdx });
        }
      }
    }
  }

  // If no explicit connections, create linear chain
  if (connections.length === 0 && nodes.length > 1) {
    for (let i = 0; i < nodes.length - 1; i++) {
      connections.push({ from: i, to: i + 1 });
    }
  }

  return {
    type: 'workflow' as const,
    nodes,
    connections,
    workflowId: `ciro-wf-${Date.now()}`,
    workflowName,
  };
}


async function consumeStream(res: Response): Promise<any> {
  const reader = res.body?.getReader();
  if (!reader) return { success: true, content: '' };

  const decoder = new TextDecoder();
  let fullText = '';
  let structuredBlocks: any = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = decoder.decode(value, { stream: true });

    // Parse SSE: lines starting with "data: "
    for (const line of chunk.split('\n')) {
      if (line.startsWith('data: ')) {
        const data = line.slice(6);
        if (data === '[DONE]') continue;
        try {
          const parsed = JSON.parse(data);

          // Structured blocks event (emitted at end of hybrid stream)
          if (parsed.blocks) {
            structuredBlocks = parsed.blocks;
            continue;
          }

          // Text chunks (progressive narrative)
          if (parsed.text) fullText += parsed.text;
          if (parsed.content) fullText += parsed.content;
          if (parsed.choices?.[0]?.delta?.content) {
            fullText += parsed.choices[0].delta.content;
          }
        } catch {
          // Plain text chunk (non-JSON SSE)
          fullText += data;
        }
      }
    }
  }

  // Merge headers + structured blocks into response
  const actionId = res.headers.get('X-Ciro-ActionId') || undefined;
  const intent = res.headers.get('X-Ciro-Intent') || 'general_chat';
  const executionResult = res.headers.get('X-Ciro-ExecutionResult') === 'true'
    || !!structuredBlocks?.executionResult;

  return {
    success: true,
    content: fullText,
    intent,
    actionId,
    executionResult,
    messageId: `ciro-${Date.now()}`,
    // Structured data from hybrid stream (if present)
    ...(structuredBlocks?.executionResult ? { executionResult: structuredBlocks.executionResult } : {}),
    ...(structuredBlocks?.metabolicInsight ? { metabolicInsight: structuredBlocks.metabolicInsight } : {}),
    ...(structuredBlocks?.feedback ? { feedbackSummary: structuredBlocks.feedback } : {}),
  };
}


export default function CiroPanel({
  userId, canvasId, canvasName,
  ciroApi: externalCiroApi,
  activeTypeName, onDataChange, onClose, onUnreadChange, onDeployWorkflow,
}: CiroPanelProps) {

  // ── Build API bridge (internal fetch or injected from parent) ──
  const ciroApi = useMemo(() => {
    if (externalCiroApi) return externalCiroApi;

    // Self-contained: CiroPanel creates its own fetch to the route
    return async (payload: any): Promise<any> => {
      const res = await fetch('/api/canvas-workflows/ciro', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, userId, canvasId }),
      });
      if (!res.ok) throw new Error(`API error: ${res.status}`);

      // Handle SSE streams (chat responses)
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('text/event-stream')) {
        return await consumeStream(res);
      }

      return res.json();
    };
  }, [externalCiroApi, userId, canvasId]);

  // ── Brain ──
  const {
    mind, proactives, unreadCount,
    dismissProactive, actOnProactive, expandScope, refreshMind,
    approveAction, rejectAction,
    rollbackTransformation, continueInvestigation, actOnHypothesis,
  } = useCiroMind(userId, canvasId, ciroApi);

  // ── Notify parent of unread changes ──
  useEffect(() => {
    onUnreadChange?.(unreadCount);
  }, [unreadCount, onUnreadChange]);

  // ── Chat state ──
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);

  // ── Session sidebar ──
  const [sessions, setSessions] = useState<Session[]>([]);
  const [showSessions, setShowSessions] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  // ── Refs ──
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // ── Auto-scroll on new messages ──
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  // ── Load history when session changes ──
  useEffect(() => {
    if (!sessionId) { setMessages([]); return; }
    (async () => {
      try {
        const d = await ciroApi({ action: 'history', sessionId });
        if (d.success && d.messages) {
          setMessages(d.messages.map((m: any) => ({
            id: m.id,
            role: m.role,
            content: m.content,
            blocks: m.role === 'ciro' ? parseContentBlocks(m) : undefined,
            timestamp: m.timestamp || Date.now(),
            actionId: m.actionId,
          })));
        }
      } catch { /* silent */ }
    })();
  }, [sessionId, ciroApi]);

  // ── Load sessions ──
  useEffect(() => {
    if (!canvasId) return;
    (async () => {
      try {
        const d = await ciroApi({ action: 'list_sessions' });
        if (d.success && d.sessions) setSessions(d.sessions);
      } catch { /* silent */ }
    })();
  }, [canvasId, ciroApi]);

  // ── Inject proactive messages into stream ──
  useEffect(() => {
    if (proactives.length === 0) return;
    setMessages(prev => {
      const existingIds = new Set(prev.map(m => m.id));
      const fresh = proactives
        .filter(p => !existingIds.has(`proactive-${p.id}`))
        .map(p => ({
          id: `proactive-${p.id}`,
          role: 'proactive' as const,
          proactive: p,
          timestamp: p.timestamp,
        }));
      return fresh.length > 0 ? [...prev, ...fresh] : prev;
    });
  }, [proactives]);

  // ════════════════════════════════════════════════════════════
  // SEND MESSAGE
  // ════════════════════════════════════════════════════════════

  const send = useCallback(async (text?: string) => {
    const msg = (text || input).trim();
    if (!msg || sending) return;

    // Optimistic user message
    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: msg,
      timestamp: Date.now(),
    };
    setMessages(prev => [...prev, userMsg]);
    setInput('');
    setSending(true);

    // Auto-resize input
    if (inputRef.current) inputRef.current.style.height = 'auto';

    try {
      const d = await ciroApi({
        action: 'chat',
        message: msg,
        sessionId,
      });

      if (d.success) {
        // Set session if new
        if (d.sessionId && !sessionId) setSessionId(d.sessionId);

        // Parse response into content blocks
        const blocks = parseContentBlocks(d);

        const ciroMsg: ChatMessage = {
          id: d.messageId || `ciro-${Date.now()}`,
          role: 'ciro',
          content: d.content || d.response,
          blocks,
          timestamp: Date.now(),
          actionId: d.actionId,
          // Store workflow for deploy-to-canvas
          workflowArtifact: d.workflowArtifact || undefined,
        };
        setMessages(prev => [...prev, ciroMsg]);

        // Refresh mind after action (metabolic state may have changed)
        if (d.executionResult) {
          refreshMind();
          onDataChange?.(); // Notify parent → pulse refresh
        }
      }
    } catch (err) {
      const errMsg: ChatMessage = {
        id: `err-${Date.now()}`,
        role: 'ciro',
        content: 'Something went wrong. Please try again.',
        timestamp: Date.now(),
      };
      setMessages(prev => [...prev, errMsg]);
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  }, [input, sending, sessionId, ciroApi, refreshMind]);

  // ════════════════════════════════════════════════════════════
  // SESSION MANAGEMENT
  // ════════════════════════════════════════════════════════════

  const createSession = useCallback(async () => {
    try {
      const d = await ciroApi({ action: 'create_session' });
      if (d.success && d.sessionId) {
        setSessionId(d.sessionId);
        setMessages([]);
        setSessions(prev => [{
          id: d.sessionId, title: 'New conversation',
          createdAt: Date.now(), messageCount: 0,
        }, ...prev]);
        setShowSessions(false);
      }
    } catch { /* silent */ }
  }, [ciroApi]);

  const deleteSession = useCallback(async (id: string) => {
    try {
      const d = await ciroApi({ action: 'delete_session', sessionId: id });
      if (d.success) {
        setSessions(prev => prev.filter(s => s.id !== id));
        if (sessionId === id) { setSessionId(null); setMessages([]); }
      }
    } catch { /* silent */ }
  }, [ciroApi, sessionId]);

  const renameSession = useCallback(async (id: string, title: string) => {
    try {
      const d = await ciroApi({ action: 'rename_session', sessionId: id, title });
      if (d.success) {
        setSessions(prev => prev.map(s => s.id === id ? { ...s, title } : s));
      }
    } catch { /* silent */ }
    setRenaming(null);
  }, [ciroApi]);

  // ════════════════════════════════════════════════════════════
  // INPUT HANDLING
  // ════════════════════════════════════════════════════════════

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  }, [send]);

  const handleInput = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInput(e.target.value);
    // Auto-resize
    const el = e.target;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 120) + 'px';
  }, []);

  // ════════════════════════════════════════════════════════════
  // DERIVED STATE
  // ════════════════════════════════════════════════════════════

  const sentimentColor = SENTIMENT_COLORS[mind.sentiment] || SENTIMENT_COLORS.stable;
  const isCritical = mind.sentiment === 'critical_concern';
  const hasMessages = messages.length > 0;
  const activeIntention = mind.activeIntentions[0] || null;

  // ════════════════════════════════════════════════════════════
  // RENDER
  // ════════════════════════════════════════════════════════════

  return (
    <div className={s.panel}>

      {/* ═══ SESSION SIDEBAR ═══ */}
      {showSessions && (
        <>
          <div className={s.sidebarOverlay} onClick={() => setShowSessions(false)} />
          <div className={s.sessionPanel}>
            <div className={s.sessionHeader}>
              <span className={s.sessionTitle}>Conversations</span>
              <button className={s.sessionNewBtn} onClick={createSession}>
                <Icon.Plus /> New
              </button>
            </div>
            <div className={s.sessionList}>
              {sessions.length === 0 && (
                <div className={s.sessionEmpty}>No conversations yet</div>
              )}
              {sessions.map(sess => (
                <div
                  key={sess.id}
                  className={`${s.sessionItem} ${sess.id === sessionId ? s.sessionItemActive : ''}`}
                  onClick={() => { setSessionId(sess.id); setShowSessions(false); }}
                >
                  {renaming === sess.id ? (
                    <div className={s.sessionRenameWrap}>
                      <input
                        className={s.sessionRenameInput}
                        value={renameValue}
                        onChange={e => setRenameValue(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') renameSession(sess.id, renameValue);
                          if (e.key === 'Escape') setRenaming(null);
                        }}
                        onBlur={() => renameSession(sess.id, renameValue)}
                        autoFocus
                        onClick={e => e.stopPropagation()}
                      />
                    </div>
                  ) : (
                    <>
                      <div className={s.sessionItemContent}>
                        <span className={s.sessionItemTitle}>{sess.title}</span>
                        <span className={s.sessionItemMeta}>
                          {sess.messageCount} messages
                        </span>
                      </div>
                      <div className={s.sessionActions}>
                        <button
                          className={s.sessionActionBtn}
                          onClick={e => {
                            e.stopPropagation();
                            setRenaming(sess.id);
                            setRenameValue(sess.title);
                          }}
                        >
                          <Icon.Pencil />
                        </button>
                        <button
                          className={`${s.sessionActionBtn} ${s.sessionDeleteBtn}`}
                          onClick={e => { e.stopPropagation(); deleteSession(sess.id); }}
                        >
                          <Icon.Trash />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {/* ═══ HEADER ═══ */}
      <div className={s.header}>
        <div className={s.headerLeft}>
          <button className={s.iconBtn} onClick={() => setShowSessions(true)}>
            <Icon.Menu />
          </button>
        </div>
        <div className={s.headerCenter}>
          <span
            className={`${s.sentimentDot} ${isCritical ? s.sentimentPulse : ''}`}
            style={{ background: sentimentColor, boxShadow: `0 0 6px ${sentimentColor}40` }}
          />
          <span className={s.headerName}>Ciro</span>
          {mind.attention.primary && (
            <span className={s.headerContext}>{mind.attention.primary}</span>
          )}
        </div>
        <div className={s.headerRight}>
          <button className={s.iconBtn} onClick={createSession} title="New conversation">
            <Icon.Plus />
          </button>
          {onClose && (
            <button className={s.iconBtn} onClick={onClose}>
              <Icon.X />
            </button>
          )}
        </div>
      </div>

      {/* ═══ WELCOME (no messages) ═══ */}
      {!hasMessages && (
        <div className={s.welcome}>
          <div className={s.welcomeLogo}>C</div>

          {mind.loaded && (mind.concerns.length > 0 || mind.opportunities.length > 0) ? (
            // Mind-aware welcome: Ciro has something to say
            <div className={s.welcomeMind}>
              <div className={s.welcomeMindTitle}>
                {mind.concerns.length > 0
                  ? `I noticed something about ${mind.attention.primary || 'your data'}`
                  : `${mind.attention.primary || 'Your workspace'} looks good`}
              </div>
              <div className={s.welcomeMindDesc}>
                {mind.concerns[0] || mind.opportunities[0] || 'How can I help?'}
              </div>
              <div className={s.welcomeMindActions}>
                {mind.concerns[0] && (
                  <button
                    className={`${s.welcomeMindBtn} ${s.welcomeMindBtnPrimary}`}
                    onClick={() => send(`What's wrong with ${mind.attention.primary || 'my data'}?`)}
                  >
                    Tell me more
                  </button>
                )}
                <button
                  className={s.welcomeMindBtn}
                  onClick={() => send('Give me a health report')}
                >
                  Run a health check
                </button>
              </div>
            </div>
          ) : (
            // Generic welcome
            <>
              <div className={s.welcomeTitle}>
                {canvasName ? `Ciro · ${canvasName}` : 'Ciro'}
              </div>
              <div className={s.welcomeSubtitle}>
                I can analyze your data, find issues, build enrichment pipelines, and learn from each action.
              </div>
              <div className={s.welcomeGrid}>
                <button className={s.welcomeAction} onClick={() => send('How is my data?')}>
                  <Icon.Activity /> Health check
                </button>
                <button className={s.welcomeAction} onClick={() => send('Find anomalies')}>
                  <Icon.Zap /> Find issues
                </button>
                <button className={s.welcomeAction} onClick={() => send('What can you do?')}>
                  <Icon.Menu /> Capabilities
                </button>
                <button className={s.welcomeAction} onClick={() => send('Explore my entities')}>
                  <Icon.Plus /> Explore
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* ═══ MESSAGES ═══ */}
      {hasMessages && (
        <div className={s.messages}>
          {messages.map(msg => {
            // ── User message ──
            if (msg.role === 'user') {
              return (
                <div key={msg.id} className={s.userMsg}>
                  <div className={s.userBubble}>{msg.content}</div>
                </div>
              );
            }

            // ── Proactive message ──
            if (msg.role === 'proactive' && msg.proactive) {
              return (
                <ProactiveCard
                  key={msg.id}
                  message={msg.proactive}
                  onChoice={c => send(c)}
                  onDismiss={() => dismissProactive(msg.proactive!.id)}
                  onExpandScope={expandScope}
                />
              );
            }

            // ── Ciro message with content blocks ──
            return (
              <div key={msg.id} className={s.ciroMsg}>
                {renderContentBlocks(
                  msg.blocks || (msg.content ? [{ type: 'text', content: msg.content }] : []),
                  msg.actionId,
                )}
                {/* Workflow Artifact — draggable card for canvas */}
                {msg.workflowArtifact && (
                  <div
                    className={s.artifactCard}
                    draggable
                    onDragStart={(e) => {
                      const dragData = JSON.stringify(msg.workflowArtifact);
                      e.dataTransfer.setData('application/n8n-node-data', dragData);
                      e.dataTransfer.setData('text/plain', dragData);
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    onClick={() => onDeployWorkflow?.(msg.workflowArtifact)}
                  >
                    <div className={s.artifactHeader}>
                      <span className={s.artifactIcon}>⚡</span>
                      <div className={s.artifactInfo}>
                        <span className={s.artifactName}>{msg.workflowArtifact.workflowName}</span>
                        <span className={s.artifactMeta}>{msg.workflowArtifact.nodes?.length || 0} steps · Drag to canvas</span>
                      </div>
                      <span className={s.artifactGrip}>⠿</span>
                    </div>
                    <div className={s.artifactSteps}>
                      {(msg.workflowArtifact.nodes || []).map((node: any, i: number) => (
                        <div key={i} className={s.artifactStep}>
                          <span className={s.artifactStepDot} style={{
                            background: node.trigger ? '#22c55e' : '#818cf8',
                          }} />
                          <span className={s.artifactStepName}>{node.displayName}</span>
                          {i < (msg.workflowArtifact.nodes?.length || 0) - 1 && (
                            <span className={s.artifactStepArrow}>→</span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {/* Typing indicator */}
          {sending && (
            <div className={s.typing}>
              <span className={s.typingSpin}><Icon.Loader /></span>
              <span>Ciro is thinking…</span>
            </div>
          )}

          <div ref={endRef} />
        </div>
      )}

      {/* ═══ METABOLIC PULSE ═══ */}
      {mind.loaded && mind.metabolic.techniqueUses > 0 && (
        <div className={s.metabolicPulse}>
          <span className={s.metabolicPulseItem}>
            <Icon.Activity />
            {mind.metabolic.techniqueUses} techniques · {Math.round(mind.metabolic.avgSuccess * 100)}%
          </span>
          <span className={s.metabolicPulseItem}>
            {mind.metabolic.provenPatterns} patterns
          </span>
          {mind.metabolic.blindSpots > 0 && (
            <span className={`${s.metabolicPulseItem} ${s.metabolicPulseWarn}`}>
              {mind.metabolic.blindSpots} blind spot{mind.metabolic.blindSpots !== 1 ? 's' : ''}
            </span>
          )}
        </div>
      )}

      {/* ═══ INPUT ═══ */}
      <div className={s.inputArea}>
        {/* Active intention strip */}
        {activeIntention && (
          <div className={s.intentionStrip} style={{
            borderColor: `${URGENCY_COLORS[activeIntention.urgency] || '#14b8a6'}18`,
            color: URGENCY_COLORS[activeIntention.urgency] || '#14b8a6',
          }}>
            <Icon.Zap />
            <span className={s.intentionStripText}>{activeIntention.goal}</span>
            <span className={s.intentionStripBadge} style={{
              background: `${URGENCY_COLORS[activeIntention.urgency] || '#14b8a6'}15`,
            }}>
              {activeIntention.urgency}
            </span>
          </div>
        )}

        <div className={s.inputWrap}>
          <textarea
            ref={inputRef}
            className={s.input}
            value={input}
            onChange={handleInput}
            onKeyDown={handleKeyDown}
            placeholder={
              activeIntention
                ? `Ask about ${activeIntention.goal.toLowerCase()}…`
                : activeTypeName
                  ? `Ask Ciro about ${activeTypeName}…`
                  : 'Ask Ciro about your data…'
            }
            rows={1}
            disabled={sending}
          />
          <button
            className={`${s.sendBtn} ${input.trim() ? s.sendBtnActive : ''}`}
            onClick={() => send()}
            disabled={!input.trim() || sending}
          >
            <Icon.Send />
          </button>
        </div>
      </div>
    </div>
  );

  // ════════════════════════════════════════════════════════════
  // BLOCK RENDERER — The core of the conversational paradigm
  //
  // Each ContentBlock maps to exactly one component.
  // Text is the default. Everything else appears when earned.
  // ════════════════════════════════════════════════════════════

  function renderContentBlocks(blocks: ContentBlock[], actionId?: string) {
    return blocks.map((block, i) => {
      const key = `block-${i}`;

      switch (block.type) {
        case 'text':
          return block.content ? (
            <div key={key} className={s.ciroText}>{block.content}</div>
          ) : null;

        case 'thinking':
          return <ThinkingBlock key={key} content={block.content} />;

        case 'tasks':
          return <TaskTree key={key} tasks={block.tasks} />;

        case 'artifact':
          return <ArtifactCard key={key} artifact={block.artifact} />;

        // ── FIX TS2322 + TS7006: typed stepId, correct component ──
        case 'approval':
          return (
            <ApprovalGate
              key={key}
              //@ts-ignore
              approval={block.approval}
              onApprove={(stepId: string) => approveAction(actionId || '', stepId)}
              onReject={(stepId: string) => rejectAction(actionId || '', stepId)}
            />
          );

        case 'metabolic_insight':
          return <MetabolicInsight key={key} insight={block.insight} />;

        case 'investigation':
          return (
            <InvestigationCard
              key={key}
              investigation={block.investigation}
              onContinue={desc => send(desc)}
              onSkip={() => {}}
            />
          );

        case 'hypothesis':
          return (
            <HypothesisCard
              key={key}
              hypothesis={block.hypothesis}
              onVerify={stmt => send(`Verify: ${stmt}`)}
              onExplore={stmt => send(`Tell me more about: ${stmt}`)}
            />
          );

        case 'report':
          return (
            <ReportArtifact
              key={key}
              title={block.title}
              content={block.content}
              format={block.format}
            />
          );

        case 'pipeline':
          return (
            <PipelineTrace
              key={key}
              workflowName={block.workflowName}
              nodes={block.nodes}
              totalDurationMs={block.totalDurationMs}
            />
          );

        case 'data_preview':
          return (
            <DataPreview
              key={key}
              title={block.title}
              samples={block.samples}
              totalProcessed={block.totalProcessed}
              totalSelected={block.totalSelected}
              rollbackAvailable={block.rollbackAvailable}
              onRollback={
                block.rollbackAvailable && actionId
                  ? () => rollbackTransformation(actionId)
                  : undefined
              }
            />
          );

        default:
          return null;
      }
    });
  }
}