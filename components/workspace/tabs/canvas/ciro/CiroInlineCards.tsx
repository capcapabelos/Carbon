// ═══════════════════════════════════════════════════════════════════
// CiroInlineCards.tsx — Conversation Intelligence
//
// Cards rendered BELOW Ciro's messages when the message content
// relates to active hypotheses, investigations, or scope suggestions.
//
// Matching: cross-references message text with mind state.
// Only rendered on the last 3 Ciro messages (not full history).
//
// Card types:
//   HypothesisCard  — active hypothesis with verify/dismiss
//   InvestigationCard — progress bar + continue/skip
//   ScopeCard       — expand scope suggestion
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useMemo, useCallback, useState } from 'react';
import type { CiroMindState, CiroHypothesis, CiroInvestigation } from './hooks/useCiroMind';
import styles from './CiroInlineCards.module.css';

interface CiroInlineCardsProps {
  messageContent: string;
  mind: CiroMindState;
  onSendMessage: (text: string) => void;
  onExpandScope: (typeId: string) => Promise<boolean>;
}

type InlineCard =
  | { type: 'hypothesis'; data: CiroHypothesis }
  | { type: 'investigation'; data: CiroInvestigation }
  | { type: 'scope'; data: { typeId: string; content: string } };

// ── Matching Logic ──

function matchCards(content: string, mind: CiroMindState): InlineCard[] {
  if (!mind.loaded) return [];
  const cards: InlineCard[] = [];
  const lower = content.toLowerCase();

  // Hypothesis match: check if message references an active hypothesis
  for (const h of mind.hypotheses.filter(h => h.status === 'active')) {
    const words = h.statement.toLowerCase().split(/\s+/).filter(w => w.length > 4);
    const matchScore = words.filter(w => lower.includes(w)).length;
    const hasKeyword = lower.includes('hipótesis') || lower.includes('hypothesis')
      || lower.includes('teoría') || lower.includes('theory')
      || lower.includes('noticed') || lower.includes('noté');
    if (matchScore >= 3 || (matchScore >= 2 && hasKeyword)) {
      cards.push({ type: 'hypothesis', data: h });
      break; // max 1
    }
  }

  // Investigation match: active investigation + message mentions investigation
  const activeInv = mind.investigations.find(i =>
    i.status === 'planned' || i.status === 'in_progress',
  );
  if (activeInv) {
    const invKeywords = ['investigat', 'paso', 'step', 'plan', 'analiz', 'audit', 'check'];
    if (invKeywords.some(k => lower.includes(k))) {
      cards.push({ type: 'investigation', data: activeInv });
    }
  }

  return cards;
}

// ═══════════════════════════════════════════════════════════════

export default function CiroInlineCards({
  messageContent, mind, onSendMessage, onExpandScope,
}: CiroInlineCardsProps) {
  const cards = useMemo(
    () => matchCards(messageContent, mind),
    [messageContent, mind],
  );

  if (cards.length === 0) return null;

  return (
    <div className={styles.inlineCards}>
      {cards.map((card, i) => {
        switch (card.type) {
          case 'hypothesis':
            return (
              <HypothesisCard
                key={`hyp-${card.data.id}`}
                hypothesis={card.data}
                onSendMessage={onSendMessage}
              />
            );
          case 'investigation':
            return (
              <InvestigationCard
                key={`inv-${card.data.id}`}
                investigation={card.data}
                onSendMessage={onSendMessage}
              />
            );
          case 'scope':
            return (
              <ScopeCard
                key={`scope-${i}`}
                typeId={card.data.typeId}
                content={card.data.content}
                onExpandScope={onExpandScope}
              />
            );
          default:
            return null;
        }
      })}
    </div>
  );
}

// ── HypothesisCard ──

