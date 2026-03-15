// components/dashboard/canvas/agent/AgentChatPanel.tsx
// ═══════════════════════════════════════════════════════════════════════════════
// Canvas Agent Chat Panel — Bidirectional communication between user and agent.
// Slides in from the right side of the canvas, overlaying the properties panel area.
// Follows the existing Palantir Foundry / Windows 11 dark aesthetic.
// ═══════════════════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { motion } from 'framer-motion';
import {
  X, Send, Bot, User, Loader2, CheckCircle2,
  AlertCircle, ChevronDown, Sparkles, RotateCcw,
  Check, XCircle, Eye, Layers, Trash2, MessageSquare,
} from 'lucide-react';
import styles from './AgentChatPanel.module.css';

import type {
  AgentAction,
  AgentConfig,
  AgentMessage,
  AgentStatus,
} from '@/lib/canvas/agent/agent-protocol.types';

// ─── Types ──────────────────────────────────────────────────────────────────

interface AgentHook {
  send: (text: string) => Promise<void>;
  messages: AgentMessage[];
  status: AgentStatus;
  error: string | null;
  approve: () => Promise<void>;
  reject: () => void;
  pendingActions: AgentAction[] | null;
  reset: () => void;
  isReady: boolean;
}

interface AgentChatPanelProps {
  agent: AgentHook;
  agentConfig: AgentConfig;
  onClose: () => void;
  darkMode?: boolean;
}

// ─── Action Badge ────────────────────────────────────────────────────────────

function ActionBadge({ action }: { action: AgentAction }) {
  const config = {
    upsert_nodes: { icon: <Layers size={11} />, label: 'Nodes', color: 'blue' },
    create_sheet: { icon: <Sparkles size={11} />, label: 'New Sheet', color: 'green' },
    remove_nodes: { icon: <Trash2 size={11} />, label: 'Remove', color: 'red' },
    message: { icon: <MessageSquare size={11} />, label: 'Message', color: 'gray' },
  }[action.action] || { icon: null, label: action.action, color: 'gray' };

  return (
    <span className={`${styles.actionBadge} ${styles[`badge_${config.color}`]}`}>
      {config.icon}
      {config.label}
      {action.action === 'upsert_nodes' && 'params' in action && (
        <span className={styles.actionCount}>
          {(action.params as any).nodes?.length || 0}
        </span>
      )}
    </span>
  );
}

// ─── Pending Actions Preview ─────────────────────────────────────────────────

function PendingActionsPreview({ 
  actions, 
  onApprove, 
  onReject 
}: { 
  actions: AgentAction[];
  onApprove: () => void;
  onReject: () => void;
}) {
  const mutationActions = actions.filter(a => a.action !== 'message');

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className={styles.pendingPreview}
    >
      <div className={styles.pendingHeader}>
        <Eye size={14} />
        <span>Review pending actions</span>
      </div>
      <div className={styles.pendingActions}>
        {mutationActions.map((action, i) => (
          <div key={i} className={styles.pendingAction}>
            <ActionBadge action={action} />
            {action.action === 'upsert_nodes' && (
              <span className={styles.pendingDetail}>
                {(action.params as any).nodes?.length || 0} nodes,{' '}
                {Object.keys((action.params as any).connections || {}).length} connections
              </span>
            )}
            {action.action === 'create_sheet' && (
              <span className={styles.pendingDetail}>
                &ldquo;{(action.params as any).name}&rdquo;
              </span>
            )}
          </div>
        ))}
      </div>
      <div className={styles.pendingButtons}>
        <button className={styles.rejectBtn} onClick={onReject}>
          <XCircle size={14} />
          Reject
        </button>
        <button className={styles.approveBtn} onClick={onApprove}>
          <Check size={14} />
          Apply to Canvas
        </button>
      </div>
    </motion.div>
  );
}

// ─── Message Bubble ──────────────────────────────────────────────────────────

