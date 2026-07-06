// components/workspace/shared/LineageIcon.tsx
// ═══════════════════════════════════════════════════════════════════
// Lineage app/artifact icon — the `data-lineage` glyph with chrome-silver
// nodes and the solitary right node in flat strong yellow. Per-part
// coloring (the icon is one subpath, so the right node is overlaid as an
// exact rounded-rect). Single source of truth: use this everywhere the
// Lineage / node-graph artifact icon appears.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useId } from 'react';

const LINEAGE_DL = "M1.067 0C.477 0 0 .478 0 1.067V3.2c0 .59.478 1.067 1.067 1.067h2.24a5.34 5.34 0 002.9 3.734 5.34 5.34 0 00-2.9 3.733h-2.24A1.065 1.065 0 000 12.8v2.133C0 15.523.478 16 1.067 16H6.4c.59 0 1.067-.478 1.067-1.067V12.8c0-.59-.478-1.067-1.067-1.067H4.401a4.27 4.27 0 013.92-3.194l.212-.006V9.6c0 .59.478 1.067 1.067 1.067h5.333c.59 0 1.067-.478 1.067-1.067V6.4c0-.59-.478-1.067-1.067-1.067H9.6c-.59 0-1.067.478-1.067 1.067v1.067a4.27 4.27 0 01-4.132-3.2H6.4c.59 0 1.067-.478 1.067-1.067V1.067C7.467.477 6.989 0 6.4 0z";

export default function LineageIcon({ size = 24 }: { size?: number }) {
  const gid = `lineageSilver-${useId().replace(/:/g, '')}`;
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden focusable="false">
      <defs>
        <linearGradient id={gid} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="16">
          <stop offset="0%" stopColor="#c4c4c4" />
          <stop offset="46%" stopColor="#787878" />
          <stop offset="56%" stopColor="#646464" />
          <stop offset="100%" stopColor="#a0a0a0" />
        </linearGradient>
      </defs>
      <path d={LINEAGE_DL} fill={`url(#${gid})`} fillRule="evenodd" />
      <rect x={8.533} y={5.333} width={7.467} height={5.334} rx={1.067} fill="#FFC400" />
    </svg>
  );
}
