// components/workspace/tabs/map/MapShapeMenu.tsx
// ═══════════════════════════════════════════════════════════════════
// Shape switcher dropdown for the draw toolbar. Lists every marker tool
// (SHAPES registry) with its glyph, name and description; a check marks the
// armed one. Opened from the "Polygon ▾" chip in MapDrawToolbar.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React from 'react';
import styles from './map.module.css';
import { SHAPES, shapeGlyph, type ShapeKind } from './shapes';

interface Props {
  activeKind: ShapeKind;
  onPick: (kind: ShapeKind) => void;
}

export default function MapShapeMenu({ activeKind, onPick }: Props) {
  return (
    <div className={styles.shapeMenu} role="menu">
      {SHAPES.map((s) => (
        <button
          key={s.kind}
          type="button"
          role="menuitemradio"
          aria-checked={s.kind === activeKind}
          className={styles.shapeRow}
          onClick={() => onPick(s.kind)}
        >
          <span className={styles.shapeRowIcon}>{shapeGlyph(s.kind, 17)}</span>
          <span className={styles.shapeRowText}>
            <span className={styles.shapeRowName}>{s.label}</span>
            <span className={styles.shapeRowDesc}>{s.description}</span>
          </span>
          {s.kind === activeKind && (
            <svg
              className={styles.shapeRowCheck}
              width="15"
              height="15"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M3.5 8.5 L6.5 11.5 L12.5 4.5" />
            </svg>
          )}
        </button>
      ))}
    </div>
  );
}
