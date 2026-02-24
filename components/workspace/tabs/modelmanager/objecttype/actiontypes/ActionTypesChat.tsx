// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/objecttype/actiontypes/ActionTypesChat.tsx
// ═══════════════════════════════════════════════════════════════════
// Conversational interface for defining Action Type directives.
//
// This replaces the old static CRUD actions panel. Instead of
// pre-generated create/modify/delete toggles, the user has a
// conversation with AI to define what the system should DO with
// their data — triggers, automations, alerts, workflows.
//
// The AI understands the object type schema, existing objects,
// link types, and available capabilities (250+ APIs + in-suite
// actions) to help the user articulate operational directives.
//
// ARCHITECTURE:
// ┌─────────────────────────────────────────────────────────────┐
// │ ActionTypesChat (this component)                            │
// │   ↕ POST /api/model/actions                                │
// │   ↕ AI understands: object type schema, objects, links     │
// │   ↕ AI proposes: action type directives (triggers, caps)   │
// │   ↕ User approves → saved to action_type_directives table  │
// └─────────────────────────────────────────────────────────────┘
//
// Each directive the AI helps create includes:
// - Intent (what the user wants to accomplish)
// - Trigger conditions (when it should fire)
// - Capabilities (which APIs / in-suite actions it can use)
// - Data scope (what objects/properties it reads)
// - Constraints (limits, approval requirements)
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import styles from './actiontypes.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface Message {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: Date;
  /** If the assistant proposed a directive, it's attached here */
  directive?: ProposedDirective | null;
}

export interface ProposedDirective {
  name: string;
  intent: string;
  triggerConditions: string;
  capabilities: string[];
  dataScope: string;
  constraints: string;
  status: 'proposed' | 'accepted' | 'rejected';
}

export interface SavedDirective {
  id: string;
  name: string;
  intent: string;
  status: 'draft' | 'active' | 'paused';
  createdAt: string;
}

