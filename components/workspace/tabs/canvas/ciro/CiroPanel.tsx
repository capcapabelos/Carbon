// ═══════════════════════════════════════════════════════════════════
// CiroPanel.tsx — v4.1 Snippets + Auto-Introduction
//
// The chat IS the interface. Blocks arrive when earned.
// A conversation with a cognitive agent that can perceive,
// think, design actions, execute them, and learn from results.
//
// v4.1: Auto-introduction for scaffolded snippets.
//   When user enters an empty snippet, Ciro streams a contextual
//   welcome showing what it knows and how this snippet connects
//   to siblings. No user message — Ciro speaks first.
// v4.0: Session sidebar replaced with SnippetsExplorer.
//
// ARCHITECTURE:
//   CiroPanel (this file)
//   ├── CiroPanel.module.css     — Chat layout + tokens
//   ├── hooks/useCiroMind.ts     — Brain: mind state, actions, content parser
//   ├── hooks/useSnippets.ts     — Folder/snippet hierarchy (Supabase)
//   ├── snippets/SnippetsExplorer — Folder tree sidebar
//   └── blocks/                   — Content blocks (imported, rendered inline)
//       ├── ThinkingBlock         — Collapsible reasoning
//       ├── TaskTree              — Step execution tree
//       ├── ApprovalGate          — Action approval with preview
//       ├── ArtifactCard          — Health/enrichment/transform/workflow results
//       ├── MetabolicInsight      — What Ciro learned
//       ├── ProactiveCard         — Ciro-initiated suggestions
//       ├── InvestigationCard     — Multi-step investigation progress
//       ├── HypothesisCard        — Hypothesis lifecycle
//       ├── ReportArtifact        — Generated report with copy/expand
//       ├── PipelineTrace         — Workflow node chain
//       └── DataPreview           — Transform preview + rollback
//
// FLOW:
//   User opens snippet → sessionId loaded → history loaded
//   User sends message → API response → parseContentBlocks()
//   → ContentBlock[] → each block renders its component inline
//   → snippet metadata updated (preview, count, intent)
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, {
  useState, useEffect, useRef, useCallback, useMemo,
} from 'react';

// ── Hooks ──
import {
  useCiroMind,
  parseContentBlocks,
  type ContentBlock,
  type Sentiment,
  type ActiveIntention,
  type ProactiveMessage,
  type CiroMindState,
} from './hooks/useCiroMind';
import { useSnippets } from './hooks/useSnippets';

// ── Snippets sidebar ──
import SnippetsExplorer from './snippets/SnippetsExplorer';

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
  ciroApi?: (payload: any) => Promise<any>;
  activeTypeName?: string | null;
  onDataChange?: () => void;
  onClose?: () => void;
  onDeployWorkflow?: (dragData: any) => void;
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
  workflowArtifact?: any;
  /** Spawned snippets from Ciro's response */
  spawnedSnippets?: SpawnedSnippet[];
}

interface SpawnedSnippet {
  name: string;
  reason: string;
  focus: string[];
  icon: string | null;
  color: string | null;
  snippetId?: string; // set after creation
}

// ── Extract <spawn_snippet /> tags from Ciro's response ──
function extractSpawnTags(text: string): { cleanText: string; spawns: SpawnedSnippet[] } {
  const spawns: SpawnedSnippet[] = [];
  const regex = /<spawn_snippet\s+([^/]*?)\/>/g;
  let match;

  while ((match = regex.exec(text)) !== null) {
    const attrs = match[1];
    const get = (key: string) => {
      const m = attrs.match(new RegExp(`${key}="([^"]*?)"`));
      return m ? m[1] : '';
    };
    spawns.push({
      name: get('name') || 'New workspace',
      reason: get('reason') || '',
      focus: (get('focus') || '').split(',').map(s => s.trim()).filter(Boolean),
      icon: get('icon') || null,
      color: get('color') || null,
    });
  }

  const cleanText = text.replace(/<spawn_snippet\s+[^/]*?\/>/g, '').replace(/\n{3,}/g, '\n\n').trim();
  return { cleanText, spawns };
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
  Home: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12l9-8 9 8"/><path d="M5 10v9a1 1 0 001 1h3v-5h6v5h3a1 1 0 001-1v-9"/></svg>,
  Plus: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>,
  X: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>,
  Send: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>,
  Loader: () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>,
  Activity: () => <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>,
  Zap: () => <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10"/></svg>,
};

