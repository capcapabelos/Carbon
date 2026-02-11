// components/dashboard/map/RealtimeOverlay.tsx
/**
 * Step 8 — Real-time UI Overlay
 *
 * Two components in one file:
 * 1. RealtimeToasts — notification toasts for critical patterns/actions
 * 2. ConnectionIndicator — SSE connection status pill in the top bar
 *
 * @module components/dashboard/map/RealtimeOverlay
 */

'use client';

import React, { useEffect, useState } from 'react';
import type { ToastItem, SyncStatus } from '@/hooks/useRealtimeIntegration';
import type { ConnectionStatus } from '@/hooks/useRealtimeStream';
import styles from './RealtimeOverlay.module.css';

// ============================================================================
// TOAST SYSTEM
// ============================================================================

interface RealtimeToastsProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export function RealtimeToasts({ toasts, onDismiss }: RealtimeToastsProps) {
  if (toasts.length === 0) return null;

  return (
    <div className={styles.toastContainer}>
      {toasts.map((toast, i) => (
        <ToastCard
          key={toast.id}
          toast={toast}
          index={i}
          onDismiss={onDismiss}
        />
      ))}
    </div>
  );
}

function ToastCard({ toast, index, onDismiss }: {
  toast: ToastItem;
  index: number;
  onDismiss: (id: string) => void;
}) {
  const [entering, setEntering] = useState(true);
  const [exiting, setExiting] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setEntering(false), 50);
    return () => clearTimeout(timer);
  }, []);

  const handleDismiss = () => {
    setExiting(true);
    setTimeout(() => onDismiss(toast.id), 200);
  };

  const icon = TOAST_ICONS[toast.type] || '◆';
  const priorityClass = styles[`toast_${toast.priority}`] || '';

  return (
    <div
      className={`${styles.toast} ${priorityClass} ${entering ? styles.toastEnter : ''} ${exiting ? styles.toastExit : ''}`}
      style={{ '--toast-index': index } as React.CSSProperties}
      role="alert"
    >
      <div className={styles.toastIcon}>{icon}</div>
      <div className={styles.toastContent}>
        <span className={styles.toastTitle}>{toast.title}</span>
        {toast.description && (
          <span className={styles.toastDesc}>{toast.description}</span>
        )}
      </div>
      <button className={styles.toastClose} onClick={handleDismiss} aria-label="Dismiss">
        ×
      </button>
      {toast.priority === 'critical' && (
        <div className={styles.toastPulse} />
      )}
    </div>
  );
}

const TOAST_ICONS: Record<string, string> = {
  pattern: '◉',
  action: '⚡',
  ontology: '⬡',
  error: '⚠',
  sync: '↻',
};

// ============================================================================
// CONNECTION INDICATOR
// ============================================================================

interface ConnectionIndicatorProps {
  status: ConnectionStatus;
  eventCount: number;
  syncStatus: SyncStatus;
  signalsProcessed: number;
  onReconnect: () => void;
}

export function ConnectionIndicator({
  status,
  eventCount,
  syncStatus,
  signalsProcessed,
  onReconnect,
}: ConnectionIndicatorProps) {
  const [showDetail, setShowDetail] = useState(false);

  const isLive = status === 'connected';
  const isProcessing = syncStatus.state === 'processing';
  const hasError = status === 'error' || status === 'disconnected';

  const statusClass = isLive
    ? (isProcessing ? styles.statusProcessing : styles.statusLive)
    : hasError
      ? styles.statusError
      : styles.statusConnecting;

  const label = isLive
    ? (isProcessing ? 'Processing' : 'Live')
    : hasError
      ? 'Offline'
      : status === 'fetching_token'
        ? 'Authenticating'
        : status === 'connecting'
          ? 'Connecting'
          : 'Idle';

  return (
    <div className={styles.connectionWrap}>
      <button
        className={`${styles.connectionPill} ${statusClass}`}
        onClick={() => setShowDetail(v => !v)}
        title={`Stream: ${status} · Events: ${eventCount}`}
      >
        <span className={styles.connectionDot} />
        <span className={styles.connectionLabel}>{label}</span>
        {isProcessing && <span className={styles.connectionSpinner} />}
      </button>

      {showDetail && (
        <div className={styles.connectionDetail}>
          <div className={styles.detailRow}>
            <span className={styles.detailKey}>Stream</span>
            <span className={styles.detailVal}>{status}</span>
          </div>
          <div className={styles.detailRow}>
            <span className={styles.detailKey}>Events</span>
            <span className={styles.detailVal}>{eventCount.toLocaleString()}</span>
          </div>
          <div className={styles.detailRow}>
            <span className={styles.detailKey}>Signals</span>
            <span className={styles.detailVal}>{signalsProcessed.toLocaleString()}</span>
          </div>
          {syncStatus.state !== 'idle' && (
            <div className={styles.detailRow}>
              <span className={styles.detailKey}>Sync</span>
              <span className={styles.detailVal}>
                {syncStatus.state === 'processing'
                  ? `Processing ${syncStatus.signal_count || '…'} signals`
                  : syncStatus.state === 'completed'
                    ? `✓ ${syncStatus.success}/${syncStatus.signal_count}`
                    : syncStatus.error_message || 'Error'}
              </span>
            </div>
          )}
          {hasError && (
            <button className={styles.reconnectBtn} onClick={onReconnect}>
              Reconnect
            </button>
          )}
        </div>
      )}
    </div>
  );
}