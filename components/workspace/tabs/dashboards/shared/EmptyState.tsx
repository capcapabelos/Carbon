// components/workspace/tabs/dashboards/shared/EmptyState.tsx
/**
 * Empty state primitive — shown when a surface has nothing to display
 * but isn't in an error state (e.g. "No dashboards yet", "No datasets
 * attached"). Icon + title + description + optional CTA.
 *
 * Tokens only — no hex literals.
 */

'use client';

import React from 'react';

interface Props {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: {
    label: string;
    onClick: () => void;
    tone?: 'primary' | 'neutral';
  };
  compact?: boolean;
  style?: React.CSSProperties;
}

export default function EmptyState({ icon, title, description, action, compact, style }: Props) {
  return (
    <div
      role="status"
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        textAlign: 'center',
        padding: compact ? '24px 20px' : '48px 24px',
        gap: compact ? 8 : 12,
        color: 'var(--ws-text-tertiary)',
        ...style,
      }}
    >
      {icon && (
        <div style={{ color: 'var(--ws-text-quaternary)', marginBottom: compact ? 2 : 4 }}>
          {icon}
        </div>
      )}
      <div
        style={{
          fontSize: compact ? 'var(--ws-font-size-md)' : 'var(--ws-font-size-lg)',
          fontWeight: 'var(--ws-font-weight-semibold)',
          color: 'var(--ws-text)',
        }}
      >
        {title}
      </div>
      {description && (
        <div
          style={{
            fontSize: 'var(--ws-font-size-md)',
            color: 'var(--ws-text-tertiary)',
            lineHeight: 1.55,
            maxWidth: 380,
          }}
        >
          {description}
        </div>
      )}
      {action && (
        <button
          onClick={action.onClick}
          style={{
            marginTop: compact ? 4 : 10,
            padding: '7px 16px',
            border: action.tone === 'primary' ? 'none' : '1px solid var(--ws-border)',
            borderRadius: 'var(--ws-radius-md)',
            background: action.tone === 'primary' ? 'var(--ws-accent-primary)' : 'var(--ws-bg-elevated)',
            color: action.tone === 'primary' ? 'var(--ws-text-on-accent)' : 'var(--ws-text)',
            fontSize: 'var(--ws-font-size-md)',
            fontWeight: 'var(--ws-font-weight-semibold)',
            cursor: 'pointer',
            fontFamily: 'inherit',
            transition: 'background var(--ws-transition-fast)',
          }}
        >
          {action.label}
        </button>
      )}
    </div>
  );
}
