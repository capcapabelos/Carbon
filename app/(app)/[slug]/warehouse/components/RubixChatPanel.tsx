// app/(app)/[slug]/warehouse/components/RubixChatPanel.tsx
//
// Rubix AI — right-side chat sidebar for the Catalog (Warehouse) shell.
// Visual-only for this pass: replies are canned/local, nothing here calls
// a real model. Same scope discipline as the rest of the Catalog build —
// see CatalogClient.tsx's header comment.
'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { IconButton } from '@carbon/react';
import { Close, Send } from '@carbon/icons-react';
import styles from '../warehouse.module.css';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

const CANNED_REPLIES = [
  "I can help you explore databases, schemas, and tables in this catalog — try asking about a specific one.",
  "That's not wired up to a real model yet, but once it is I'll be able to answer from your actual catalog metadata.",
  'Good question — I can point you to the right schema or table once I have live access to the catalog.',
];

const EXIT_MS = 260;

export default function RubixChatPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [rendered, setRendered] = useState(open);
  const [visible, setVisible] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [thinking, setThinking] = useState(false);

  const replyIndex = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Mount before animating open, keep mounted through the close animation —
  // same two-phase approach as the pipelines rightRail host.
  useEffect(() => {
    if (open) {
      setRendered(true);
      const raf1 = requestAnimationFrame(() => {
        const raf2 = requestAnimationFrame(() => setVisible(true));
        return () => cancelAnimationFrame(raf2);
      });
      return () => cancelAnimationFrame(raf1);
    }
    setVisible(false);
    const timeout = setTimeout(() => setRendered(false), EXIT_MS);
    return () => clearTimeout(timeout);
  }, [open]);

  useEffect(() => {
    if (!scrollRef.current) return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, thinking]);

  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 140)}px`;
  }, [draft]);

  if (!rendered) return null;

  const handleSend = () => {
    const text = draft.trim();
    if (!text || thinking) return;

    setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: 'user', content: text }]);
    setDraft('');
    setThinking(true);

    const reply = CANNED_REPLIES[replyIndex.current % CANNED_REPLIES.length];
    replyIndex.current += 1;

    setTimeout(() => {
      setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: 'assistant', content: reply }]);
      setThinking(false);
    }, 700);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <div className={`${styles.rubixPanelHost} ${visible ? styles.rubixPanelHostOpen : ''}`}>
      <div className={styles.rubixPanelInner}>
        <div className={styles.rubixHeader}>
          <div className={styles.rubixHeaderTitle}>
            <img src="/logos/rubix.svg" alt="" width={20} height={20} />
            <span>Rubix AI</span>
          </div>
          <IconButton kind="ghost" size="sm" label="Close" align="bottom-right" onClick={onClose}>
            <Close size={16} />
          </IconButton>
        </div>

        <div className={styles.rubixMessages} ref={scrollRef}>
          {messages.length === 0 && !thinking ? (
            <div className={styles.rubixEmptyState}>
              <img src="/logos/rubix.svg" alt="" width={32} height={32} />
              <p className={styles.rubixEmptyTitle}>Ask Rubix AI</p>
              <p className={styles.rubixEmptyDesc}>
                Explore databases, schemas, and tables, or ask questions about this catalog.
              </p>
            </div>
          ) : (
            <>
              {messages.map((m) => (
                <div key={m.id} className={m.role === 'user' ? styles.rubixRowUser : styles.rubixRowAssistant}>
                  {m.role === 'assistant' && (
                    <img src="/logos/rubix.svg" alt="" width={16} height={16} className={styles.rubixAvatar} />
                  )}
                  <div className={m.role === 'user' ? styles.rubixBubbleUser : styles.rubixBubbleAssistant}>
                    {m.content}
                  </div>
                </div>
              ))}
              {thinking && (
                <div className={styles.rubixRowAssistant}>
                  <img src="/logos/rubix.svg" alt="" width={16} height={16} className={styles.rubixAvatar} />
                  <div className={styles.rubixBubbleAssistant}>
                    <span className={styles.rubixTypingDot} />
                    <span className={styles.rubixTypingDot} />
                    <span className={styles.rubixTypingDot} />
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className={styles.rubixComposer}>
          <textarea
            ref={textareaRef}
            className={styles.rubixTextarea}
            rows={1}
            placeholder="Ask about your catalog…"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
          />
          <IconButton
            kind="primary"
            size="sm"
            label="Send"
            align="top-right"
            disabled={!draft.trim() || thinking}
            onClick={handleSend}
          >
            <Send size={16} />
          </IconButton>
        </div>
      </div>
    </div>
  );
}
