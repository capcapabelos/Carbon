import React from 'react';

// ═══════════════════════════════════════════════════════════════════
// previewCell — the ONE empty-cell treatment shared by every artifact
// preview grid (dataset, manual table, transform, split, join, media
// set, output). An empty / missing value renders as an explicit italic
// "null" (Foundry convention) — never a blank cell, an empty cell IS
// null. Centralised so the look is identical across all artifact kinds;
// change it here and every preview follows.
// ═══════════════════════════════════════════════════════════════════

const NULL_STYLE: React.CSSProperties = { fontStyle: 'italic', color: 'var(--ws-text-tertiary)' };

export function renderPreviewCell(v: unknown): React.ReactNode {
  if (v === null || v === undefined || v === '') return <span style={NULL_STYLE}>null</span>;
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}
