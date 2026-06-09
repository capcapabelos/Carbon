// components/workspace/tabs/map/MapDrawToolbar.tsx
// ═══════════════════════════════════════════════════════════════════
// Floating bar shown at the top of the Map app while a draw tool is armed:
//   [ shape ▾ ]  ·  instruction  ·  Cancel
// The shape chip opens MapShapeMenu to switch marker tool; the instruction
// and label come from the SHAPES registry for the active kind. Cancel exits
// (Escape does the same, wired in MapDrawLayer).
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useEffect, useRef, useState } from 'react';
import styles from './map.module.css';
import { shapeGlyph, shapeDef, type ShapeKind } from './shapes';
import MapShapeMenu from './MapShapeMenu';

interface Props {
  activeKind: ShapeKind;
  onPickShape: (kind: ShapeKind) => void;
  onCancel: () => void;
}

export default function MapDrawToolbar({ activeKind, onPickShape, onCancel }: Props) {
  const def = shapeDef(activeKind);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  const pick = (kind: ShapeKind) => { setOpen(false); onPickShape(kind); };

  return (
    <div className={styles.drawBar} role="toolbar" aria-label={`${def.label} tool`}>
      <div className={styles.drawShapeWrap} ref={wrapRef}>
        <button
          type="button"
          className={styles.drawShape}
          onClick={() => setOpen((o) => !o)}
          aria-haspopup="menu"
          aria-expanded={open}
        >
          {shapeGlyph(activeKind, 15, '#ffffff')}
          <span>{def.label}</span>
          <svg width="11" height="11" viewBox="0 0 16 16" aria-hidden="true" style={{ opacity: 0.9 }}>
            <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        {open && <MapShapeMenu activeKind={activeKind} onPick={pick} />}
      </div>
      <span className={styles.drawHint}>{def.hint}</span>
      <button type="button" className={styles.drawCancel} onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}
