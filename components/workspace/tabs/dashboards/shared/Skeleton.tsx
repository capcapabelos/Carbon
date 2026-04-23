// components/workspace/tabs/dashboards/shared/Skeleton.tsx
/**
 * Dashboard skeletons — shared loading placeholders.
 *
 * Five variants tuned to the shapes actually used across the builder:
 *   card     — dashboard listing card
 *   chart    — generic widget loading (bars + line combined)
 *   kpi      — big number + delta + label
 *   table    — header + row shimmer
 *   line     — single inline line shimmer (list items, sidebar entries)
 *
 * All variants use --ws-* tokens and a single shared `shimmer` keyframe
 * injected once at module scope.
 */

'use client';

import React from 'react';

type Variant = 'card' | 'chart' | 'kpi' | 'table' | 'line';

interface Props {
  variant: Variant;
  /** Number of repeat rows for `line` and `table`. Default 1 and 6. */
  count?: number;
  /** Accessibility label. Defaults to "Loading…". */
  ariaLabel?: string;
  style?: React.CSSProperties;
}

export default function Skeleton({ variant, count, ariaLabel = 'Loading…', style }: Props) {
  return (
    <div role="status" aria-label={ariaLabel} aria-live="polite" style={{ width: '100%', height: '100%', ...style }}>
      <style>{SHIMMER_KEYFRAMES}</style>
      {variant === 'card' && <CardSkeleton />}
      {variant === 'chart' && <ChartSkeleton />}
      {variant === 'kpi' && <KpiSkeleton />}
      {variant === 'table' && <TableSkeleton rows={count ?? 6} />}
      {variant === 'line' && <LineSkeleton count={count ?? 1} />}
    </div>
  );
}

// ============================================================================
// SHIMMER PRIMITIVE
// ============================================================================

const SHIMMER_KEYFRAMES = `
@keyframes dashSkeletonShimmer {
  0%   { background-position: -200% 0; }
  100% { background-position:  200% 0; }
}`;

const shimmerBase: React.CSSProperties = {
  background: 'linear-gradient(90deg, var(--ws-bg-subtle) 0%, var(--ws-bg-hover) 50%, var(--ws-bg-subtle) 100%)',
  backgroundSize: '200% 100%',
  animation: 'dashSkeletonShimmer 1.4s ease-in-out infinite',
  borderRadius: 'var(--ws-radius-sm)',
};

function Bar({ width, height, style }: { width: string | number; height: string | number; style?: React.CSSProperties }) {
  return <div style={{ ...shimmerBase, width, height, ...style }} />;
}

// ============================================================================
// VARIANTS
// ============================================================================

function CardSkeleton() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 14 }}>
      <Bar width="100%" height={120} style={{ borderRadius: 'var(--ws-radius-md)', marginBottom: 4 }} />
      <Bar width="60%" height={14} />
      <Bar width="80%" height={10} style={{ opacity: 0.7 }} />
      <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
        <Bar width={50} height={16} style={{ borderRadius: 'var(--ws-radius-sm)' }} />
        <Bar width={70} height={16} style={{ borderRadius: 'var(--ws-radius-sm)' }} />
      </div>
    </div>
  );
}

function ChartSkeleton() {
  const barHeights = [55, 75, 40, 85, 62, 48, 72];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, height: '100%', padding: 12, boxSizing: 'border-box' }}>
      <Bar width="40%" height={10} />
      <div style={{ flex: 1, display: 'flex', alignItems: 'flex-end', gap: 6, minHeight: 60 }}>
        {barHeights.map((h, i) => (
          <div key={i} style={{ ...shimmerBase, flex: 1, height: `${h}%`, borderRadius: '3px 3px 0 0' }} />
        ))}
      </div>
    </div>
  );
}

function KpiSkeleton() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, height: '100%', padding: 16 }}>
      <Bar width={140} height={34} style={{ borderRadius: 'var(--ws-radius-md)' }} />
      <Bar width={60} height={12} style={{ opacity: 0.7 }} />
      <Bar width={90} height={9} style={{ opacity: 0.5 }} />
    </div>
  );
}

function TableSkeleton({ rows }: { rows: number }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 12, height: '100%' }}>
      <div style={{ display: 'flex', gap: 8 }}>
        <Bar width={30} height={10} style={{ opacity: 0.5 }} />
        <Bar width={80} height={10} style={{ opacity: 0.5 }} />
        <Bar width={60} height={10} style={{ opacity: 0.5 }} />
        <Bar width={50} height={10} style={{ opacity: 0.5 }} />
      </div>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} style={{ display: 'flex', gap: 8, opacity: 1 - i * 0.08 }}>
          <Bar width={30} height={12} />
          <Bar width={80} height={12} />
          <Bar width={60} height={12} />
          <Bar width={50} height={12} />
        </div>
      ))}
    </div>
  );
}

function LineSkeleton({ count }: { count: number }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {Array.from({ length: count }).map((_, i) => (
        <Bar key={i} width="100%" height={14} style={{ opacity: 1 - i * 0.15 }} />
      ))}
    </div>
  );
}