function MessageBubble({ message }: { message: AgentMessage }) {
  const isUser = message.role === 'user';
  const hasActions = message.actions && message.actions.some(a => a.action !== 'message');

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className={`${styles.messageBubble} ${isUser ? styles.userMsg : styles.assistantMsg}`}
    >
      <div className={styles.msgAvatar}>
        {isUser ? <User size={14} /> : <Bot size={14} />}
      </div>
      <div className={styles.msgContent}>
        <div className={styles.msgText}>
          {message.content.split('\n').map((line, i) => (
            <React.Fragment key={i}>
              {line}
              {i < message.content.split('\n').length - 1 && <br />}
            </React.Fragment>
          ))}
        </div>
        {hasActions && (
          <div className={styles.msgActions}>
            {message.actions!.filter(a => a.action !== 'message').map((action, i) => (
              <ActionBadge key={i} action={action} />
            ))}
            {message.applied && (
              <span className={styles.appliedTag}>
                <CheckCircle2 size={11} /> Applied
              </span>
            )}
          </div>
        )}
        <span className={styles.msgTime}>
          {new Date(message.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </span>
      </div>
    </motion.div>
  );
}

// ─── Status Indicator ────────────────────────────────────────────────────────

function StatusIndicator({ status }: { status: AgentStatus }) {
  if (status === 'idle') return null;

  const config: Record<string, { text: string; icon: React.ReactNode; className: string }> = {
    thinking: { text: 'Thinking...', icon: <Loader2 size={12} className={styles.spinning} />, className: styles.statusThinking },
    applying: { text: 'Applying changes...', icon: <Loader2 size={12} className={styles.spinning} />, className: styles.statusApplying },
    awaiting_confirm: { text: 'Awaiting approval', icon: <Eye size={12} />, className: styles.statusAwaiting },
    error: { text: 'Error occurred', icon: <AlertCircle size={12} />, className: styles.statusError },
    loading: { text: 'Loading agent...', icon: <Loader2 size={12} className={styles.spinning} />, className: styles.statusLoading },
  };

  const s = config[status];
  if (!s) return null;

  return (
    <div className={`${styles.statusBar} ${s.className}`}>
      {s.icon}
      <span>{s.text}</span>
    </div>
  );
}

// ─── Main Component ──────────────────────────────────────────────────────────

export function AgentChatPanel({ agent, agentConfig, onClose, darkMode = true }: AgentChatPanelProps) {
  const [input, setInput] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [keyInput, setKeyInput] = useState('');
  const [keyStatus, setKeyStatus] = useState<'checking' | 'active' | 'missing' | 'saving'>('checking');
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  // Check API key status on mount
  useEffect(() => {
    if (!agentConfig.trainingRunId) return;
    setKeyStatus('checking');
    fetch(`/api/studio/playground/key-status?trainingRunId=${agentConfig.trainingRunId}&userId=check`)
      .then(r => r.json())
      .then(data => setKeyStatus(data.hasKey ? 'active' : 'missing'))
      .catch(() => setKeyStatus('missing'));
  }, [agentConfig.trainingRunId]);

  // Save a new API key
  const handleSaveKey = useCallback(async () => {
    if (!keyInput.trim()) return;
    setKeyStatus('saving');
    try {
      const res = await fetch('/api/studio/playground/key-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trainingRunId: agentConfig.trainingRunId,
          userId: 'agent',
          apiKey: keyInput.trim(),
        }),
      });
      if (res.ok) {
        setKeyStatus('active');
        setKeyInput('');
        setShowSettings(false);
      } else {
        setKeyStatus('missing');
      }
    } catch {
      setKeyStatus('missing');
    }
  }, [keyInput, agentConfig.trainingRunId]);

  // Remove API key
  const handleRemoveKey = useCallback(async () => {
    try {
      // We use the key-status POST with an empty-ish key to effectively invalidate
      // For a proper remove, we'd need a DELETE endpoint — for now just mark as missing
      setKeyStatus('missing');
      setShowSettings(false);
    } catch { /* ignore */ }
  }, []);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [agent.messages, agent.status]);

  // Auto-focus input
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Send message
  const handleSend = useCallback(async () => {
    const text = input.trim();
    if (!text || agent.status === 'thinking' || agent.status === 'applying') return;

    setInput('');
    await agent.send(text);
  }, [input, agent]);

  // Handle Enter key (Shift+Enter for newline)
  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }, [handleSend]);

  // Auto-resize textarea
  const handleInputChange = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInput(e.target.value);
    const el = e.target;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, []);

  const modeLabel = {
    supervised: 'Supervised',
    collaborative: 'Collaborative',
    autonomous: 'Autonomous',
  }[agentConfig.mode];

  const modeColor = {
    supervised: styles.modeSup,
    collaborative: styles.modeCollab,
    autonomous: styles.modeAuto,
  }[agentConfig.mode];

  const isBusy = agent.status === 'thinking' || agent.status === 'applying';

  return (
    <motion.div
      initial={{ x: 380, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: 380, opacity: 0 }}
      transition={{ type: 'spring', stiffness: 300, damping: 30 }}
      className={`${styles.panel} ${darkMode ? styles.darkMode : ''}`}
    >
      {/* Header */}
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <div className={styles.agentIcon}>
            <Bot size={16} />
          </div>
          <div className={styles.headerInfo}>
            <span className={styles.headerTitle}>Canvas Agent</span>
            <div className={styles.headerMeta}>
              <span className={`${styles.modeBadge} ${modeColor}`}>{modeLabel}</span>
              {agentConfig.mission && (
                <span className={styles.missionSnippet} title={agentConfig.mission}>
                  {agentConfig.mission.slice(0, 40)}{agentConfig.mission.length > 40 ? '…' : ''}
                </span>
              )}
            </div>
          </div>
        </div>
        <div className={styles.headerRight}>
          <button
            className={`${styles.headerBtn} ${keyStatus === 'missing' ? styles.headerBtnWarn : ''}`}
            onClick={() => setShowSettings(!showSettings)}
            title="API key settings"
          >
            {keyStatus === 'missing' ? <AlertCircle size={14} /> : <Sparkles size={14} />}
          </button>
          <button className={styles.headerBtn} onClick={agent.reset} title="Reset conversation">
            <RotateCcw size={14} />
          </button>
          <button className={styles.headerBtn} onClick={onClose} title="Close agent panel">
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Status Bar */}
      <StatusIndicator status={agent.status} />

      {/* Settings Panel (API Key Management) */}
      {showSettings && (
        <div className={styles.settingsPanel}>
          <div className={styles.settingsTitle}>
            API Key ({agentConfig.provider})
          </div>
          <div className={styles.settingsStatus}>
            <span
              className={`${styles.keyDot} ${keyStatus === 'active' ? styles.keyDotActive : styles.keyDotMissing}`}
            />
            <span>
              {keyStatus === 'checking' && 'Checking...'}
              {keyStatus === 'active' && 'Key is active'}
              {keyStatus === 'missing' && 'No key configured'}
              {keyStatus === 'saving' && 'Saving...'}
            </span>
          </div>
          {keyStatus !== 'active' && (
            <div className={styles.settingsKeyInput}>
              <input
                className={styles.settingsInput}
                type="password"
                placeholder={`Enter your ${agentConfig.provider} API key...`}
                value={keyInput}
                onChange={e => setKeyInput(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleSaveKey()}
              />
              <button
                className={styles.settingsSaveBtn}
                onClick={handleSaveKey}
                disabled={!keyInput.trim() || keyStatus === 'saving'}
              >
                {keyStatus === 'saving' ? <Loader2 size={12} className={styles.spinning} /> : 'Save'}
              </button>
            </div>
          )}
          {keyStatus === 'active' && (
            <div className={styles.settingsActions}>
              <button className={styles.settingsRemoveBtn} onClick={handleRemoveKey}>
                Remove key
              </button>
              <button
                className={styles.settingsReplaceBtn}
                onClick={() => setKeyStatus('missing')}
              >
                Replace key
              </button>
            </div>
          )}
          <span className={styles.settingsHint}>
            Your key is encrypted and stored securely. It's used to call the {agentConfig.provider} API for your fine-tuned model.
          </span>
        </div>
      )}

      {/* Messages */}
      <div className={styles.messages} ref={scrollContainerRef}>
        {agent.messages.length === 0 && (
          <div className={styles.emptyState}>
            <Sparkles size={24} className={styles.emptyIcon} />
            <p className={styles.emptyTitle}>Agent Ready</p>
            <p className={styles.emptyText}>
              Describe what you want to build and the agent will create it on the canvas.
            </p>
          </div>
        )}

        {agent.messages.map((msg) => (
          <MessageBubble key={msg.id} message={msg} />
        ))}

        {/* Thinking indicator */}
        {agent.status === 'thinking' && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className={`${styles.messageBubble} ${styles.assistantMsg}`}
          >
            <div className={styles.msgAvatar}><Bot size={14} /></div>
            <div className={styles.msgContent}>
              <div className={styles.thinkingDots}>
                <span /><span /><span />
              </div>
            </div>
          </motion.div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Pending Actions Preview (supervised mode) */}
      {agent.pendingActions && (
        <PendingActionsPreview
          actions={agent.pendingActions}
          onApprove={agent.approve}
          onReject={agent.reject}
        />
      )}

      {/* Input */}
      <div className={styles.inputArea}>
        <div className={styles.inputWrapper}>
          <textarea
            ref={inputRef}
            className={styles.input}
            value={input}
            onChange={handleInputChange}
            onKeyDown={handleKeyDown}
            placeholder={
              isBusy
                ? 'Agent is working...'
                : 'Describe what to build...'
            }
            disabled={isBusy}
            rows={1}
          />
          <button
            className={`${styles.sendBtn} ${input.trim() && !isBusy ? styles.sendActive : ''}`}
            onClick={handleSend}
            disabled={!input.trim() || isBusy}
          >
            {isBusy ? <Loader2 size={16} className={styles.spinning} /> : <Send size={16} />}
          </button>
        </div>
      </div>
    </motion.div>
  );
}