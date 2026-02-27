// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/canvas/context/lens/LensHeartbeat.tsx
//
// THE LENS HEARTBEAT — Always-visible pulse in the editor bar.
//
// Shows: health dot + lens name + type count + health %.
// Click → opens the LensDock.
// Shimmer animation when changes detected.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useState, useCallback } from 'react';
import styles from './LensHeartbeat.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface LensHeartbeatProps {
  userId: string;
  lensId: string;
  lensName: string;
  totalTypes: number;
  avgHealth: number;
  isDockOpen: boolean;
  hasChanges?: boolean;
  onToggleDock: () => void;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function LensHeartbeat({
  userId,
  lensId,
  lensName,
  totalTypes,
  avgHealth,
  isDockOpen,
  hasChanges = false,
  onToggleDock,
}: LensHeartbeatProps) {
  const healthPct = (avgHealth * 100).toFixed(0);
  const healthClass =
    avgHealth > 0.7 ? styles.good :
    avgHealth > 0.4 ? styles.warn : styles.bad;

  return (
    <button
      className={`${styles.heartbeat} ${isDockOpen ? styles.heartbeatOpen : ''} ${hasChanges ? styles.heartbeatChanges : ''}`}
      onClick={onToggleDock}
      title={`Lens: ${lensName} — ${totalTypes} types, ${healthPct}% health. Click to ${isDockOpen ? 'close' : 'open'} dock.`}
    >
      {/* Health dot */}
      <span className={`${styles.dot} ${healthClass}`} />

      {/* Lens name */}
      <span className={styles.name}>{lensName}</span>

      {/* Separator */}
      <span className={styles.sep}>·</span>

      {/* Type count */}
      <span className={styles.stat}>{totalTypes}</span>

      {/* Separator */}
      <span className={styles.sep}>·</span>

      {/* Health */}
      <span className={`${styles.health} ${healthClass}`}>{healthPct}%</span>

      {/* Changes badge */}
      {hasChanges && <span className={styles.changesBadge} />}

      {/* Chevron */}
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