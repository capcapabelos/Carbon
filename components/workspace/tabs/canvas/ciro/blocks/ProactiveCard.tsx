// blocks/ProactiveCard.tsx — Proactive message
// Ciro has something to say without being asked.
// Appears in the message stream like a normal message but visually distinct.
'use client';

import React, { useCallback, useState } from 'react';
import type { ProactiveMessage } from '../hooks/useCiroMind';
import styles from './blocks.module.css';

interface ProactiveCardProps {
  message: ProactiveMessage;
  onChoice: (choice: string) => void;
  onDismiss: () => void;
  onExpandScope?: (typeId: string) => Promise<boolean>;
}

const PRIORITY_COLORS: Record<string, string> = {
  critical: '#ef4444',
  high: '#f59e0b',
  medium: '#3b82f6',
  low: '#94a3b8',
};

export default function ProactiveCard({
  message, onChoice, onDismiss, onExpandScope,
}: ProactiveCardProps) {
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const color = PRIORITY_COLORS[message.priority] || '#94a3b8';

  const handleAction = useCallback(async (choice?: string) => {
    // Special: scope expansion
    if (!choice && message.proposedAction?.startsWith('canvas.scope.expand:') && onExpandScope) {
      setLoading(true);
      const typeId = message.proposedAction.split(':')[1];
      const ok = await onExpandScope(typeId);
      setLoading(false);
      if (ok) { setDone(true); setTimeout(onDismiss, 1500); }
      return;
    }
    if (choice) onChoice(choice);
  }, [message, onChoice, onDismiss, onExpandScope]);

  if (done) {
    return (
      <div className={styles.proactive} style={{
        borderLeftColor: 'var(--ciro-success)', background: 'rgba(34,197,94,0.04)',
      }}>
        <div className={styles.proactiveContent} style={{ color: 'var(--ciro-success)' }}>
          ✓ Done
        </div>
      </div>
    );
  }

  return (
    <div className={styles.proactive} style={{
      borderLeftColor: color, background: `${color}06`,
    }}>
      <div className={styles.proactiveContent}>{message.content}</div>

      {message.choices && message.choices.length > 0 && (
        <div className={styles.proactiveChoices}>
          {message.choices.map((c, i) => (
            <button
              key={i}
              className={`${styles.proactiveBtn} ${
                i === 0 ? styles.proactiveBtnPrimary : styles.proactiveBtnSecondary
              }`}
              style={i === 0 ? { background: `${color}18`, color } : undefined}
              onClick={() => handleAction(c)}
              disabled={loading}
            >
              {c}
            </button>
          ))}
        </div>
      )}

      {!message.choices?.length && message.proposedAction && (
        <div className={styles.proactiveChoices}>
          <button
            className={`${styles.proactiveBtn} ${styles.proactiveBtnPrimary}`}
            style={{ background: `${color}18`, color }}
            onClick={() => handleAction()}
            disabled={loading}
          >
            {loading ? 'Working…' : 'Do it'}
          </button>
          <button
            className={`${styles.proactiveBtn} ${styles.proactiveBtnSecondary}`}
            onClick={onDismiss}
          >
            Not now
          </button>
        </div>
      )}
    </div>
  );
}