interface ActionTypesChatProps {
  objectTypeId: string;
  objectTypeName: string;
  objectTypeDescription: string;
  objectCount: number;
  propertyCount: number;
  linkTypeCount: number;
  userId: string;
  color?: string;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ActionTypesChat({
  objectTypeId,
  objectTypeName,
  objectTypeDescription,
  objectCount,
  propertyCount,
  linkTypeCount,
  userId,
  color = '#2d72d2',
}: ActionTypesChatProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [directives, setDirectives] = useState<SavedDirective[]>([]);
  const [isLoadingDirectives, setIsLoadingDirectives] = useState(true);
  const [isExpanded, setIsExpanded] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const chatContainerRef = useRef<HTMLDivElement>(null);

  // ── Load existing directives on mount ──
  useEffect(() => {
    loadDirectives();
  }, [objectTypeId]);

  const loadDirectives = async () => {
    setIsLoadingDirectives(true);
    try {
      const res = await fetch(
        `/api/model/actions?userId=${userId}&objectTypeId=${objectTypeId}&action=list`
      );
      if (res.ok) {
        const data = await res.json();
        setDirectives(data.directives || []);
      }
    } catch {
      // Silently fail — directives may not exist yet
    } finally {
      setIsLoadingDirectives(false);
    }
  };

  // ── Auto-scroll to bottom ──
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // ── Auto-resize textarea ──
  const handleInputChange = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInput(e.target.value);
    const ta = e.target;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 160)}px`;
  }, []);

  // ── Send message ──
  const sendMessage = useCallback(async () => {
    const text = input.trim();
    if (!text || isStreaming) return;

    const userMsg: Message = {
      id: `msg-${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: new Date(),
    };

    setMessages(prev => [...prev, userMsg]);
    setInput('');
    setIsStreaming(true);

    // Reset textarea height
    if (inputRef.current) {
      inputRef.current.style.height = 'auto';
    }

    // Build conversation history for context
    const history = [...messages, userMsg].map(m => ({
      role: m.role,
      content: m.content,
    }));

    try {
      const res = await fetch('/api/model/actions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'chat',
          userId,
          objectTypeId,
          messages: history,
        }),
      });

      if (!res.ok) {
        throw new Error(`API error: ${res.status}`);
      }

      const data = await res.json();

      const assistantMsg: Message = {
        id: `msg-${Date.now()}-ai`,
        role: 'assistant',
        content: data.message || 'I couldn\'t generate a response. Please try again.',
        timestamp: new Date(),
        directive: data.directive || null,
      };

      setMessages(prev => [...prev, assistantMsg]);

      // If a directive was accepted, refresh the list
      if (data.directive?.status === 'accepted' || data.saved) {
        loadDirectives();
      }
    } catch (err: any) {
      const errorMsg: Message = {
        id: `msg-${Date.now()}-err`,
        role: 'assistant',
        content: 'Something went wrong connecting to the AI. Please try again.',
        timestamp: new Date(),
      };
      setMessages(prev => [...prev, errorMsg]);
    } finally {
      setIsStreaming(false);
    }
  }, [input, isStreaming, messages, userId, objectTypeId]);

  // ── Handle Enter key ──
  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  }, [sendMessage]);

  // ── Accept / reject a proposed directive ──
  const handleDirectiveAction = useCallback(async (
    messageId: string,
    directive: ProposedDirective,
    action: 'accept' | 'reject'
  ) => {
    try {
      if (action === 'accept') {
        const res = await fetch('/api/model/actions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'save-directive',
            userId,
            objectTypeId,
            directive,
          }),
        });

        if (res.ok) {
          setMessages(prev => prev.map(m =>
            m.id === messageId && m.directive
              ? { ...m, directive: { ...m.directive, status: 'accepted' as const } }
              : m
          ));
          loadDirectives();
        }
      } else {
        setMessages(prev => prev.map(m =>
          m.id === messageId && m.directive
            ? { ...m, directive: { ...m.directive, status: 'rejected' as const } }
            : m
        ));
      }
    } catch {
      // Silently handle
    }
  }, [userId, objectTypeId]);

  // ── Render ──
  const hasDirectives = directives.length > 0;
  const hasMessages = messages.length > 0;

  return (
    <div className={styles.actionTypesSection}>
      {/* ── Section header ── */}
      <div className={styles.sectionHeader}>
        <div className={styles.sectionTitleRow}>
          <div className={styles.sectionIcon} style={{ color }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
            </svg>
          </div>
          <h3 className={styles.sectionTitle}>Action types</h3>
          <span className={styles.sectionCount}>{directives.length}</span>
          <button
            className={styles.expandToggle}
            onClick={() => setIsExpanded(!isExpanded)}
            title={isExpanded ? 'Collapse' : 'Expand'}
          >
            <svg
              width="14" height="14" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="2" strokeLinecap="round"
              style={{ transform: isExpanded ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }}
            >
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
        </div>
        <p className={styles.sectionDescription}>
          Define what the system should do with your {objectTypeName} data.
          Describe triggers, automations, and workflows in natural language.
        </p>
      </div>

      {/* ── Existing directives (collapsed view) ── */}
      {hasDirectives && !isExpanded && (
        <div className={styles.directivesList}>
          {directives.slice(0, 3).map(d => (
            <div key={d.id} className={styles.directiveChip}>
              <span className={`${styles.directiveStatus} ${styles[`status_${d.status}`]}`} />
              <span className={styles.directiveChipName}>{d.name}</span>
            </div>
          ))}
          {directives.length > 3 && (
            <button
              className={styles.directiveMore}
              onClick={() => setIsExpanded(true)}
            >
              +{directives.length - 3} more
            </button>
          )}
        </div>
      )}

      {/* ── Expanded directives list ── */}
      {hasDirectives && isExpanded && (
        <div className={styles.directivesExpanded}>
          {directives.map(d => (
            <div key={d.id} className={styles.directiveCard}>
              <div className={styles.directiveCardHeader}>
                <span className={`${styles.directiveStatusDot} ${styles[`status_${d.status}`]}`} />
                <span className={styles.directiveCardName}>{d.name}</span>
                <span className={`${styles.directiveStatusLabel} ${styles[`statusLabel_${d.status}`]}`}>
                  {d.status}
                </span>
              </div>
              <p className={styles.directiveCardIntent}>{d.intent}</p>
            </div>
          ))}
        </div>
      )}

      {/* ── Chat interface ── */}
      <div className={styles.chatContainer} ref={chatContainerRef}>
        {/* Messages area */}
        <div className={styles.messagesArea}>
          {!hasMessages && (
            <div className={styles.emptyState}>
              <div className={styles.emptyIcon} style={{ borderColor: `${color}30` }}>
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round">
                  <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
                </svg>
              </div>
              <h4 className={styles.emptyTitle}>
                Define how {objectTypeName} should behave
              </h4>
              <p className={styles.emptyDescription}>
                Describe what you want the system to do with your data.
                The AI will help you create actionable directives.
              </p>
              <div className={styles.suggestions}>
                {getSuggestions(objectTypeName, objectCount).map((s, i) => (
                  <button
                    key={i}
                    className={styles.suggestionChip}
                    onClick={() => {
                      setInput(s);
                      inputRef.current?.focus();
                    }}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map(msg => (
            <div
              key={msg.id}
              className={`${styles.message} ${styles[`message_${msg.role}`]}`}
            >
              {msg.role === 'assistant' && (
                <div className={styles.messageAvatar} style={{ background: `${color}15`, color }}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
                  </svg>
                </div>
              )}
              <div className={styles.messageContent}>
                <div className={styles.messageBubble}>
                  {formatContent(msg.content)}
                </div>

                {/* Directive proposal card */}
                {msg.directive && (
                  <div className={styles.directiveProposal}>
                    <div className={styles.proposalHeader}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round">
                        <path d="M9 11l3 3L22 4" />
                        <path d="M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11" />
                      </svg>
                      <span className={styles.proposalTitle}>Proposed directive</span>
                      {msg.directive.status !== 'proposed' && (
                        <span className={`${styles.proposalStatus} ${styles[`proposalStatus_${msg.directive.status}`]}`}>
                          {msg.directive.status}
                        </span>
                      )}
                    </div>
                    <div className={styles.proposalBody}>
                      <div className={styles.proposalField}>
                        <span className={styles.proposalLabel}>Name</span>
                        <span className={styles.proposalValue}>{msg.directive.name}</span>
                      </div>
                      <div className={styles.proposalField}>
                        <span className={styles.proposalLabel}>Intent</span>
                        <span className={styles.proposalValue}>{msg.directive.intent}</span>
                      </div>
                      <div className={styles.proposalField}>
                        <span className={styles.proposalLabel}>Trigger</span>
                        <span className={styles.proposalValue}>{msg.directive.triggerConditions}</span>
                      </div>
                      {msg.directive.capabilities.length > 0 && (
                        <div className={styles.proposalField}>
                          <span className={styles.proposalLabel}>Capabilities</span>
                          <div className={styles.capsList}>
                            {msg.directive.capabilities.map((cap, i) => (
                              <span key={i} className={styles.capBadge}>{cap}</span>
                            ))}
                          </div>
                        </div>
                      )}
                      {msg.directive.constraints && (
                        <div className={styles.proposalField}>
                          <span className={styles.proposalLabel}>Constraints</span>
                          <span className={styles.proposalValue}>{msg.directive.constraints}</span>
                        </div>
                      )}
                    </div>
                    {msg.directive.status === 'proposed' && (
                      <div className={styles.proposalActions}>
                        <button
                          className={styles.proposalAccept}
                          onClick={() => handleDirectiveAction(msg.id, msg.directive!, 'accept')}
                        >
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                          Accept directive
                        </button>
                        <button
                          className={styles.proposalReject}
                          onClick={() => handleDirectiveAction(msg.id, msg.directive!, 'reject')}
                        >
                          Modify
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))}

          {/* Streaming indicator */}
          {isStreaming && (
            <div className={`${styles.message} ${styles.message_assistant}`}>
              <div className={styles.messageAvatar} style={{ background: `${color}15`, color }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
                </svg>
              </div>
              <div className={styles.messageContent}>
                <div className={styles.streamingDots}>
                  <span /><span /><span />
                </div>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Input area */}
        <div className={styles.inputArea}>
          <div className={styles.inputWrapper}>
            <textarea
              ref={inputRef}
              className={styles.inputField}
              value={input}
              onChange={handleInputChange}
              onKeyDown={handleKeyDown}
              placeholder={`Describe what ${objectTypeName} should do...`}
              rows={1}
              disabled={isStreaming}
            />
            <button
              className={styles.sendButton}
              onClick={sendMessage}
              disabled={!input.trim() || isStreaming}
              style={{
                background: input.trim() ? color : undefined,
                opacity: input.trim() ? 1 : 0.4,
              }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <line x1="22" y1="2" x2="11" y2="13" />
                <polygon points="22 2 15 22 11 13 2 9 22 2" />
              </svg>
            </button>
          </div>
          <div className={styles.inputHint}>
            Press Enter to send, Shift+Enter for new line
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// HELPERS
// ============================================================================

function getSuggestions(typeName: string, count: number): string[] {
  const base = [
    `When a ${typeName} hasn't been updated in 30 days, send me a reminder`,
    `Alert me when a new ${typeName} is created with missing properties`,
    `If two ${typeName}s share the same key attributes, flag them as potential duplicates`,
  ];

  if (count > 10) {
    base.push(`Generate a weekly summary of all ${typeName} changes`);
  }

  return base.slice(0, 3);
}

function formatContent(content: string): React.ReactNode {
  // Simple markdown-like formatting
  const lines = content.split('\n');
  return lines.map((line, i) => {
    if (!line.trim()) return <br key={i} />;

    // Bold
    let formatted: React.ReactNode = line;
    const boldParts = line.split(/\*\*(.*?)\*\*/g);
    if (boldParts.length > 1) {
      formatted = boldParts.map((part, j) =>
        j % 2 === 1 ? <strong key={j}>{part}</strong> : part
      );
    }

    // Inline code
    if (typeof formatted === 'string') {
      const codeParts = formatted.split(/`(.*?)`/g);
      if (codeParts.length > 1) {
        formatted = codeParts.map((part, j) =>
          j % 2 === 1 ? <code key={j} style={{
            background: '#f0f4f8', padding: '1px 5px', borderRadius: 3,
            fontFamily: "'SF Mono', Menlo, monospace", fontSize: '0.9em',
          }}>{part}</code> : part
        );
      }
    }

    return <p key={i} style={{ margin: '4px 0' }}>{formatted}</p>;
  });
}