// components/workspace/tabs/ciro/CiroPanel.tsx
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, MessageCircleQuestion, Sparkles, Square } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import styles from './CiroPanel.module.css';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

const SUGGESTIONS = [
  'How do I create my first object type?',
  'Explain action types and connectors',
  'What can I build with a Notepad?',
  'Help me write a Cypher query',
];

export default function CiroPanel({ darkMode: _darkMode }: { darkMode: boolean }) {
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
    ta.style.height = `${Math.min(ta.scrollHeight, 160)}px`;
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

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage(input);
    }
  }, [input, sendMessage]);

  const isEmpty = messages.length === 0;
  const lastMsg = messages[messages.length - 1];
  const showThinking = streaming && lastMsg?.role === 'assistant' && !lastMsg.content;

  return (
    <div className={styles.root}>
      {/* ── Conversation ── */}
      <div ref={scrollRef} className={styles.scroll}>
        {isEmpty ? (
          <EmptyState onPick={text => sendMessage(text)} />
        ) : (
          <div className={styles.messages}>
            {messages.map((m, i) => (
              <Message
                key={m.id}
                msg={m}
                isStreamingTail={streaming && i === messages.length - 1 && m.role === 'assistant'}
              />
            ))}
            {showThinking && (
              <div className={styles.thinking} aria-label="Ciro is thinking">
                <span /><span /><span />
              </div>
            )}
            {error && <div className={styles.error}>{error}</div>}
          </div>
        )}
      </div>

      {/* ── Composer ── */}
      <div className={styles.composer}>
        <div className={styles.composerInner}>
          <textarea
            ref={taRef}
            className={styles.textarea}
            placeholder="Ask Ciro anything…"
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={1}
            disabled={streaming && !input}
          />
          {streaming ? (
            <button className={styles.stop} onClick={handleStop} aria-label="Stop">
              <Square size={13} fill="currentColor" />
            </button>
          ) : (
            <button
              className={styles.send}
              onClick={() => sendMessage(input)}
              disabled={!input.trim()}
              aria-label="Send"
            >
              <ArrowUp size={16} strokeWidth={2.4} />
            </button>
          )}
        </div>
        <div className={styles.hint}>
          {streaming ? 'Streaming response…' : 'Enter to send · Shift+Enter for new line'}
        </div>
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════
// Sub-components
// ════════════════════════════════════════════════════════════

function EmptyState({ onPick }: { onPick: (text: string) => void }) {
  return (
    <div className={styles.empty}>
      <div className={styles.emptyMark}>
        <MessageCircleQuestion size={22} />
      </div>
      <div className={styles.emptyTitle}>Ask Ciro</div>
      <div className={styles.emptySubtitle}>
        Your AI guide for Node — explore objects, build queries, and learn the platform.
      </div>
      <div className={styles.suggestions}>
        {SUGGESTIONS.map(s => (
          <button key={s} className={styles.suggestion} onClick={() => onPick(s)}>
            <Sparkles size={11} style={{ marginRight: 7, verticalAlign: -1, color: '#10B981' }} />
            {s}
          </button>
        ))}
      </div>
    </div>
  );
}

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
        <span className={styles.assistantAvatar}>
          <MessageCircleQuestion size={11} strokeWidth={2.2} />
        </span>
        Ciro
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
