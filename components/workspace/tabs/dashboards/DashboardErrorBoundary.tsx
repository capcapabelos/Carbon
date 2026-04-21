// components/workspace/tabs/dashboards/DashboardErrorBoundary.tsx
/**
 * Dashboard-level error boundary
 *
 * Last line of defense: if something in the builder shell or its panels
 * throws outside of a widget slot (sidebar, canvas frame, dataset editor,
 * config panel), this catches it instead of whitescreening the app.
 *
 * Emits `trackError('builder', ...)` and surfaces the errorId. Offers
 * three actions: Retry (reset boundary), Back to dashboards (returns to
 * listing so the user can pick a different one), and Copy ID.
 *
 * Must be rendered INSIDE the `TelemetryProvider` so the hook binds the
 * current dashboardId to the emitted event.
 */

'use client';

import React, { useState, useCallback } from 'react';
import { useDashboardTelemetry, type DashboardTelemetryAPI } from './builder/TelemetryContext';

interface Props {
  onBack: () => void;
  children: React.ReactNode;
}

// ============================================================================
// PUBLIC WRAPPER
// ============================================================================

export default function DashboardErrorBoundary({ onBack, children }: Props) {
  const telemetry = useDashboardTelemetry();
  return (
    <DashboardErrorBoundaryInner onBack={onBack} trackError={telemetry.trackError}>
      {children}
    </DashboardErrorBoundaryInner>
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

class DashboardErrorBoundaryInner extends React.Component<InnerProps, State> {
  state: State = { hasError: false, errorId: null };

  static getDerivedStateFromError(): Partial<State> {
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    const errorId = this.props.trackError('builder', error);
    this.setState({ errorId });
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false, errorId: null });
  };

  render() {
    if (this.state.hasError) {
      return (
        <DashboardErrorFallback
          errorId={this.state.errorId}
          onRetry={this.handleRetry}
          onBack={this.props.onBack}
        />
      );
    }
    return this.props.children;
  }
}

// ============================================================================
// FALLBACK UI
// ============================================================================

function DashboardErrorFallback({
  errorId, onRetry, onBack,
}: { errorId: string | null; onRetry: () => void; onBack: () => void }) {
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
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        height: '100%', width: '100%', padding: 32, gap: 16, textAlign: 'center',
        background: 'var(--ws-bg)',
      }}
    >
      <svg width="44" height="44" viewBox="0 0 16 16" fill="none" stroke="#cd4246" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M8 1.5L15 14H1L8 1.5z" />
        <path d="M8 6.5v3M8 11.5v.01" />
      </svg>

      <div>
        <h2 style={{ fontSize: 18, fontWeight: 600, color: 'var(--ws-text)', margin: '0 0 6px' }}>
          Something went wrong with this dashboard
        </h2>
        <p style={{ fontSize: 13, color: 'var(--ws-text-tertiary)', margin: 0, maxWidth: 440, lineHeight: 1.55 }}>
          The dashboard couldn't render. Unsaved changes may have been lost. Try again, or return to the dashboard list and re-open it.
        </p>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center', marginTop: 4 }}>
        <button
          onClick={onRetry}
          style={{
            padding: '7px 14px', border: 'none', borderRadius: 5,
            background: '#2d72d2', color: '#fff', fontSize: 12.5, fontWeight: 600,
            cursor: 'pointer', fontFamily: 'inherit',
          }}
        >
          Try again
        </button>
        <button
          onClick={onBack}
          style={{
            padding: '7px 14px', border: '1px solid var(--ws-border)', borderRadius: 5,
            background: 'var(--ws-bg-elevated, #fff)', color: 'var(--ws-text)',
            fontSize: 12.5, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit',
          }}
        >
          Back to dashboards
        </button>
        {errorId && (
          <button
            onClick={handleCopy}
            style={{
              padding: '7px 14px', border: '1px solid var(--ws-border-subtle)', borderRadius: 5,
              background: 'transparent', color: 'var(--ws-text-tertiary)',
              fontSize: 12.5, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit',
            }}
            title="Copy the error ID so an engineer can look it up in Sentry"
          >
            {copied ? 'Copied' : 'Copy error ID'}
          </button>
        )}
      </div>

      {errorId && (
        <div
          style={{
            fontSize: 11, fontFamily: "'SF Mono', Consolas, monospace",
            color: 'var(--ws-text-quaternary)', letterSpacing: 0.2,
            marginTop: 4, wordBreak: 'break-all',
          }}
        >
          {errorId}
        </div>
      )}
    </div>
  );
}
