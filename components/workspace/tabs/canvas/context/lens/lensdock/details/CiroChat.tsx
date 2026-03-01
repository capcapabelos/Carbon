// ═══════════════════════════════════════════════════════════════════
// lensdock/details/CiroChat.tsx — Chat with Ciro
//
// The right panel of the detail view. A conversational interface
// where the user can:
//   - Ask questions about the evaluation
//   - Modify the workflow ("change step 2 to Google Sheets")
//   - Tell Ciro about their stack ("I use Supabase")
//   - Iterate until the workflow is right
//
// Ciro's responses come from /api/canvas-workflows/ciro/details
// Each response may include workflow updates and learned context.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import type { CiroMessage, WorkflowDraft } from './types';
import styles from './EvalDetailView.module.css';

interface CiroChatProps {
  evalId: string;
  userId: string;
  canvasId: string;
  /** Initial greeting from Ciro — based on the evaluation */
  initialMessage: CiroMessage;
  /** Current messages */
  messages: CiroMessage[];
  /** Whether Ciro is thinking */
  isTyping: boolean;
  /** Send a message to Ciro */
  onSendMessage: (text: string) => void;
}

export default function CiroChat({
  evalId,
  userId,
  canvasId,
  initialMessage,
  messages,
  isTyping,
  onSendMessage,
}: CiroChatProps) {
  const [input, setInput] = useState('');
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Auto-scroll to bottom
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isTyping]);

  // Auto-focus input
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const handleSend = useCallback(() => {
    const text = input.trim();
    if (!text || isTyping) return;
    onSendMessage(text);
    setInput('');
  }, [input, isTyping, onSendMessage]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }, [handleSend]);

  return (
    <div className={styles.chatContainer}>
      {/* ── Chat header ── */}
      <div className={styles.chatHeader}>
        <div className={styles.chatAvatar}>C</div>
        <div className={styles.chatHeaderInfo}>
          <span className={styles.chatName}>Ciro</span>
          <span className={styles.chatStatus}>
            {isTyping ? 'thinking...' : 'ready'}
          </span>
        </div>
      </div>

      {/* ── Messages ── */}
      <div className={styles.chatMessages}>
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`${styles.chatBubble} ${
              msg.role === 'ciro' ? styles.chatBubbleCiro : styles.chatBubbleUser
            }`}
          >
            {msg.role === 'ciro' && (
              <div className={styles.chatBubbleAvatar}>C</div>
            )}
            <div className={styles.chatBubbleContent}>
              <div className={styles.chatBubbleText}>{msg.content}</div>
              {/* Show workflow update indicator */}
              {msg.workflowUpdate && (
                <div className={styles.chatWfUpdate}>
                  <span className={styles.chatWfUpdateIcon}>⚡</span>
                  <span>{msg.workflowUpdate.detail}</span>
                </div>
              )}
              {/* Show learning indicator */}
              {msg.learned && (
                <div className={styles.chatLearned}>
                  <span className={styles.chatLearnedIcon}>◉</span>
                  <span>Noted: {msg.learned.key} → {msg.learned.value}</span>
                </div>
              )}
            </div>
          </div>
        ))}

        {/* Typing indicator */}
        {isTyping && (
          <div className={`${styles.chatBubble} ${styles.chatBubbleCiro}`}>
            <div className={styles.chatBubbleAvatar}>C</div>
            <div className={styles.chatTyping}>
              <span className={styles.chatTypingDot} />
              <span className={styles.chatTypingDot} />
              <span className={styles.chatTypingDot} />
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* ── Input ── */}
      <div className={styles.chatInputArea}>
        <textarea
          ref={inputRef}
          className={styles.chatInput}
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Ask Ciro about this workflow..."
          rows={1}
          disabled={isTyping}
        />
        <button
          className={styles.chatSendBtn}
          onClick={handleSend}
          disabled={!input.trim() || isTyping}
        >
          ↑
        </button>
      </div>
    </div>
  );
}