// ════════════════════════════════════════════════════════════════
// SSE STREAM CONSUMER
// ════════════════════════════════════════════════════════════════

function n8nWorkflowToDragData(workflow: any, workflowName: string): any {
  const nodes = (workflow.nodes || []).map((n: any, i: number) => {
    const nodeType = n.type || n.name || 'unknown';
    const isTrigger = i === 0 && (
      nodeType.toLowerCase().includes('trigger') ||
      nodeType.toLowerCase().includes('webhook') ||
      n.trigger === true
    );
    return {
      type: nodeType, name: nodeType,
      displayName: n.name || n.displayName || nodeType.split('.').pop() || `Step ${i + 1}`,
      description: n.notes || n.description || '',
      trigger: isTrigger,
      isAI: nodeType.toLowerCase().includes('ai') || nodeType.toLowerCase().includes('llm'),
      inputs: [{ type: 'main', index: 0 }], outputs: [{ type: 'main', index: 0 }],
      params: n.parameters || {}, parameters: n.parameters || {},
      stepData: {
        technical_action: nodeType,
        display_title: n.name || nodeType.split('.').pop() || `Step ${i + 1}`,
        human_description: n.notes || '', status: 'ready', required_params: [],
      },
      workflowOrigin: {
        workflowId: `ciro-wf-${Date.now()}`, workflowName, stepIndex: i,
        originalStep: { params: n.parameters || {}, technical_action: nodeType },
      },
    };
  });

  const connections: Array<{ from: number; to: number }> = [];
  const n8nConns = workflow.connections || {};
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
        if (targetIdx !== undefined) connections.push({ from: sourceIdx, to: targetIdx });
      }
    }
  }
  if (connections.length === 0 && nodes.length > 1) {
    for (let i = 0; i < nodes.length - 1; i++) connections.push({ from: i, to: i + 1 });
  }
  return { type: 'workflow' as const, nodes, connections, workflowId: `ciro-wf-${Date.now()}`, workflowName };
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

    for (const line of chunk.split('\n')) {
      if (line.startsWith('data: ')) {
        const data = line.slice(6);
        if (data === '[DONE]') continue;
        try {
          const parsed = JSON.parse(data);
          if (parsed.blocks) { structuredBlocks = parsed.blocks; continue; }
          if (parsed.text) fullText += parsed.text;
          if (parsed.content) fullText += parsed.content;
          if (parsed.choices?.[0]?.delta?.content) fullText += parsed.choices[0].delta.content;
        } catch {
          fullText += data;
        }
      }
    }
  }

  const actionId = res.headers.get('X-Ciro-ActionId') || undefined;
  const intent = res.headers.get('X-Ciro-Intent') || 'general_chat';
  const executionResult = res.headers.get('X-Ciro-ExecutionResult') === 'true'
    || !!structuredBlocks?.executionResult;

  return {
    success: true, content: fullText, intent, actionId, executionResult,
    messageId: `ciro-${Date.now()}`,
    ...(structuredBlocks?.executionResult ? { executionResult: structuredBlocks.executionResult } : {}),
    ...(structuredBlocks?.metabolicInsight ? { metabolicInsight: structuredBlocks.metabolicInsight } : {}),
    ...(structuredBlocks?.feedback ? { feedbackSummary: structuredBlocks.feedback } : {}),
  };
}

// ════════════════════════════════════════════════════════════════
// MAIN COMPONENT
// ════════════════════════════════════════════════════════════════

