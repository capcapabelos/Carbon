// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/canvas/ciro/CiroPanel.tsx
//
// CIRO PANEL — Canvas-scoped AI assistant sidebar
//
// Features:
//   - Multi-session chat (create, switch, delete, rename)
//   - Session sidebar with elegant slide-in overlay
//   - Streaming conversation with progressive token rendering
//   - Action execution with JSON response handling
//   - Persistent history per session (Supabase)
//   - Proactive messages from consciousness worker
//   - Focus awareness (knows which type user is viewing)
//
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import styles from './CiroPanel.module.css';

// ── TYPES ──

interface Message {
  id: string;
  role: 'user' | 'ciro';
  content: string;
  timestamp: string;
  choices?: Array<{ label: string; value: string; description?: string }>;
  actionExecuted?: { actionId: string; success: boolean; data?: any };
  workflowArtifact?: {
    type: 'workflow';
    workflowId: string;
    workflowName: string;
    nodes: Array<{
      type: string;
      name: string;
      displayName: string;
      description?: string;
      trigger?: boolean;
      params?: Record<string, any>;
      parameters?: Record<string, any>;
      stepData?: any;
      workflowOrigin?: any;
    }>;
    connections: Array<{ from: number; to: number }>;
  };
}

interface ChatSession {
  id: string;
  title: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

interface CiroPanelProps {
  userId: string;
  canvasId: string;
  activeTypeName?: string | null;
  canvasName?: string;
  onDataChange?: () => void;
  onClose: () => void;
}

// ── ICONS ──

const IconClose = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>;
const IconSend = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>;
const IconChart = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>;
const IconSparkle = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8z"/></svg>;
const IconAlert = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>;
const IconFile = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>;
const IconMenu = () => <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>;
const IconPlus = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>;
const IconTrash = () => <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg>;
const IconEdit = () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>;
const IconCheck = () => <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="20 6 9 17 4 12"/></svg>;
const IconGrip = () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="9" cy="5" r="1"/><circle cx="15" cy="5" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="19" r="1"/><circle cx="15" cy="19" r="1"/></svg>;
const IconWorkflow = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="3" width="6" height="6" rx="1"/><rect x="9" y="15" width="6" height="6" rx="1"/><path d="M6 9v3a1 1 0 001 1h4M18 9v3a1 1 0 01-1 1h-4M12 13v2"/></svg>;
const IconArrowRight = () => <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>;

// ═══════════════════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════════════════

export default function CiroPanel({
  userId, canvasId, activeTypeName, canvasName, onDataChange, onClose,
}: CiroPanelProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [ciroStatus, setCiroStatus] = useState<string>('learning');

  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [showSidebar, setShowSidebar] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const hasLoadedRef = useRef(false);
  const renameInputRef = useRef<HTMLInputElement>(null);

  // ── API helper ──
  const ciroApi = useCallback((payload: Record<string, any>) =>
    fetch('/api/canvas-workflows/ciro', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, canvasId, ...payload }),
    }).then(r => r.json()).catch(() => ({ success: false })),
  [userId, canvasId]);

  // ── Persist message (fire-and-forget) ──
  const persistMessage = useCallback((
    role: 'user' | 'ciro', content: string, metadata?: Record<string, any>,
  ) => {
    fetch('/api/canvas-workflows/ciro', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'save_message', userId, canvasId,
        sessionId: activeSessionId, role, content,
        metadata: metadata || null,
      }),
    }).catch(() => {});
  }, [userId, canvasId, activeSessionId]);

  // ── Auto-scroll ──
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isTyping]);

  // ── Focus rename input ──
  useEffect(() => {
    if (renamingId) renameInputRef.current?.focus();
  }, [renamingId]);

  // ═══════════════════════════════════════════════════════════════
  // INITIAL LOAD
  // ═══════════════════════════════════════════════════════════════

  useEffect(() => {
    if (hasLoadedRef.current || !userId || !canvasId) return;
    hasLoadedRef.current = true;

    ciroApi({ action: 'list_sessions' }).then(async (d) => {
      if (d.success && d.sessions?.length > 0) {
        setSessions(d.sessions);
        const latestId = d.sessions[0].id;
        setActiveSessionId(latestId);
        const hist = await ciroApi({ action: 'history', sessionId: latestId, limit: 50 });
        if (hist.success && hist.messages?.length > 0) setMessages(hist.messages);
      }
    });

    ciroApi({ action: 'awareness' }).then(d => {
      if (d.success && d.awareness) setCiroStatus(d.awareness.status || 'learning');
    });
  }, [userId, canvasId, ciroApi]);

  // ═══════════════════════════════════════════════════════════════
  // SESSION MANAGEMENT
  // ═══════════════════════════════════════════════════════════════

  const createSession = useCallback(async () => {
    const d = await ciroApi({ action: 'create_session' });
    if (d.success && d.session) {
      setSessions(prev => [d.session, ...prev]);
      setActiveSessionId(d.session.id);
      setMessages([]);
      setShowSidebar(false);
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, [ciroApi]);

  const switchSession = useCallback(async (sessionId: string) => {
    if (sessionId === activeSessionId) { setShowSidebar(false); return; }
    setActiveSessionId(sessionId);
    setMessages([]);
    setShowSidebar(false);
    const hist = await ciroApi({ action: 'history', sessionId, limit: 50 });
    if (hist.success && hist.messages?.length > 0) setMessages(hist.messages);
  }, [activeSessionId, ciroApi]);

  const deleteSession = useCallback(async (sessionId: string) => {
    const remaining = sessions.filter(s => s.id !== sessionId);
    await ciroApi({ action: 'delete_session', sessionId });
    setSessions(remaining);

    if (sessionId === activeSessionId) {
      if (remaining.length > 0) {
        setActiveSessionId(remaining[0].id);
        const hist = await ciroApi({ action: 'history', sessionId: remaining[0].id, limit: 50 });
        setMessages(hist.success && hist.messages?.length > 0 ? hist.messages : []);
      } else {
        setActiveSessionId(null);
        setMessages([]);
      }
    }
  }, [activeSessionId, sessions, ciroApi]);

  const startRename = useCallback((s: ChatSession) => {
    setRenamingId(s.id);
    setRenameValue(s.title);
  }, []);

  const confirmRename = useCallback(async () => {
    if (!renamingId || !renameValue.trim()) { setRenamingId(null); return; }
    await ciroApi({ action: 'rename_session', sessionId: renamingId, title: renameValue.trim() });
    setSessions(prev => prev.map(s =>
      s.id === renamingId ? { ...s, title: renameValue.trim() } : s
    ));
    setRenamingId(null);
  }, [renamingId, renameValue, ciroApi]);

  // ═══════════════════════════════════════════════════════════════
  // SEND MESSAGE
  // ═══════════════════════════════════════════════════════════════

  const sendMessage = useCallback(async (text: string) => {
    if (!text.trim() || isTyping) return;

    // Auto-create session if none
    let sid = activeSessionId;
    if (!sid) {
      const d = await ciroApi({ action: 'create_session' });
      if (d.success && d.session) {
        sid = d.session.id;
        setSessions(prev => [d.session, ...prev]);
        setActiveSessionId(sid);
      }
    }

    const userMsg: Message = {
      id: `user-${Date.now()}`, role: 'user',
      content: text.trim(), timestamp: new Date().toISOString(),
    };
    const ciroMsgId = `ciro-${Date.now()}`;
    setMessages(prev => [...prev, userMsg]);
    setInputValue('');
    setIsTyping(true);
    persistMessage('user', text.trim());

    try {
      const history = messages.slice(-20).map(m => ({
        role: m.role === 'ciro' ? 'assistant' : 'user', content: m.content,
      }));

      const res = await fetch('/api/canvas-workflows/ciro', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'chat', userId, canvasId,
          message: text.trim(), conversationHistory: history,
          activeTypeName: activeTypeName || undefined,
        }),
      });

      const ct = res.headers.get('content-type') || '';

      if (ct.includes('text/plain') && res.body) {
        setMessages(prev => [...prev, {
          id: ciroMsgId, role: 'ciro', content: '', timestamp: new Date().toISOString(),
        }]);
        setIsTyping(false);

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let acc = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          acc += decoder.decode(value, { stream: true });
          const snap = acc;
          setMessages(prev => prev.map(m => m.id === ciroMsgId ? { ...m, content: snap } : m));
        }
        if (acc.trim()) {
          persistMessage('ciro', acc.trim());
          // Update session title hint in local state
          if (sessions.length > 0 && sid) {
            setSessions(prev => prev.map(s =>
              s.id === sid ? { ...s, messageCount: s.messageCount + 2 } : s
            ));
          }
        } else {
          setMessages(prev => prev.map(m => m.id === ciroMsgId
            ? { ...m, content: 'No pude generar una respuesta.' } : m));
        }
      } else {
        const data = await res.json();
        if (data.success && data.response) {
          setMessages(prev => [...prev, {
            id: ciroMsgId, role: 'ciro', content: data.response,
            timestamp: new Date().toISOString(),
            actionExecuted: data.actionExecuted || undefined,
            workflowArtifact: data.workflowArtifact || undefined,
          }]);
          persistMessage('ciro', data.response, {
            ...(data.actionExecuted ? { actionExecuted: data.actionExecuted } : {}),
            ...(data.workflowArtifact ? { workflowArtifact: data.workflowArtifact } : {}),
          });
          if (data.actionExecuted?.success) onDataChange?.();
        } else {
          setMessages(prev => [...prev, {
            id: `err-${Date.now()}`, role: 'ciro',
            content: data.error || 'Error. Intenta de nuevo.', timestamp: new Date().toISOString(),
          }]);
        }
      }
    } catch {
      setMessages(prev => [...prev, {
        id: `err-${Date.now()}`, role: 'ciro',
        content: 'No pude conectar con el servidor.', timestamp: new Date().toISOString(),
      }]);
    } finally {
      setIsTyping(false);
    }
  }, [messages, isTyping, userId, canvasId, activeTypeName, onDataChange, activeSessionId, persistMessage, ciroApi, sessions]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(inputValue); }
  }, [inputValue, sendMessage]);

  // ── Derived ──
  const isLearning = ciroStatus === 'learning';
  const headerSubtitle = useMemo(() => {
    if (!activeTypeName) {
      return { learning: 'Learning…', assisting: 'Ready', driving: 'Active', autonomous: 'Auto' }[ciroStatus] || 'Online';
    }
    const p = [`Observando ${activeTypeName}`, `En el pulso de ${activeTypeName}`, `Analizando ${activeTypeName}`, `Conectado a ${activeTypeName}`];
    return p[Math.floor(Math.random() * p.length)];
  }, [activeTypeName, ciroStatus]);

  const welcomeGreeting = useMemo(() => {
    const g = ['¿Qué tienes en mente?', '¿En qué puedo ayudarte?', '¿Qué quieres descubrir?', 'Cuéntame, ¿qué necesitas?'];
    return g[Math.floor(Math.random() * g.length)];
  }, []);

  // ═══════════════════════════════════════════════════════════════
  // RENDER
  // ═══════════════════════════════════════════════════════════════

  return (
    <div className={styles.sidebar}>
      {/* Header */}
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <button className={styles.menuBtn} onClick={() => setShowSidebar(!showSidebar)} title="Chats">
            <IconMenu />
          </button>
          <div className={styles.headerInfo}>
            <span className={styles.headerName}>{activeTypeName ? `Ciro · ${activeTypeName}` : 'Ciro'}</span>
            <span className={styles.headerStatus}>
              <span className={`${styles.statusDot} ${isLearning ? styles.statusDotLearning : ''}`} />
              {headerSubtitle}
            </span>
          </div>
        </div>
        <div className={styles.headerRight}>
          <button className={styles.newChatBtn} onClick={createSession} title="New chat"><IconPlus /></button>
          <button className={styles.closeBtn} onClick={onClose} title="Close"><IconClose /></button>
        </div>
      </div>

      {/* Session Sidebar */}
      {showSidebar && (
        <>
          <div className={styles.sidebarOverlay} onClick={() => setShowSidebar(false)} />
          <div className={styles.sessionPanel}>
            <div className={styles.sessionHeader}>
              <span className={styles.sessionTitle}>Conversations</span>
              <button className={styles.sessionNewBtn} onClick={createSession}>
                <IconPlus /><span>New</span>
              </button>
            </div>
            <div className={styles.sessionList}>
              {sessions.length === 0 && (
                <div className={styles.sessionEmpty}>No conversations yet</div>
              )}
              {sessions.map(s => (
                <div
                  key={s.id}
                  className={`${styles.sessionItem} ${s.id === activeSessionId ? styles.sessionItemActive : ''}`}
                  onClick={() => renamingId !== s.id && switchSession(s.id)}
                >
                  {renamingId === s.id ? (
                    <div className={styles.sessionRenameWrap}>
                      <input
                        ref={renameInputRef}
                        className={styles.sessionRenameInput}
                        value={renameValue}
                        onChange={e => setRenameValue(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') confirmRename(); if (e.key === 'Escape') setRenamingId(null); }}
                        onBlur={confirmRename}
                        onClick={e => e.stopPropagation()}
                      />
                      <button className={styles.sessionActionBtn} onClick={e => { e.stopPropagation(); confirmRename(); }}>
                        <IconCheck />
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className={styles.sessionItemContent}>
                        <span className={styles.sessionItemTitle}>{s.title}</span>
                        <span className={styles.sessionItemMeta}>
                          {s.messageCount} msgs · {new Date(s.updatedAt).toLocaleDateString()}
                        </span>
                      </div>
                      <div className={styles.sessionActions}>
                        <button className={styles.sessionActionBtn} onClick={e => { e.stopPropagation(); startRename(s); }} title="Rename"><IconEdit /></button>
                        <button className={`${styles.sessionActionBtn} ${styles.sessionDeleteBtn}`} onClick={e => { e.stopPropagation(); deleteSession(s.id); }} title="Delete"><IconTrash /></button>
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {/* Messages or Welcome */}
      {messages.length === 0 ? (
        <div className={styles.welcome}>
          <div className={styles.welcomeAvatar}>C</div>
          <div className={styles.welcomeTitle}>
            {activeTypeName ? `Ciro en el universo de ${activeTypeName}` : canvasName ? `Ciro — ${canvasName}` : 'Ciro'}
          </div>
          <div className={styles.welcomeDesc}>{welcomeGreeting}</div>
          <div className={styles.welcomeActions}>
            <button className={styles.welcomeBtn} onClick={() => sendMessage('¿Cómo están mis datos?')}>
              <span className={styles.welcomeBtnIcon}><IconChart /></span>How is my data doing?
            </button>
            <button className={styles.welcomeBtn} onClick={() => sendMessage('¿Qué debería hacer ahora?')}>
              <span className={styles.welcomeBtnIcon}><IconSparkle /></span>What should I do next?
            </button>
            <button className={styles.welcomeBtn} onClick={() => sendMessage('¿Hay algún problema que deba atender?')}>
              <span className={styles.welcomeBtnIcon}><IconAlert /></span>Any issues I should address?
            </button>
            <button className={styles.welcomeBtn} onClick={() => sendMessage('Genera un informe de mis datos')}>
              <span className={styles.welcomeBtnIcon}><IconFile /></span>Generate a data report
            </button>
          </div>
        </div>
      ) : (
        <div className={styles.messages}>
          {messages.map(msg => (
            <div key={msg.id} className={`${styles.message} ${msg.role === 'user' ? styles.messageUser : ''}`}>
              <div className={`${styles.msgAvatar} ${msg.role === 'ciro' ? styles.msgAvatarCiro : styles.msgAvatarUser}`}>
                {msg.role === 'ciro' ? 'C' : 'U'}
              </div>
              <div className={styles.msgBody}>
                <div className={`${styles.msgBubble} ${msg.role === 'ciro' ? styles.msgBubbleCiro : styles.msgBubbleUser}`}>
                  {msg.content}
                </div>
                {msg.choices && msg.choices.length > 0 && (
                  <div className={styles.choices}>
                    {msg.choices.map(c => (
                      <button key={c.value} className={styles.choiceBtn} onClick={() => sendMessage(c.label)}>{c.label}</button>
                    ))}
                  </div>
                )}
                {msg.actionExecuted && (
                  <div className={styles.msgTime}>{msg.actionExecuted.success ? '✓ Action completed' : '✗ Action failed'}</div>
                )}
                {/* Workflow Artifact — draggable card */}
                {msg.workflowArtifact && (
                  <div
                    className={styles.artifactCard}
                    draggable
                    onDragStart={e => {
                      const dragData = JSON.stringify(msg.workflowArtifact);
                      e.dataTransfer.setData('application/n8n-node-data', dragData);
                      e.dataTransfer.setData('text/plain', dragData);
                      e.dataTransfer.effectAllowed = 'copy';
                      e.dataTransfer.dropEffect = 'copy';
                    }}
                  >
                    <div className={styles.artifactHeader}>
                      <div className={styles.artifactIcon}><IconWorkflow /></div>
                      <div className={styles.artifactInfo}>
                        <span className={styles.artifactName}>{msg.workflowArtifact.workflowName}</span>
                        <span className={styles.artifactMeta}>{msg.workflowArtifact.nodes.length} steps · Drag to canvas</span>
                      </div>
                      <div className={styles.artifactGrip}><IconGrip /></div>
                    </div>
                    <div className={styles.artifactSteps}>
                      {msg.workflowArtifact.nodes.map((node, i) => (
                        <div key={i} className={styles.artifactStep}>
                          <span className={styles.artifactStepDot} style={{
                            background: node.trigger ? '#22c55e' : '#3b82f6',
                          }} />
                          <span className={styles.artifactStepName}>{node.displayName}</span>
                          {i < msg.workflowArtifact!.nodes.length - 1 && (
                            <span className={styles.artifactStepArrow}><IconArrowRight /></span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}
          {isTyping && (
            <div className={styles.typing}>
              <div className={`${styles.msgAvatar} ${styles.msgAvatarCiro}`}>C</div>
              <div className={styles.typingDots}><span className={styles.typingDot}/><span className={styles.typingDot}/><span className={styles.typingDot}/></div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>
      )}

      {/* Input */}
      <div className={styles.inputArea}>
        <div className={styles.inputWrap}>
          <textarea
            ref={inputRef}
            className={styles.input}
            placeholder={activeTypeName ? `Ask about ${activeTypeName}…` : 'Ask Ciro about your data…'}
            value={inputValue}
            onChange={e => setInputValue(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={1}
            disabled={isTyping}
          />
          <button className={styles.sendBtn} onClick={() => sendMessage(inputValue)} disabled={!inputValue.trim() || isTyping}>
            <IconSend />
          </button>
        </div>
      </div>
    </div>
  );
}