// ═══════════════════════════════════════════════════════════════════
// CiroProactiveStack.tsx — The Shoulder Tap
//
// Stack of proactive cards that appears between messages and input.
// Ciro has something to say without being asked.
//
// 10 triggers → 5 visual styles:
//   CRITICAL (red):   new_critical_anomaly, health_degradation
//   INSIGHT  (blue):  hypothesis_proposed, hypothesis_confirmed, investigation_proposed
//   GOOD     (green): anomaly_resolved
//   SUGGEST  (amber): lens_suggestion, recurring_concern
//   INFO     (gray):  scope_expanded, pending_followup
//
// Cards auto-dismiss after 90s unless critical.
// Max 3 visible, sorted by priority.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useEffect, useRef, useCallback } from 'react';
import type { ProactiveMessage } from './hooks/useCiroMind';
import styles from './CiroProactiveStack.module.css';

interface CiroProactiveStackProps {
  proactives: ProactiveMessage[];
  onDismiss: (id: string) => void;
  onAct: (id: string, choice?: string) => void;
  onSendMessage: (text: string) => void;
}

// ── Visual Style Mapping ──

type CardStyle = 'critical' | 'insight' | 'good' | 'suggest' | 'info';

const TRIGGER_STYLE: Record<string, CardStyle> = {
  new_critical_anomaly: 'critical',
  health_degradation: 'critical',
  hypothesis_proposed: 'insight',
  hypothesis_confirmed: 'insight',
  investigation_proposed: 'insight',
  anomaly_resolved: 'good',
  lens_suggestion: 'suggest',
  recurring_concern: 'suggest',
  scope_expanded: 'info',
  pending_followup: 'info',
};

const STYLE_CONFIG: Record<CardStyle, { color: string; icon: string }> = {
  critical: { color: '#ef4444', icon: '🔴' },
  insight:  { color: '#3b82f6', icon: '💡' },
  good:     { color: '#22c55e', icon: '✓' },
  suggest:  { color: '#f59e0b', icon: '💭' },
  info:     { color: 'var(--ws-text-tertiary)', icon: 'ℹ' },
};

const PRIORITY_ORDER: Record<string, number> = {
  critical: 4, high: 3, medium: 2, low: 1,
};

function timeAgo(ts: number): string {
  const d = Date.now() - ts;
  if (d < 60_000) return 'just now';
  if (d < 3_600_000) return `${Math.floor(d / 60_000)}m ago`;
  return `${Math.floor(d / 3_600_000)}h ago`;
}

// ═══════════════════════════════════════════════════════════════

export default function CiroProactiveStack({
  proactives, onDismiss, onAct, onSendMessage,
}: CiroProactiveStackProps) {
  // ── Auto-dismiss non-critical after 90s ──
  const timerRef = useRef<Map<string, NodeJS.Timeout>>(new Map());

  useEffect(() => {
    for (const p of proactives) {
      if (timerRef.current.has(p.id)) continue;
      const style = TRIGGER_STYLE[p.trigger] || 'info';
      if (style === 'critical') continue; // Never auto-dismiss

      const timer = setTimeout(() => {
        onDismiss(p.id);
        timerRef.current.delete(p.id);
      }, 90_000);
      timerRef.current.set(p.id, timer);
    }

    return () => {
      timerRef.current.forEach(t => clearTimeout(t));
    };
  }, [proactives, onDismiss]);

  if (proactives.length === 0) return null;

  // Sort by priority, show max 3
  const sorted = [...proactives]
    .sort((a, b) => (PRIORITY_ORDER[b.priority] || 0) - (PRIORITY_ORDER[a.priority] || 0))
    .slice(0, 3);

  return (
    <div className={styles.stack}>
      {sorted.map((p, i) => (
        <ProactiveCard
          key={p.id}
          message={p}
          index={i}
          onDismiss={() => onDismiss(p.id)}
          onAct={(choice) => {
            // For cards with choices: send as message
            if (choice) {
              onSendMessage(choice);
              onDismiss(p.id);
            } else {
              onAct(p.id);
            }
          }}
        />
      ))}
    </div>
  );
}

// ── Individual Card ──

function ProactiveCard({ message, index, onDismiss, onAct }: {
  message: ProactiveMessage;
  index: number;
  onDismiss: () => void;
  onAct: (choice?: string) => void;
}) {
  const style = TRIGGER_STYLE[message.trigger] || 'info';
  const config = STYLE_CONFIG[style];
  const [loading, setLoading] = React.useState(false);
  const [completed, setCompleted] = React.useState(false);

  const handleAction = useCallback(async (choice?: string) => {
    // Special: lens_suggestion with expand action
    if (message.proposedAction?.startsWith('canvas.scope.expand:') && !choice) {
      setLoading(true);
      onAct(); // triggers expandScope in parent
      // Optimistic: show success after brief delay
      setTimeout(() => {
        setLoading(false);
        setCompleted(true);
        setTimeout(onDismiss, 2000);
      }, 800);
      return;
    }
    onAct(choice);
  }, [message, onAct, onDismiss]);

  return (
    <div
      className={`${styles.card} ${styles[`card_${style}`]} ${
        completed ? styles.cardCompleted : ''
      }`}
      style={{
        animationDelay: `${index * 60}ms`,
        borderLeftColor: config.color,
      }}
    >
      <div className={styles.cardTop}>
        <span className={styles.cardIcon}>{config.icon}</span>
        <span className={styles.cardContent}>
          {completed ? '✓ Done' : message.content}
        </span>
        <button className={styles.cardDismiss} onClick={onDismiss} title="Dismiss">
          ✕
        </button>
      </div>

      {/* Choices */}
      {!completed && message.choices && message.choices.length > 0 && (
        <div className={styles.cardChoices}>
          {message.choices.map((c, i) => (
            <button
              key={i}
              className={`${styles.choiceBtn} ${i === 0 ? styles.choiceBtnPrimary : ''}`}
              onClick={() => handleAction(c)}
              disabled={loading}
            >
              {c}
            </button>
          ))}
        </div>
      )}

      {/* Proposed action (no choices) */}
      {!completed && !message.choices?.length && message.proposedAction && (
        <div className={styles.cardChoices}>
          <button
            className={`${styles.choiceBtn} ${styles.choiceBtnPrimary}`}
            onClick={() => handleAction()}
            disabled={loading}
          >
            {loading ? 'Working…' : message.trigger === 'lens_suggestion' ? 'Expand scope' : 'Do it'}
          </button>
          <button className={styles.choiceBtn} onClick={onDismiss}>
            Not now
          </button>
        </div>
      )}

      <span className={styles.cardTime}>{timeAgo(message.timestamp)}</span>
    </div>
  );
}