export default function CiroPanel({
  userId, canvasId, canvasName,
  ciroApi: externalCiroApi,
  activeTypeName, onDataChange, onClose, onUnreadChange, onDeployWorkflow,
}: CiroPanelProps) {

  // ── Build API bridge ──
  const ciroApi = useMemo(() => {
    if (externalCiroApi) return externalCiroApi;
    return async (payload: any): Promise<any> => {
      const res = await fetch('/api/canvas-workflows/ciro', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, userId, canvasId }),
      });
      if (!res.ok) throw new Error(`API error: ${res.status}`);
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('text/event-stream')) return await consumeStream(res);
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

  // ── Snippets (replaces old session management) ──
  const snippets = useSnippets(userId, canvasId, ciroApi);

  // ── Notify parent of unread changes ──
  useEffect(() => {
    onUnreadChange?.(unreadCount);
  }, [unreadCount, onUnreadChange]);

  // ── Chat state ──
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [showSnippets, setShowSnippets] = useState(false);

  // ── Track which snippet is active to detect transitions ──
  const prevSnippetIdRef = useRef<string | null>(null);
  const introducedRef = useRef<Set<string>>(new Set());

  // ── Session ID derived from active snippet ──
  const [sessionId, setSessionId] = useState<string | null>(null);

  // ── Snippet transition: clear state when switching snippets ──
  useEffect(() => {
    const active = snippets.activeSnippet;
    const newId = active?.id || null;
    const prevId = prevSnippetIdRef.current;

    if (newId !== prevId) {
      setMessages([]);
      setSending(false);
      prevSnippetIdRef.current = newId;
    }

    if (active?.sessionId) {
      setSessionId(active.sessionId);
    } else {
      setSessionId(null);
    }
  }, [snippets.activeSnippet]);

  // ── Refs ──
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // ── Auto-scroll ──
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  // ── Load history when session changes ──
  useEffect(() => {
    if (!sessionId) return;
    (async () => {
      try {
        const d = await ciroApi({ action: 'history', sessionId });
        if (d.success && d.messages?.length > 0) {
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
  // SEND MESSAGE — Uses ciroApi bridge (buffered streaming)
  // ════════════════════════════════════════════════════════════

  const send = useCallback(async (text?: string) => {
    const msg = (text || input).trim();
    if (!msg || sending) return;

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: msg,
      timestamp: Date.now(),
    };
    setMessages(prev => [...prev, userMsg]);
    setInput('');
    setSending(true);

    if (inputRef.current) inputRef.current.style.height = 'auto';

    try {
      const d = await ciroApi({
        action: 'chat',
        message: msg,
        sessionId,
      });

      if (d.success) {
        let activeSessionId = sessionId;

        if (d.sessionId && !sessionId) {
          activeSessionId = d.sessionId;
          setSessionId(d.sessionId);
          if (snippets.activeSnippetId && !snippets.activeSnippet?.sessionId) {
            snippets.updateItem(snippets.activeSnippetId, { sessionId: d.sessionId });
          }
        }

        const blocks = parseContentBlocks(d);
        const rawContent = d.content || d.response || '';

        // ── Extract spawn tags — Ciro can create new workspaces ──
        const { cleanText: ciroContent, spawns } = extractSpawnTags(rawContent);

        // Create spawned snippets asynchronously
        const createdSpawns: SpawnedSnippet[] = [];
        for (const spawn of spawns) {
          try {
            const parentId = snippets.activeSnippet?.parentId || snippets.currentFolderId;
            const item = await snippets.createItem({
              type: 'snippet',
              name: spawn.name,
              icon: spawn.icon ?? undefined,
              color: spawn.color ?? undefined,
              parentId,
              metadata: {
                origin: 'ciro_spawned',
                reason: spawn.reason,
                focusEntities: spawn.focus,
                relatedEntities: snippets.activeSnippet?.metadata?.focusEntities || [],
                category: 'investigation',
                description: spawn.reason,
                spawnedFrom: snippets.activeSnippetId,
              },
            });
            if (item) createdSpawns.push({ ...spawn, snippetId: item.id });
          } catch { /* silent — snippet creation is non-critical */ }
        }

        const ciroMsg: ChatMessage = {
          id: d.messageId || `ciro-${Date.now()}`,
          role: 'ciro',
          content: ciroContent,
          blocks: spawns.length > 0
            ? [{ type: 'text' as const, content: ciroContent }, ...blocks.filter(b => b.type !== 'text')]
            : blocks,
          timestamp: Date.now(),
          actionId: d.actionId,
          workflowArtifact: d.workflowArtifact || undefined,
          spawnedSnippets: createdSpawns.length > 0 ? createdSpawns : undefined,
        };
        setMessages(prev => [...prev, ciroMsg]);

        // ── Persist Ciro's response to Neo4j for history ──
        if (activeSessionId && ciroContent) {
          ciroApi({
            action: 'persist_message',
            sessionId: activeSessionId,
            messageId: ciroMsg.id,
            role: 'ciro',
            content: ciroContent,
          }).catch(() => {}); // fire-and-forget
        }

        if (snippets.activeSnippetId) {
          snippets.updateSnippetMeta(snippets.activeSnippetId, {
            lastMessagePreview: msg.slice(0, 80),
            messageCount: (snippets.activeSnippet?.metadata?.messageCount || 0) + 2,
            intent: d.intent !== 'general_chat' ? d.intent : undefined,
            isActive: !!d.executionResult,
          });
        }

        if (d.executionResult) {
          refreshMind();
          onDataChange?.();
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
  }, [input, sending, sessionId, ciroApi, refreshMind, onDataChange, snippets]);

  // ── Stable ref for ciroApi (avoids useEffect re-runs) ──
  const ciroApiRef = useRef(ciroApi);
  ciroApiRef.current = ciroApi;

  // ════════════════════════════════════════════════════════════
  // AUTO-INTRODUCE — Ciro presents the snippet from its own
  // cognitive state. No instruction array, no user message.
  // The snippetContext enriches the system prompt so Ciro
  // speaks from its actual understanding of the data.
  // ════════════════════════════════════════════════════════════

  useEffect(() => {
    const snippet = snippets.activeSnippet;
    if (!snippet || snippet.type !== 'snippet') return;
    if (snippet.sessionId) return;
    if (introducedRef.current.has(snippet.id)) return;

    const meta = snippet.metadata as any;
    if (meta?.origin !== 'scaffold' && meta?.origin !== 'ciro_spawned') return;

    introducedRef.current.add(snippet.id);

    const folderName = snippets.breadcrumbs.length > 1
      ? snippets.breadcrumbs[snippets.breadcrumbs.length - 1]?.name
      : undefined;

    setSending(true);

    const timer = setTimeout(async () => {
      try {
        // Ciro introduces itself using its cognitive system.
        // The snippetContext enriches the system prompt with focus entities,
        // siblings, patterns — Ciro speaks from its own understanding.
        const d = await ciroApiRef.current({
          action: 'chat',
          message: '[introduce]',
          sessionId: null,
          snippetContext: {
            snippetId: snippet.id,
            snippetName: snippet.name,
            category: meta.category || 'overview',
            focusEntities: meta.focusEntities || [],
            relatedEntities: meta.relatedEntities || [],
            ambientEntities: meta.ambientEntities || [],
            siblings: meta.siblings || [],
            folderName,
            isIntroduction: true,
            description: meta.description || '',
            reason: meta.reason || '',
            sourcePatterns: meta.sourcePatterns || [],
          },
        });

        if (d?.success) {
          const newSessionId = d.sessionId;

          // Link session to snippet
          if (newSessionId) {
            setSessionId(newSessionId);
            snippets.updateItem(snippet.id, { sessionId: newSessionId });
          }

          // Only Ciro's message — no user bubble
          const blocks = parseContentBlocks(d);
          const rawContent = d.content || d.response || '';
          const { cleanText: ciroContent, spawns } = extractSpawnTags(rawContent);
          const ciroMsgId = d.messageId || `ciro-intro-${Date.now()}`;

          // Create any spawned snippets
          const createdSpawns: SpawnedSnippet[] = [];
          for (const spawn of spawns) {
            try {
              const item = await snippets.createItem({
                type: 'snippet', name: spawn.name,
                icon: spawn.icon ?? undefined, color: spawn.color ?? undefined,
                parentId: snippet.parentId || snippets.currentFolderId,
                metadata: { origin: 'ciro_spawned', reason: spawn.reason, focusEntities: spawn.focus, spawnedFrom: snippet.id, category: 'investigation' },
              });
              if (item) createdSpawns.push({ ...spawn, snippetId: item.id });
            } catch {}
          }

          setMessages([{
            id: ciroMsgId,
            role: 'ciro',
            content: ciroContent,
            blocks: spawns.length > 0
              ? [{ type: 'text' as const, content: ciroContent }, ...blocks.filter(b => b.type !== 'text')]
              : blocks,
            timestamp: Date.now(),
            spawnedSnippets: createdSpawns.length > 0 ? createdSpawns : undefined,
          }]);

          // ── Persist Ciro's intro to Neo4j for history ──
          if (newSessionId && ciroContent) {
            ciroApiRef.current({
              action: 'persist_message',
              sessionId: newSessionId,
              messageId: ciroMsgId,
              role: 'ciro',
              content: ciroContent,
            }).catch(() => {});
          }

          snippets.updateSnippetMeta(snippet.id, {
            lastMessagePreview: 'Introduction',
            messageCount: 1,
            isActive: true,
          });
        }
      } catch (err) {
        console.warn('[CiroPanel] Auto-introduce failed:', err);
      } finally {
        setSending(false);
      }
    }, 500);

    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snippets.activeSnippet]);

  // ════════════════════════════════════════════════════════════
  // SNIPPET QUICK ACTIONS (from header)
  // ════════════════════════════════════════════════════════════

  const handleNewSnippet = useCallback(async () => {
    const item = await snippets.createItem({
      type: 'snippet',
      name: `Snippet – ${new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}`,
    });
    if (item) {
      snippets.openSnippet(item.id);
      setShowSnippets(false);
    }
  }, [snippets]);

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
  const hasActiveSnippet = !!snippets.activeSnippetId;
  const snippetName = snippets.activeSnippet?.name || null;

  // ════════════════════════════════════════════════════════════
  // RENDER
  // ════════════════════════════════════════════════════════════

  return (
    <div className={s.panel}>

      {/* ═══ SNIPPETS SIDEBAR (replaces old session sidebar) ═══ */}
      {showSnippets && (
        <>
          <div className={s.sidebarOverlay} onClick={() => setShowSnippets(false)} />
          <div className={s.sessionPanel}>
            <SnippetsExplorer
              items={snippets.items}
              breadcrumbs={snippets.breadcrumbs}
              currentFolderId={snippets.currentFolderId}
              activeSnippetId={snippets.activeSnippetId}
              isLoading={snippets.isLoading}
              onNavigateToFolder={snippets.navigateToFolder}
              onNavigateUp={snippets.navigateUp}
              onOpenSnippet={(id) => {
                snippets.openSnippet(id);
                setShowSnippets(false);
              }}
              onCreateItem={snippets.createItem}
              onRenameItem={snippets.renameItem}
              onTrashItem={snippets.trashItem}
              onTogglePin={snippets.togglePin}
              onUpdateItem={async (id, updates) => {
                return snippets.updateItem(id, updates);
              }}
              onClose={() => setShowSnippets(false)}
            />
          </div>
        </>
      )}

      {/* ═══ HEADER ═══ */}
      <div className={s.header}>
        <div className={s.headerLeft}>
          <button className={s.iconBtn} onClick={() => setShowSnippets(true)} title="Browse">
            <Icon.Menu />
          </button>
          {hasActiveSnippet && (
            <button
              className={s.iconBtn}
              onClick={() => {
                snippets.setActiveSnippetId(null);
                snippets.navigateToFolder(null);
              }}
              title="Home"
            >
              <Icon.Home />
            </button>
          )}
        </div>
        <div className={s.headerCenter}>
          <span
            className={`${s.sentimentDot} ${isCritical ? s.sentimentPulse : ''}`}
            style={{ background: sentimentColor, boxShadow: `0 0 6px ${sentimentColor}40` }}
          />
          <span className={s.headerName}>
            {snippetName || 'Ciro'}
          </span>
          {mind.attention.primary && !snippetName && (
            <span className={s.headerContext}>{mind.attention.primary}</span>
          )}
        </div>
        <div className={s.headerRight}>
          <button className={s.iconBtn} onClick={handleNewSnippet} title="New snippet">
            <Icon.Plus />
          </button>
          {onClose && (
            <button className={s.iconBtn} onClick={onClose}>
              <Icon.X />
            </button>
          )}
        </div>
      </div>

      {/* ═══ NO SNIPPET SELECTED — Show folders inline ═══ */}
      {!hasActiveSnippet && (
        <div className={s.messages} style={{ padding: 0 }}>
          <SnippetsExplorer
            items={snippets.items}
            breadcrumbs={snippets.breadcrumbs}
            currentFolderId={snippets.currentFolderId}
            activeSnippetId={snippets.activeSnippetId}
            isLoading={snippets.isLoading}
            onNavigateToFolder={snippets.navigateToFolder}
            onNavigateUp={snippets.navigateUp}
            onOpenSnippet={(id) => { snippets.openSnippet(id); }}
            onCreateItem={snippets.createItem}
            onRenameItem={snippets.renameItem}
            onTrashItem={snippets.trashItem}
            onTogglePin={snippets.togglePin}
            onUpdateItem={async (id, updates) => snippets.updateItem(id, updates)}
            onClose={() => {}}
          />
        </div>
      )}

      {/* ═══ MESSAGES — always visible when snippet is active ═══ */}
      {hasActiveSnippet && (
        <div className={s.messages}>
          {messages.map(msg => {
            if (msg.role === 'user') {
              return (
                <div key={msg.id} className={s.userMsg}>
                  <div className={s.userBubble}>{msg.content}</div>
                </div>
              );
            }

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

            return (
              <div key={msg.id} className={s.ciroMsg}>
                {renderContentBlocks(
                  msg.blocks || (msg.content ? [{ type: 'text', content: msg.content }] : []),
                  msg.actionId,
                )}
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
                {/* ── Spawned workspaces — Ciro created these during the conversation ── */}
                {msg.spawnedSnippets && msg.spawnedSnippets.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
                    {msg.spawnedSnippets.map((spawn, i) => (
                      <div
                        key={i}
                        onClick={() => spawn.snippetId && snippets.openSnippet(spawn.snippetId)}
                        style={{
                          display: 'flex', alignItems: 'center', gap: 10,
                          padding: '10px 12px', borderRadius: 8,
                          background: 'var(--ws-surface-1, #1e1e2e)',
                          border: '1px solid var(--ws-border, #2a2a3a)',
                          cursor: spawn.snippetId ? 'pointer' : 'default',
                          transition: 'border-color 0.15s',
                        }}
                        onMouseEnter={(e) => e.currentTarget.style.borderColor = spawn.color || '#3b82f6'}
                        onMouseLeave={(e) => e.currentTarget.style.borderColor = 'var(--ws-border, #2a2a3a)'}
                      >
                        <div style={{
                          width: 28, height: 28, borderRadius: 6,
                          background: `${spawn.color || '#3b82f6'}20`,
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          flexShrink: 0,
                        }}>
                          <span style={{ fontSize: 12, color: spawn.color || '#3b82f6' }}>✦</span>
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--ws-text-primary, #e4e4e7)' }}>
                            {spawn.name}
                          </div>
                          {spawn.reason && (
                            <div style={{ fontSize: 10, color: 'var(--ws-text-tertiary, #71717a)', marginTop: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {spawn.reason}
                            </div>
                          )}
                        </div>
                        <span style={{ fontSize: 10, color: 'var(--ws-text-tertiary, #71717a)' }}>Open →</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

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
      {hasActiveSnippet && (
        <div className={s.inputArea}>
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
      )}
    </div>
  );

  // ════════════════════════════════════════════════════════════
  // BLOCK RENDERER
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