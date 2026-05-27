'use client';

// components/workspace/tabs/studio/mlclassic/experiments/PlotShell.tsx
//
// Thin wrapper around `react-plotly.js`. Three jobs:
//
//   1. Lazy-load. Plotly ships ~2 MB; we mount it via next/dynamic
//      with `ssr: false` so the Experiments tab pays the cost only
//      when a user actually opens it, never on the initial bundle.
//
//   2. Theme. Plotly's default look is heavy + scientific. We force
//      a tight palette (Foundry-ish): white background, light grid,
//      Foundry-blue accents. Light-mode only for Phase 4.5; dark-mode
//      passes the canvas through unchanged.
//
//   3. Graceful failure. If plotly.js isn't installed (npm not yet
//      run on the box) the dynamic import rejects; we render an
//      honest skeleton + retry hint instead of a white screen.
//
// Consumer API is intentionally narrow — pass `data` + `layout` +
// `style` and that's it. If we ever need event handlers we add them
// here, not on every chart.

import React from 'react';
import dynamic from 'next/dynamic';

// ─────────────────────────────────────────────────────────────────
// Lazy import. The `loading` callback is the skeleton displayed
// while plotly downloads on first interaction; `ssr: false` keeps
// the server bundle free of plotly's window-only globals.
// ─────────────────────────────────────────────────────────────────

const Plot = dynamic(
  () => import('react-plotly.js').then((mod) => mod.default).catch(() => PlotlyMissingFallback),
  {
    ssr: false,
    loading: () => <PlotSkeleton message="Loading chart engine…" />,
  },
);

// ─────────────────────────────────────────────────────────────────
// Public component
// ─────────────────────────────────────────────────────────────────

export interface PlotShellProps {
  /** Plotly traces. Each chart component shapes its own data array. */
  data: unknown[];
  /** Plotly layout overrides. We merge with our Foundry defaults. */
  layout?: Record<string, unknown>;
  /** Plotly config overrides. We default to a minimal mode bar. */
  config?: Record<string, unknown>;
  /** Wrapper style — usually `{ width: '100%', height: 320 }`. */
  style?: React.CSSProperties;
  /** Accessibility label for screen readers. */
  ariaLabel?: string;
}

const DEFAULT_LAYOUT: Record<string, unknown> = {
  paper_bgcolor: 'transparent',
  plot_bgcolor: 'transparent',
  margin: { l: 60, r: 24, t: 16, b: 40 },
  font: { family: 'Inter, system-ui, sans-serif', size: 12, color: '#1c2127' },
  xaxis: { gridcolor: 'rgba(127, 127, 127, 0.12)', zerolinecolor: 'rgba(127, 127, 127, 0.18)' },
  yaxis: { gridcolor: 'rgba(127, 127, 127, 0.12)', zerolinecolor: 'rgba(127, 127, 127, 0.18)' },
  showlegend: false,
  hoverlabel: { bgcolor: '#1c2127', font: { color: '#fff', size: 12 } },
};

const DEFAULT_CONFIG: Record<string, unknown> = {
  responsive: true,
  displaylogo: false,
  // Keep the mode bar — Foundry shows it. Drop the spammy lasso/select tools.
  modeBarButtonsToRemove: ['lasso2d', 'select2d', 'toggleSpikelines'],
};

export default function PlotShell({
  data, layout, config, style, ariaLabel,
}: PlotShellProps) {
  const mergedLayout = React.useMemo(
    () => ({ ...DEFAULT_LAYOUT, ...(layout ?? {}) }),
    [layout],
  );
  const mergedConfig = React.useMemo(
    () => ({ ...DEFAULT_CONFIG, ...(config ?? {}) }),
    [config],
  );
  const mergedStyle = React.useMemo<React.CSSProperties>(
    () => ({ width: '100%', height: 320, ...(style ?? {}) }),
    [style],
  );

  // Cast: PlotShell intentionally types `data`/`layout`/`config` as
  // unknown so callers don't have to import plotly's heavy `Data`/
  // `Layout` types just to pass a literal. The runtime contract is
  // identical — plotly validates the shapes itself and renders
  // partially-invalid traces gracefully.
  const PlotComponent = Plot as unknown as React.ComponentType<{
    data: unknown;
    layout?: unknown;
    config?: unknown;
    style?: React.CSSProperties;
    useResizeHandler?: boolean;
  }>;

  return (
    <div role="img" aria-label={ariaLabel ?? 'chart'} style={mergedStyle}>
      <PlotComponent
        data={data}
        layout={mergedLayout}
        config={mergedConfig}
        style={{ width: '100%', height: '100%' }}
        useResizeHandler
      />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// Fallbacks — exported for storybook + tests
// ─────────────────────────────────────────────────────────────────

export function PlotSkeleton({ message }: { message?: string }) {
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        minHeight: 220,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'repeating-linear-gradient(45deg, #f6f7f9, #f6f7f9 6px, #eff1f3 6px, #eff1f3 12px)',
        borderRadius: 4,
        color: '#5c7080',
        fontSize: 13,
      }}
    >
      {message ?? 'Loading…'}
    </div>
  );
}

/**
 * Rendered when the dynamic import rejects (typically because
 * `npm install` hasn't pulled plotly.js in yet). Honest copy: tells
 * the user the chart engine isn't here, rather than a blank box.
 */
function PlotlyMissingFallback() {
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        minHeight: 220,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'column',
        gap: 8,
        background: '#fffbe6',
        border: '1px dashed #f59e0b',
        borderRadius: 4,
        padding: 24,
        textAlign: 'center',
        fontSize: 12,
        color: '#5c7080',
      }}
    >
      <strong style={{ color: '#1c2127' }}>Chart engine not available</strong>
      <span>Run <code style={{ background: '#fff', padding: '2px 6px', borderRadius: 3 }}>npm install</code> to pull in <code>react-plotly.js</code>.</span>
    </div>
  );
}
