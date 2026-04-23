// components/workspace/tabs/dashboards/shared/ErrorState.tsx
/**
 * Error state primitive — for in-line error UX where a full boundary
 * fallback is overkill (query failures, save failures recovered, empty
 * API responses that are errors rather than empties).
 *
 * For render crashes use WidgetErrorBoundary / DashboardErrorBoundary
 * instead (those catch React exceptions; this one is declarative).
 */

'use client';

import React from 'react';

interface Props {
  title: string;
  message?: string;
  errorId?: string;
  onRetry?: () => void;
  compact?: boolean;
  style?: React.CSSProperties;
}

export default function ErrorState({ title, message, errorId, onRetry, compact, style }: Props) {
  return (
    <div
      role="alert"
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        textAlign: 'center',
        padding: compact ? '20px 16px' : '40px 24px',
        gap: compact ? 6 : 10,
        background: 'var(--ws-accent-error-soft)',
        border: '1px solid var(--ws-accent-error-border)',
        borderRadius: 'var(--ws-radius-lg)',
        ...style,
      }}
    >
      <svg
        width={compact ? 18 : 28}
        height={compact ? 18 : 28}
        viewBox="0 0 16 16"
        fill="none"
        stroke="var(--ws-accent-error)"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M8 1.5L15 14H1L8 1.5z" />
        <path d="M8 6.5v3M8 11.5v.01" />
      </svg>

      <div
        style={{
          fontSize: compact ? 'var(--ws-font-size-md)' : 'var(--ws-font-size-lg)',
          fontWeight: 'var(--ws-font-weight-semibold)',
          color: 'var(--ws-accent-error)',
        }}
      >
        {title}
      </div>

      {message && (
        <div
          style={{
            fontSize: 'var(--ws-font-size-base)',
            color: 'var(--ws-text-secondary)',
            lineHeight: 1.5,
            maxWidth: 360,
          }}
        >
          {message}
        </div>
      )}

      {onRetry && (
        <button
          onClick={onRetry}
          style={{
            marginTop: compact ? 2 : 6,
            padding: '5px 12px',
            border: '1px solid var(--ws-border)',
            borderRadius: 'var(--ws-radius-md)',
            background: 'var(--ws-bg-elevated)',
            color: 'var(--ws-text)',
            fontSize: 'var(--ws-font-size-base)',
            fontWeight: 'var(--ws-font-weight-medium)',
            cursor: 'pointer',
            fontFamily: 'inherit',
            transition: 'background var(--ws-transition-fast)',
          }}
        >
          Retry
        </button>
      )}

      {errorId && (
        <div
          style={{
            fontSize: 'var(--ws-font-size-xs)',
            fontFamily: "'SF Mono', Consolas, monospace",
            color: 'var(--ws-text-quaternary)',
            marginTop: 2,
            wordBreak: 'break-all',
          }}
        >
          {errorId}
        </div>
      )}
    </div>
  );
}