function HypothesisCard({ hypothesis, onSendMessage }: {
  hypothesis: CiroHypothesis;
  onSendMessage: (text: string) => void;
}) {
  return (
    <div className={`${styles.card} ${styles.cardHypothesis}`}>
      <div className={styles.cardHeader}>
        <span className={styles.cardIcon}>⚡</span>
        <span className={styles.cardLabel}>Hypothesis</span>
        <span className={styles.statusBadge}>{hypothesis.status}</span>
      </div>
      <p className={styles.cardStatement}>{hypothesis.statement}</p>
      <div className={styles.cardMeta}>
        <span className={styles.evidenceTag}>
          {hypothesis.evidenceFor} supporting · {hypothesis.evidenceAgainst} against
        </span>
      </div>
      <div className={styles.cardActions}>
        <button
          className={styles.actionBtnPrimary}
          onClick={() => onSendMessage(`Verify the hypothesis: ${hypothesis.statement}`)}
        >
          Verify ▶
        </button>
        <button
          className={styles.actionBtn}
          onClick={() => onSendMessage(`Tell me more about: ${hypothesis.statement}`)}
        >
          Tell me more
        </button>
      </div>
    </div>
  );
}

// ── InvestigationCard ──

function InvestigationCard({ investigation, onSendMessage }: {
  investigation: CiroInvestigation;
  onSendMessage: (text: string) => void;
}) {
  const progress = investigation.stepsTotal > 0
    ? (investigation.stepsDone / investigation.stepsTotal) * 100
    : 0;
  const isComplete = investigation.status === 'complete';

  return (
    <div className={`${styles.card} ${styles.cardInvestigation} ${
      isComplete ? styles.cardComplete : ''
    }`}>
      <div className={styles.cardHeader}>
        <span className={styles.cardIcon}>🔍</span>
        <span className={styles.cardLabel}>Investigation</span>
        <span className={styles.stepBadge}>
          Step {investigation.stepsDone}/{investigation.stepsTotal}
        </span>
      </div>
      <p className={styles.cardStatement}>{investigation.question}</p>

      {/* Progress bar */}
      <div className={styles.progressBar}>
        <div
          className={styles.progressFill}
          style={{ width: `${progress}%` }}
        />
      </div>

      {/* Next step */}
      {investigation.nextStep && !isComplete && (
        <div className={styles.nextStep}>
          Next: {investigation.nextStep.description}
        </div>
      )}

      {/* Actions */}
      {!isComplete && (
        <div className={styles.cardActions}>
          {investigation.nextStep ? (
            <button
              className={styles.actionBtnPrimary}
              onClick={() => onSendMessage(
                `Continue investigation: ${investigation.nextStep!.description}`,
              )}
            >
              Continue ▶
            </button>
          ) : (
            <button
              className={styles.actionBtnPrimary}
              onClick={() => onSendMessage('Start the investigation')}
            >
              Start ▶
            </button>
          )}
          <button
            className={styles.actionBtn}
            onClick={() => onSendMessage('Skip remaining steps, summarize findings so far')}
          >
            Skip remaining
          </button>
        </div>
      )}

      {isComplete && (
        <div className={styles.completeBadge}>Complete ✓</div>
      )}
    </div>
  );
}

// ── ScopeCard ──

function ScopeCard({ typeId, content, onExpandScope }: {
  typeId: string;
  content: string;
  onExpandScope: (typeId: string) => Promise<boolean>;
}) {
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  const handleExpand = useCallback(async () => {
    setLoading(true);
    const ok = await onExpandScope(typeId);
    setLoading(false);
    if (ok) setDone(true);
  }, [typeId, onExpandScope]);

  return (
    <div className={`${styles.card} ${styles.cardScope} ${done ? styles.cardComplete : ''}`}>
      <div className={styles.cardHeader}>
        <span className={styles.cardIcon}>🔎</span>
        <span className={styles.cardLabel}>Scope Suggestion</span>
      </div>
      <p className={styles.cardStatement}>{content}</p>
      {!done && (
        <div className={styles.cardActions}>
          <button
            className={styles.actionBtnPrimary}
            onClick={handleExpand}
            disabled={loading}
          >
            {loading ? 'Expanding…' : 'Expand scope'}
          </button>
          <button className={styles.actionBtn} disabled={loading}>
            Keep current
          </button>
        </div>
      )}
      {done && <div className={styles.completeBadge}>Scope expanded ✓</div>}
    </div>
  );
}