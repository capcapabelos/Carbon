// components/workspace/tabs/map/MapShapeModifyBar.tsx
// ═══════════════════════════════════════════════════════════════════
// Modify sub-bar — opened from the shape action bar's "Modify". Replaces the
// action bar in place (Done returns to it; Escape too). Edit points (default)
// and Transform are live; Buffer is the next iteration.
//
//   Edit points · Buffer · Transform · Done
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useEffect } from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import styles from './map.module.css';

interface Props {
  activeMode: 'edit' | 'transform' | 'buffer';
  bufferValue: string;
  bufferUnit: 'km' | 'm';
  onBufferValue: (v: string) => void;
  onBufferUnit: (u: 'km' | 'm') => void;
  onEditPoints: () => void;
  onBuffer: () => void;
  onTransform: () => void;
  onDone: () => void;
}

export default function MapShapeModifyBar({
  activeMode, bufferValue, bufferUnit, onBufferValue, onBufferUnit,
  onEditPoints, onBuffer, onTransform, onDone,
}: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (e.key === 'Escape') { e.preventDefault(); onDone(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onDone]);

  const modeBtn = (icon: string, label: string, onClick: () => void, active: boolean) => (
    <button
      type="button"
      className={`${styles.toolBtnLabeled} ${active ? styles.toolActive : ''}`}
      onClick={onClick}
    >
      {renderIconByName(icon, 16)}
      <span>{label}</span>
    </button>
  );

  return (
    <div className={`${styles.drawBar} ${styles.drawBarActions}`} role="toolbar" aria-label="Modify shape">
      {modeBtn('polygon-filter', 'Edit points', onEditPoints, activeMode === 'edit')}

      <div className={styles.bufferWrap}>
        {modeBtn('zoom-to-fit', 'Buffer', onBuffer, activeMode === 'buffer')}
        {activeMode === 'buffer' && (
          <div className={styles.bufferPopup}>
            <span className={styles.bufferLabel}>Buffer shape by</span>
            <input
              className={styles.bufferInput}
              type="number"
              inputMode="decimal"
              value={bufferValue}
              placeholder="0"
              autoFocus
              onChange={(e) => onBufferValue(e.target.value)}
            />
            <select className={styles.bufferUnit} value={bufferUnit} onChange={(e) => onBufferUnit(e.target.value as 'km' | 'm')}>
              <option value="km">km</option>
              <option value="m">m</option>
            </select>
          </div>
        )}
      </div>

      {modeBtn('widget', 'Transform', onTransform, activeMode === 'transform')}

      <div className={styles.toolSep} />
      <button type="button" className={styles.drawCancel} onClick={onDone}>
        Done
      </button>
    </div>
  );
}
