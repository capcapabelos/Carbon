// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/canvas/ciro/CiroPanel.tsx
//
// CIRO PANEL — Canvas-scoped AI assistant sidebar
//
// This is THE interface where users talk to Ciro about their data.
// One per canvas. Aware of the full organism, intent, and state.
//
// Features:
//   - Chat conversation with Ciro (canvas-level context)
//   - Proactive messages from consciousness worker
//   - Quick-reply choices for structured responses
//   - Welcome/onboarding state for new canvases
//   - Typing indicator during AI processing
//   - Focus awareness (knows which type user is viewing)
//
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import styles from './CiroPanel.module.css';

// ─────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────

interface Message {
  id: string;
  role: 'user' | 'ciro';
  content: string;
  timestamp: string;
  choices?: Array<{ label: string; value: string; description?: string }>;
  actionExecuted?: { actionId: string; success: boolean; data?: any };
}

interface ProactiveMessage {
  id: string;
  trigger: string;
  priority: string;
  content: string;
  choices?: Array<{ label: string; value: string; description?: string }>;
}

interface CiroPanelProps {
  userId: string;
  canvasId: string;
  /** Currently focused type name (from the active instance) */
  activeTypeName?: string | null;
  /** Canvas name for display */
  canvasName?: string;
  /** Callback when Ciro executes an action that changes data */
  onDataChange?: () => void;
  /** Close the panel */
  onClose: () => void;
}

// ─────────────────────────────────────────────────────────────────
// ICONS
// ─────────────────────────────────────────────────────────────────

const IconClose = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>
);

const IconSend = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M14 2L7 9" /><path d="M14 2l-5 12-2-5-5-2z" />
  </svg>
);

const IconSparkle = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
    <path d="M8 1v3M8 12v3M1 8h3M12 8h3M3.5 3.5l2 2M10.5 10.5l2 2M12.5 3.5l-2 2M5.5 10.5l-2 2" strokeLinecap="round" />
  </svg>
);

const IconChart = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
    <path d="M2 14V8M6 14V4M10 14V6M14 14V2" />
  </svg>
);

const IconAlert = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
    <path d="M8 5v3M8 10.5v.5" /><path d="M3 14h10L8 3z" />
  </svg>
);

const IconFile = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
    <rect x="3" y="2" width="10" height="12" rx="1.5" /><path d="M6 6h4M6 9h3" />
  </svg>
);

// ─────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────

