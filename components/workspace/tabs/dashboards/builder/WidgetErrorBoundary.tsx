// components/workspace/tabs/dashboards/builder/WidgetErrorBoundary.tsx
/**
 * Per-widget error boundary
 *
 * Isolates a widget's crash to its own slot — the rest of the canvas
 * keeps rendering. Emits a `trackError('widget', ...)` telemetry event
 * and surfaces the generated `errorId` in the fallback so engineers can
 * find the exact incident in Sentry/logs.
 *
 * The boundary is a class component (only classes can catch render
 * errors in React 18/19). A thin functional wrapper reads the
 * telemetry context hook and passes the bound `trackError` down.
 *
 * Reset: wrap with `key={widget.id}` at the call site so switching
 * widgets forces a fresh boundary. Within the same widget, use the
 * Retry button to clear the error state.
 */

'use client';

import React, { useState, useCallback } from 'react';
import { useDashboardTelemetry, type DashboardTelemetryAPI } from './TelemetryContext';
import type { DashboardDataset, DashboardWidget } from './types';

interface Props {
  widget: DashboardWidget;
  dataset: DashboardDataset | undefined;
  children: React.ReactNode;
}

// ============================================================================
// PUBLIC WRAPPER — bridges the hook → class
// ============================================================================

export default function WidgetErrorBoundary({ widget, dataset, children }: Props) {
  const telemetry = useDashboardTelemetry();
  return (
    <WidgetErrorBoundaryInner widget={widget} dataset={dataset} trackError={telemetry.trackError}>
      {children}
    </WidgetErrorBoundaryInner>
  );
}

// ============================================================================
// CLASS BOUNDARY
// ============================================================================

interface InnerProps extends Props {
  trackError: DashboardTelemetryAPI['trackError'];
}

interface State {
  hasError: boolean;
  errorId: string | null;
}

class WidgetErrorBoundaryInner extends React.Component<InnerProps, State> {
  state: State = { hasError: false, errorId: null };

  static getDerivedStateFromError(): Partial<State> {
    // Flip synchronously during render so the broken subtree never
    // flashes before the fallback appears.
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    const errorId = this.props.trackError('widget', error, {
      widget: this.props.widget,
      dataset: this.props.dataset,
    });
    this.setState({ errorId });
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false, errorId: null });
  };

  render() {
    if (this.state.hasError) {
      return <WidgetErrorFallback errorId={this.state.errorId} onRetry={this.handleRetry} />;
    }
    return this.props.children;
  }
}

// ============================================================================
// FALLBACK UI
// ============================================================================

function WidgetErrorFallback({ errorId, onRetry }: { errorId: string | null; onRetry: () => void }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = useCallback(() => {
    if (!errorId || typeof navigator === 'undefined' || !navigator.clipboard) return;
    navigator.clipboard.writeText(errorId).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }).catch(() => {});
  }, [errorId]);

  return (
    <div
      role="alert"
      style={{
        display: 'flex', flexDirection: 'column', justifyContent: 'center',
        height: '100%', width: '100%', padding: 14, gap: 8,
        background: 'var(--ws-bg-subtle)',
        border: '1px solid rgba(205, 66, 70, 0.18)',
        borderRadius: 6, boxSizing: 'border-box',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#cd4246" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
          <path d="M8 1.5L15 14H1L8 1.5z" />
          <path d="M8 6.5v3M8 11.5v.01" />
        </svg>
        <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ws-text)' }}>Widget error</span>
      </div>

      <div style={{ fontSize: 11.5, color: 'var(--ws-text-tertiary)', lineHeight: 1.45 }}>
        This widget hit an unexpected error. The rest of the dashboard is unaffected.
      </div>

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button
          onClick={onRetry}
          style={{
            padding: '4px 10px', border: '1px solid var(--ws-border)',
            borderRadius: 4, background: 'var(--ws-bg-elevated, #fff)',
            color: 'var(--ws-text)', fontSize: 11, fontWeight: 500,
            cursor: 'pointer', fontFamily: 'inherit',
          }}
        >
          Retry
        </button>
        {errorId && (
          <button
            onClick={handleCopy}
            style={{
              padding: '4px 10px', border: '1px solid var(--ws-border-subtle)',
              borderRadius: 4, background: 'transparent',
              color: 'var(--ws-text-tertiary)', fontSize: 11, fontWeight: 500,
              cursor: 'pointer', fontFamily: 'inherit',
            }}
            title="Copy the error ID so an engineer can look it up in Sentry"
          >
            {copied ? 'Copied' : 'Copy ID'}
          </button>
        )}
      </div>

      {errorId && (
        <div
          style={{
            fontSize: 10, fontFamily: "'SF Mono', Consolas, monospace",
            color: 'var(--ws-text-quaternary)', letterSpacing: 0.2,
            marginTop: 2, wordBreak: 'break-all',
          }}
        >
          {errorId}
        </div>
      )}
    </div>
  );
}
