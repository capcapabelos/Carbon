// components/workspace/tabs/ciro/CiroPanel.tsx
'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useUser } from '@clerk/nextjs';
import { ArrowUp, Square, Plus, ChevronDown, Mic, AudioLines, X, SquarePen } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import styles from './CiroPanel.module.css';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

function timeGreeting(): string {
  const h = new Date().getHours();
  if (h < 6) return 'Buenas noches';
  if (h < 12) return 'Buenos días';
  if (h < 20) return 'Buenas tardes';
  return 'Buenas noches';
}

export default function CiroPanel({ darkMode = true, onClose }: { darkMode?: boolean; onClose?: () => void }) {
  // Resolve the display name exactly like the workspace home (dashboard/page.tsx).
  const { user, isLoaded } = useUser();
  const displayName = isLoaded
    ? (user?.firstName || user?.username || user?.primaryEmailAddress?.emailAddress.split('@')[0] || null)
    : null;
  // Panel is client-only (dynamic import, ssr:false) so a clock-based initial
  // value can't cause a hydration mismatch.
  const [greeting, setGreeting] = useState(() => timeGreeting());

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Auto-grow textarea
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
  }, [input]);

  // Auto-scroll on new content
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, streaming]);

  const sendMessage = useCallback(async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || streaming) return;

    setError(null);
    const userMsg: ChatMessage = { id: crypto.randomUUID(), role: 'user', content: trimmed };
    const assistantMsg: ChatMessage = { id: crypto.randomUUID(), role: 'assistant', content: '' };

    const nextHistory = [...messages, userMsg];
    setMessages([...nextHistory, assistantMsg]);
    setInput('');
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch('/api/ciro', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: nextHistory.map(m => ({ role: m.role, content: m.content })),
        }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const errBody = await res.json().catch(() => ({ message: 'Request failed' }));
        throw new Error(errBody.message || `HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      // SSE parsing — accumulate by `\n\n` boundaries
      // Each event is a `data: <json>\n\n` block
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let boundary = buffer.indexOf('\n\n');
        while (boundary !== -1) {
          const raw = buffer.slice(0, boundary).trim();
          buffer = buffer.slice(boundary + 2);
          boundary = buffer.indexOf('\n\n');

          if (!raw.startsWith('data:')) continue;
          const payload = raw.slice(5).trim();
          if (!payload) continue;

          let evt: any;
          try { evt = JSON.parse(payload); } catch { continue; }

          if (evt.type === 'text' && typeof evt.delta === 'string') {
            setMessages(prev => prev.map(m =>
              m.id === assistantMsg.id ? { ...m, content: m.content + evt.delta } : m
            ));
          } else if (evt.type === 'error') {
            throw new Error(evt.message || 'Stream error');
          }
        }
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        // user-initiated; keep partial assistant content
      } else {
        setError(err?.message || 'Something went wrong');
        // Remove the empty assistant placeholder if nothing was streamed
        setMessages(prev => {
          const last = prev[prev.length - 1];
          if (last?.id === assistantMsg.id && !last.content) return prev.slice(0, -1);
          return prev;
        });
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  }, [messages, streaming]);

  const handleStop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const handleNewChat = useCallback(() => {
    abortRef.current?.abort();
    setMessages([]);
    setInput('');
    setError(null);
    setGreeting(timeGreeting());
    requestAnimationFrame(() => taRef.current?.focus());
  }, []);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage(input);
    }
  }, [input, sendMessage]);

  const isEmpty = messages.length === 0;
  const lastMsg = messages[messages.length - 1];
  const showThinking = streaming && lastMsg?.role === 'assistant' && !lastMsg.content;

  const composer = (
    <Composer
      taRef={taRef}
      input={input}
      streaming={streaming}
      onChange={setInput}
      onKeyDown={handleKeyDown}
      onSend={() => sendMessage(input)}
      onStop={handleStop}
    />
  );

  return (
    <div className={`${styles.root} ${darkMode ? styles.dark : styles.light}`}>
      {/* ── Slim top bar: brand + new chat + close ── */}
      <div className={styles.topbar}>
        <div className={styles.brand}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logos/claude.svg" alt="" width={18} height={18} className={styles.brandLogo} />
          <span className={styles.brandName}>Claude</span>
        </div>
        <div className={styles.topActions}>
          <button className={styles.topBtn} onClick={handleNewChat} aria-label="Nuevo chat" title="Nuevo chat">
            <SquarePen size={16} />
          </button>
          {onClose && (
            <button className={styles.topBtn} onClick={onClose} aria-label="Cerrar" title="Cerrar">
              <X size={17} />
            </button>
          )}
        </div>
      </div>

      {isEmpty ? (
        /* ── Home screen — claude.ai greeting + centered composer ── */
        <div className={styles.home}>
          <div className={styles.greeting}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logos/claude.svg" alt="" width={26} height={26} className={styles.greetLogo} />
            <h1 className={styles.greetText}>
              {greeting}{displayName ? `, ${displayName}` : ''}
            </h1>
          </div>
          {composer}
        </div>
      ) : (
        /* ── Conversation ── */
        <>
          <div ref={scrollRef} className={styles.scroll}>
            <div className={styles.messages}>
              {messages.map((m, i) => (
                <Message
                  key={m.id}
                  msg={m}
                  isStreamingTail={streaming && i === messages.length - 1 && m.role === 'assistant'}
                />
              ))}
              {showThinking && (
                <div className={styles.thinking} aria-label="Claude está escribiendo">
                  <span /><span /><span />
                </div>
              )}
              {error && <div className={styles.error}>{error}</div>}
            </div>
          </div>
          {composer}
        </>
      )}
    </div>
  );
}

// ════════════════════════════════════════════════════════════
// Composer — claude.ai input box: textarea + bottom toolbar
// ════════════════════════════════════════════════════════════

function Composer({ taRef, input, streaming, onChange, onKeyDown, onSend, onStop }: {
  taRef: React.RefObject<HTMLTextAreaElement | null>;
  input: string;
  streaming: boolean;
  onChange: (v: string) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  onSend: () => void;
  onStop: () => void;
}) {
  const hasText = input.trim().length > 0;
  return (
    <div className={styles.composer}>
      <div className={styles.inputBox}>
        <textarea
          ref={taRef}
          className={styles.textarea}
          placeholder="Escribe / para habilidades"
          value={input}
          onChange={e => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          rows={1}
          autoFocus
        />
        <div className={styles.toolbar}>
          <button className={styles.plusBtn} aria-label="Adjuntar" type="button">
            <Plus size={18} strokeWidth={2} />
          </button>
          <div className={styles.toolbarRight}>
            <button className={styles.modelBtn} type="button">
              <span className={styles.modelName}>Opus 4.8</span>
              <span className={styles.modelEffort}>Medio</span>
              <ChevronDown size={13} strokeWidth={2.2} className={styles.modelChevron} />
            </button>
            <button className={styles.iconBtn} aria-label="Dictar" type="button">
              <Mic size={17} strokeWidth={1.9} />
            </button>
            {streaming ? (
              <button className={styles.sendBtn} data-variant="stop" onClick={onStop} aria-label="Detener" type="button">
                <Square size={11} fill="currentColor" />
              </button>
            ) : hasText ? (
              <button className={styles.sendBtn} onClick={onSend} aria-label="Enviar" type="button">
                <ArrowUp size={17} strokeWidth={2.4} />
              </button>
            ) : (
              <button className={styles.voiceBtn} aria-label="Modo voz" type="button">
                <AudioLines size={17} strokeWidth={1.9} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════
// Message
// ════════════════════════════════════════════════════════════

const MEMO_MARKDOWN_COMPONENTS = {
  // Open external links in a new tab
  a: (props: any) => <a {...props} target="_blank" rel="noopener noreferrer" />,
};

function Message({ msg, isStreamingTail }: { msg: ChatMessage; isStreamingTail: boolean }) {
  if (msg.role === 'user') {
    return (
      <div className={`${styles.msg} ${styles.userMsg}`}>
        <div className={styles.userBubble}>{msg.content}</div>
      </div>
    );
  }

  return (
    <div className={`${styles.msg} ${styles.assistantMsg}`}>
      <div className={styles.assistantHeader}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logos/claude.svg" alt="" width={15} height={15} className={styles.assistantAvatar} />
        Claude
      </div>
      <div className={styles.assistantBody}>
        {msg.content ? (
          <ReactMarkdown components={MEMO_MARKDOWN_COMPONENTS}>{msg.content}</ReactMarkdown>
        ) : null}
        {isStreamingTail && msg.content && <span className={styles.cursor} />}
      </div>
    </div>
  );
}