export default function CiroPanel({
  userId,
  canvasId,
  activeTypeName,
  canvasName,
  onDataChange,
  onClose,
}: CiroPanelProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [proactiveMessages, setProactiveMessages] = useState<ProactiveMessage[]>([]);
  const [ciroStatus, setCiroStatus] = useState<string>('learning');

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const hasLoadedRef = useRef(false);

  // ── Scroll to bottom on new messages ──
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isTyping]);

  // ── Initial load: fetch awareness + proactive messages ──
  useEffect(() => {
    if (hasLoadedRef.current || !userId || !canvasId) return;
    hasLoadedRef.current = true;

    // Fetch awareness state
    fetch('/api/canvas-workflows/ciro', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'awareness', userId, canvasId }),
    })
      .then(r => r.json())
      .then(d => {
        if (d.success && d.awareness) {
          setCiroStatus(d.awareness.status || 'learning');
        }
      })
      .catch(() => {});

    // Fetch proactive messages
    fetch('/api/canvas-workflows/ciro', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'proactive', userId, canvasId }),
    })
      .then(r => r.json())
      .then(d => {
        if (d.success && d.messages?.length > 0) {
          setProactiveMessages(d.messages);
          // Auto-inject first proactive as a ciro message
          const first = d.messages[0];
          if (first.content) {
            setMessages([{
              id: first.id || `pro-${Date.now()}`,
              role: 'ciro',
              content: first.content,
              timestamp: new Date().toISOString(),
              choices: first.choices || undefined,
            }]);
          }
        }
      })
      .catch(() => {});
  }, [userId, canvasId]);

  // ── Periodic proactive message poll (every 60s) ──
  useEffect(() => {
    if (!userId || !canvasId) return;
    const interval = setInterval(() => {
      fetch('/api/canvas-workflows/ciro', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'proactive', userId, canvasId }),
      })
        .then(r => r.json())
        .then(d => {
          if (d.success && d.messages?.length > 0) {
            // Add new proactive messages as ciro messages
            for (const msg of d.messages) {
              if (msg.content) {
                setMessages(prev => [...prev, {
                  id: msg.id || `pro-${Date.now()}`,
                  role: 'ciro',
                  content: msg.content,
                  timestamp: new Date().toISOString(),
                  choices: msg.choices || undefined,
                }]);
              }
            }
          }
        })
        .catch(() => {});
    }, 60_000);
    return () => clearInterval(interval);
  }, [userId, canvasId]);

  // ── Send message ──
  const sendMessage = useCallback(async (text: string) => {
    if (!text.trim() || isTyping) return;

    const userMsg: Message = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: text.trim(),
      timestamp: new Date().toISOString(),
    };

    setMessages(prev => [...prev, userMsg]);
    setInputValue('');
    setIsTyping(true);

    try {
      // Build conversation history for context
      const history = messages.slice(-20).map(m => ({
        role: m.role === 'ciro' ? 'assistant' : 'user',
        content: m.content,
      }));

      const res = await fetch('/api/canvas-workflows/ciro', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'chat',
          userId,
          canvasId,
          message: text.trim(),
          conversationHistory: history,
          activeTypeName: activeTypeName || undefined,
        }),
      });

      const data = await res.json();

      if (data.success && data.response) {
        const ciroMsg: Message = {
          id: `ciro-${Date.now()}`,
          role: 'ciro',
          content: data.response,
          timestamp: new Date().toISOString(),
          actionExecuted: data.actionExecuted || undefined,
        };
        setMessages(prev => [...prev, ciroMsg]);

        // If an action was executed that changes data, notify parent
        if (data.actionExecuted?.success) {
          onDataChange?.();
        }
      } else {
        setMessages(prev => [...prev, {
          id: `err-${Date.now()}`,
          role: 'ciro',
          content: data.error || 'Lo siento, hubo un error procesando tu mensaje. Intenta de nuevo.',
          timestamp: new Date().toISOString(),
        }]);
      }
    } catch (err) {
      setMessages(prev => [...prev, {
        id: `err-${Date.now()}`,
        role: 'ciro',
        content: 'No pude conectar con el servidor. Verifica tu conexión.',
        timestamp: new Date().toISOString(),
      }]);
    } finally {
      setIsTyping(false);
      inputRef.current?.focus();
    }
  }, [messages, isTyping, userId, canvasId, activeTypeName, onDataChange]);

  // ── Handle choice selection ──
  const handleChoice = useCallback((value: string, label: string) => {
    sendMessage(label);
  }, [sendMessage]);

  // ── Handle key press ──
  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage(inputValue);
    }
  }, [inputValue, sendMessage]);

  // ── Handle quick action buttons ──
  const handleQuickAction = useCallback((text: string) => {
    sendMessage(text);
  }, [sendMessage]);

  // ── Handle proactive banner click ──
  const handleProactiveDismiss = useCallback(() => {
    setProactiveMessages([]);
  }, []);

  // ── Status text ──
  const statusText = {
    learning: 'Learning your data…',
    assisting: 'Ready to help',
    driving: 'Actively managing',
    autonomous: 'Running autonomously',
  }[ciroStatus] || 'Online';

  const isLearning = ciroStatus === 'learning';

  // ═══════════════════════════════════════════════════════════════
  // RENDER
  // ═══════════════════════════════════════════════════════════════

  return (
    <div className={styles.sidebar}>
      {/* ── Header ── */}
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <div className={styles.avatar}>
            <span className={styles.avatarIcon}>C</span>
          </div>
          <div className={styles.headerInfo}>
            <span className={styles.headerName}>Ciro</span>
            <span className={styles.headerStatus}>
              <span className={`${styles.statusDot} ${isLearning ? styles.statusDotLearning : ''}`} />
              {statusText}
            </span>
          </div>
        </div>
        <button className={styles.closeBtn} onClick={onClose} title="Close Ciro">
          <IconClose />
        </button>
      </div>

      {/* ── Proactive banner ── */}
      {proactiveMessages.length > 0 && messages.length === 0 && (
        <div className={styles.proactiveBanner} onClick={handleProactiveDismiss}>
          <div className={styles.proactiveLabel}>Ciro has something to say</div>
          <div className={styles.proactiveText}>{proactiveMessages[0]?.content}</div>
        </div>
      )}

      {/* ── Messages or Welcome ── */}
      {messages.length === 0 ? (
        <div className={styles.welcome}>
          <div className={styles.welcomeAvatar}>C</div>
          <div className={styles.welcomeTitle}>
            {canvasName ? `Ciro — ${canvasName}` : 'Ciro'}
          </div>
          <div className={styles.welcomeDesc}>
            Your data assistant for this canvas. Ask me anything about your data,
            or let me help you build something.
          </div>
          <div className={styles.welcomeActions}>
            <button
              className={styles.welcomeBtn}
              onClick={() => handleQuickAction('¿Cómo están mis datos?')}
            >
              <span className={styles.welcomeBtnIcon}><IconChart /></span>
              How is my data doing?
            </button>
            <button
              className={styles.welcomeBtn}
              onClick={() => handleQuickAction('¿Qué debería hacer ahora?')}
            >
              <span className={styles.welcomeBtnIcon}><IconSparkle /></span>
              What should I do next?
            </button>
            <button
              className={styles.welcomeBtn}
              onClick={() => handleQuickAction('¿Hay algún problema que deba atender?')}
            >
              <span className={styles.welcomeBtnIcon}><IconAlert /></span>
              Any issues I should address?
            </button>
            <button
              className={styles.welcomeBtn}
              onClick={() => handleQuickAction('Genera un informe de mis datos')}
            >
              <span className={styles.welcomeBtnIcon}><IconFile /></span>
              Generate a data report
            </button>
          </div>
        </div>
      ) : (
        <div className={styles.messages}>
          {messages.map(msg => (
            <div
              key={msg.id}
              className={`${styles.message} ${msg.role === 'user' ? styles.messageUser : ''}`}
            >
              <div className={`${styles.msgAvatar} ${
                msg.role === 'ciro' ? styles.msgAvatarCiro : styles.msgAvatarUser
              }`}>
                {msg.role === 'ciro' ? 'C' : 'U'}
              </div>
              <div className={styles.msgBody}>
                <div className={`${styles.msgBubble} ${
                  msg.role === 'ciro' ? styles.msgBubbleCiro : styles.msgBubbleUser
                }`}>
                  {msg.content}
                </div>
                {/* Choices */}
                {msg.choices && msg.choices.length > 0 && (
                  <div className={styles.choices}>
                    {msg.choices.map(c => (
                      <button
                        key={c.value}
                        className={styles.choiceBtn}
                        onClick={() => handleChoice(c.value, c.label)}
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                )}
                {/* Action result indicator */}
                {msg.actionExecuted && (
                  <div className={styles.msgTime}>
                    {msg.actionExecuted.success ? '✓ Action completed' : '✗ Action failed'}
                  </div>
                )}
              </div>
            </div>
          ))}

          {/* Typing indicator */}
          {isTyping && (
            <div className={styles.typing}>
              <div className={`${styles.msgAvatar} ${styles.msgAvatarCiro}`}>C</div>
              <div className={styles.typingDots}>
                <span className={styles.typingDot} />
                <span className={styles.typingDot} />
                <span className={styles.typingDot} />
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>
      )}

      {/* ── Input ── */}
      <div className={styles.inputArea}>
        <div className={styles.inputWrap}>
          <textarea
            ref={inputRef}
            className={styles.input}
            placeholder={activeTypeName
              ? `Ask about ${activeTypeName}…`
              : 'Ask Ciro about your data…'
            }
            value={inputValue}
            onChange={e => setInputValue(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={1}
            disabled={isTyping}
          />
          <button
            className={styles.sendBtn}
            onClick={() => sendMessage(inputValue)}
            disabled={!inputValue.trim() || isTyping}
          >
            <IconSend />
          </button>
        </div>
      </div>
    </div>
  );
}