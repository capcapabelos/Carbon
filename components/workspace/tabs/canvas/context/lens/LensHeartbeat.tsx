// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/context/lens/LensHeartbeat.tsx — v2.0
//
// THE CANVAS PULSE — Always-visible organism heartbeat in the editor bar.
//
// v2.0: Driven by CanvasPulse instead of static lens metrics.
// Shows: health dot + lens name + types · objects · health% + momentum
//        + drift badge + anomaly count when > 0.
//
// The heartbeat is the user's window into the canvas organism.
// It should feel alive — the dot pulses, momentum arrows animate,
// drift badges glow when something has changed.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import styles from './LensHeartbeat.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface LensHeartbeatProps {
  userId: string;
  lensId: string;
  lensName: string;
  totalTypes: number;
  totalObjects: number;
  avgHealth: number;
  momentum: 'improving' | 'stable' | 'declining';
  driftScore: number;
  anomalyCount: number;
  isDockOpen: boolean;
  hasChanges?: boolean;
  onToggleDock: () => void;
}

// ============================================================================
// HELPERS
// ============================================================================

function healthTier(h: number): 'good' | 'warn' | 'bad' {
  if (h > 0.7) return 'good';
  if (h > 0.4) return 'warn';
  return 'bad';
}

const MOMENTUM_ICON: Record<string, string> = {
  improving: '↑',
  declining: '↓',
  stable: '→',
};

const MOMENTUM_LABEL: Record<string, string> = {
  improving: 'Improving',
  declining: 'Declining',
  stable: 'Stable',
};

// ============================================================================
// COMPONENT
// ============================================================================

export default function LensHeartbeat({
  userId,
  lensId,
  lensName,
  totalTypes,
  totalObjects,
  avgHealth,
  momentum,
  driftScore,
  anomalyCount,
  isDockOpen,
  hasChanges = false,
  onToggleDock,
}: LensHeartbeatProps) {
  const healthPct = (avgHealth * 100).toFixed(0);
  const tier = healthTier(avgHealth);
  const hasDrift = driftScore > 0.1;
  const hasAnomalies = anomalyCount > 0;

  const title = [
    `Lens: ${lensName}`,
    `${totalTypes} types · ${totalObjects} objects · ${healthPct}% health`,
    `Momentum: ${MOMENTUM_LABEL[momentum]}`,
    hasDrift ? `Drift: ${(driftScore * 100).toFixed(0)}%` : '',
    hasAnomalies ? `${anomalyCount} anomal${anomalyCount === 1 ? 'y' : 'ies'}` : '',
    `Click to ${isDockOpen ? 'close' : 'open'} dock.`,
  ].filter(Boolean).join(' — ');

  return (
    <button
      className={[
        styles.heartbeat,
        isDockOpen ? styles.heartbeatOpen : '',
        hasChanges || hasDrift ? styles.heartbeatDrift : '',
      ].filter(Boolean).join(' ')}
      onClick={onToggleDock}
      title={title}
    >
      {/* ── Health dot with pulse animation ── */}
      <span className={`${styles.dot} ${styles[tier]}`} />

      {/* ── Lens name ── */}
      <span className={styles.name}>{lensName}</span>

      {/* ── Separator ── */}
      <span className={styles.sep}>·</span>

      {/* ── Types ── */}
      <span className={styles.stat}>{totalTypes}<span className={styles.unit}>T</span></span>

      {/* ── Objects ── */}
      <span className={styles.stat}>{totalObjects}<span className={styles.unit}>obj</span></span>

      {/* ── Health ── */}
      <span className={`${styles.health} ${styles[tier]}`}>{healthPct}%</span>

      {/* ── Momentum arrow ── */}
      <span className={`${styles.momentum} ${styles[`momentum_${momentum}`]}`}>
        {MOMENTUM_ICON[momentum]}
      </span>

      {/* ── Anomaly badge ── */}
      {hasAnomalies && (
        <span className={styles.anomalyBadge} title={`${anomalyCount} anomal${anomalyCount === 1 ? 'y' : 'ies'}`}>
          {anomalyCount}
        </span>
      )}

      {/* ── Drift indicator ── */}
      {hasDrift && <span className={styles.driftDot} />}

      {/* ── Chevron ── */}
      <svg
        className={`${styles.chevron} ${isDockOpen ? styles.chevronOpen : ''}`}
        width="10" height="10" viewBox="0 0 16 16"
        fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
      >
        <path d="M6 4l4 4-4 4" />
      </svg>
    </button>
  );
}