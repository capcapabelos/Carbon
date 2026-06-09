// components/workspace/tabs/modelmanager/objecttype/objectTypeStatus.tsx
// ═══════════════════════════════════════════════════════════════════
// Canonical object-type lifecycle status — single source of truth.
//
// Every surface that renders an object type (cards, dropdown rows, list
// cells, pickers) shows its status with <ObjectTypeStatusIcon/>: an
// ultra-sober colored Blueprint glyph + tooltip, no pill/label. The
// labeled pill (<StatusBadge/>) is reserved for the detail status control.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React from 'react';
import { renderIconByName } from './IconColorPicker';
import DarkTooltip from '../../../shared/DarkTooltip';

export interface StatusDef {
  value: string;
  label: string;
  color: string;
  bg: string;
  iconName: string;
  desc: string;
}

export const STATUS_DEFS: StatusDef[] = [
  {
    value: 'promoted', label: 'Promoted', color: '#6366f1', bg: 'rgba(99,102,241,0.12)', iconName: 'endorsed',
    desc: "If an object type is stable, can be relied on for user-facing workflows, and your organization encourages its adoption. 'Promoted' status can only be applied by Ontology Owners of this ontology. Once an object type is 'Promoted', it must be deprecated before it can be permanently deleted.",
  },
  {
    value: 'active', label: 'Active', color: '#1a7f37', bg: 'rgba(26,127,55,0.10)', iconName: 'tick-circle',
    desc: "If an object type is stable and can be relied on for user-facing workflows. Once an object type is 'Active', it must be deprecated before it can be permanently deleted.",
  },
  {
    value: 'experimental', label: 'Experimental', color: '#d97706', bg: 'rgba(217,119,6,0.12)', iconName: 'lab-test',
    desc: 'For an object type that is in development and subject to change.',
  },
  {
    value: 'example', label: 'Example', color: '#d97706', bg: 'rgba(217,119,6,0.12)', iconName: 'book',
    desc: 'For an object type that has been installed as an example for educational purposes.',
  },
  {
    value: 'deprecated', label: 'Deprecated', color: '#8a1c24', bg: 'rgba(138,28,36,0.10)', iconName: 'history',
    desc: 'If an object type should no longer be used, and may be deleted in the future.',
  },
];

export const findStatusDef = (v: string): StatusDef => {
  const direct = STATUS_DEFS.find(d => d.value === v);
  if (direct) return direct;
  // Legacy values: 'archived' soft-delete reads as deprecated; the old
  // 'draft' state was the precursor of 'experimental'.
  if (v === 'archived') return STATUS_DEFS.find(d => d.value === 'deprecated')!;
  if (v === 'draft') return STATUS_DEFS.find(d => d.value === 'experimental')!;
  return STATUS_DEFS.find(d => d.value === 'active')!;
};

// Labeled pill (icon + label) — for the detail status control.
export function StatusBadge({ def }: { def: StatusDef }) {
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 5, padding: '2px 7px', borderRadius: 3,
      background: def.bg, color: def.color, fontSize: 12, fontWeight: 600,
    }}>
      <span style={{ display: 'inline-flex', color: def.color }}>{renderIconByName(def.iconName, 12, def.color)}</span>
      {def.label}
    </span>
  );
}

// Ultra-sober status glyph — just the colored icon + the regulation dark
// tooltip. The canonical way to associate an object type with its lifecycle
// state anywhere it is displayed, without the visual weight of a pill.
// Active is the implicit default and renders NOTHING (no green tick) — only
// experimental / example / deprecated carry a glyph, keeping dense surfaces
// uncluttered.
export function ObjectTypeStatusIcon({
  status,
  size = 13,
  style,
}: {
  status?: string | null;
  size?: number;
  style?: React.CSSProperties;
}) {
  const def = findStatusDef(status || 'active');
  if (def.value === 'active') return null;
  return (
    <DarkTooltip
      label={def.label}
      style={{ justifyContent: 'center', color: def.color, lineHeight: 0, flexShrink: 0, ...style }}
    >
      {renderIconByName(def.iconName, size, def.color)}
    </DarkTooltip>
  );
}
