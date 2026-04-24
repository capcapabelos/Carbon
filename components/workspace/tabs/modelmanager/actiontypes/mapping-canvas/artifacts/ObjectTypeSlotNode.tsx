// ═══════════════════════════════════════════════════════════════════
// ObjectTypeSlotNode.tsx — The OT anchor artifact
//
// A cube-icon node that represents the backing Object Type for this
// mapping.  Before the user picks an OT it shows a placeholder state;
// after selection it displays the OT name + colour + a small PK hint.
//
// The actual OT picker lives in the InspectorPanel — clicking the
// slot just selects it, and the right-hand inspector swaps to the
// picker UI.  This keeps configuration cleanly localised to the
// inspector and the canvas free of modal pop-ups.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import { Handle, Position, type NodeProps } from 'reactflow';
import s from './ObjectTypeSlotNode.module.css';
import type { OtSlotArtifactData } from '../types';

// ────────────────────────────────────────────────────────────────────
// Cube SVG
// ────────────────────────────────────────────────────────────────────

function CubeIcon({ color, size = 26 }: { color: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 2l9 5v10l-9 5-9-5V7l9-5z" />
      <path d="M3 7l9 5 9-5" />
      <path d="M12 12v10" />
    </svg>
  );
}

// ────────────────────────────────────────────────────────────────────
// Component
// ────────────────────────────────────────────────────────────────────

export default function ObjectTypeSlotNode({
  data,
  selected,
}: NodeProps<OtSlotArtifactData>) {
  const { selectedOt } = data;
  const hasOt = !!selectedOt;

  // Default cube colour = subtle grey when empty, user colour when set
  const cubeColor = hasOt
    ? (selectedOt!.color || '#2d72d2')
    : 'var(--ws-text-tertiary, #8b949e)';

  return (
    <div
      className={s.slot}
      data-state={hasOt ? 'filled' : 'empty'}
      data-selected={selected ? 'true' : 'false'}
    >
      {/* Source handle only — the OT is the anchor, others flow out of it */}
      <Handle type="source" position={Position.Right} className={s.handle} />

      <div
        className={s.cubeWrap}
        style={hasOt ? { background: `${selectedOt!.color || '#2d72d2'}14` } : undefined}
      >
        <CubeIcon color={cubeColor} size={28} />
      </div>

      <div className={s.body}>
        <div className={s.kind}>Object Type</div>
        <div className={s.label}>
          {hasOt ? selectedOt!.name : 'Pick Object Type'}
        </div>
        {hasOt ? (
          selectedOt!.primaryKeyColumn ? (
            <div className={s.hint}>PK · {selectedOt!.primaryKeyColumn}</div>
          ) : (
            <div className={s.hintMuted}>No primary key set</div>
          )
        ) : (
          <div className={s.hintMuted}>Click to select from workspace</div>
        )}
      </div>
    </div>
  );
}
