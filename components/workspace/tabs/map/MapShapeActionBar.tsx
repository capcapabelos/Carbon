// components/workspace/tabs/map/MapShapeActionBar.tsx
// ═══════════════════════════════════════════════════════════════════
// Contextual bar shown when a drawn shape is selected — the 6 marker
// artifacts' common actions. Rendered IN PLACE OF the work toolbar (mutually
// exclusive with it), the same way the draw bar is. Escape / clicking the
// empty map deselects.
//
//   Select intersecting · Search within · Modify · Delete
//
// Select intersecting + Delete are live; Search within + Modify are the next
// iterations (disabled for now).
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useEffect } from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import styles from './map.module.css';
import { shapeDef, type ShapeKind } from './shapes';

interface Props {
  kind: ShapeKind;
  onSelectIntersecting: () => void;
  onSearchWithin: () => void;
  onModify: () => void;
  onDelete: () => void;
  onClose: () => void;
}

export default function MapShapeActionBar({
  kind,
  onSelectIntersecting,
  onSearchWithin,
  onModify,
  onDelete,
  onClose,
}: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const actions = [
    { icon: 'intersection', label: 'Select intersecting', onClick: onSelectIntersecting, enabled: true, danger: false },
    { icon: 'geosearch', label: 'Search within', onClick: onSearchWithin, enabled: false, danger: false },
    { icon: 'edit', label: 'Modify', onClick: onModify, enabled: true, danger: false },
    { icon: 'trash', label: 'Delete', onClick: onDelete, enabled: true, danger: true },
  ];

  return (
    <div className={`${styles.drawBar} ${styles.drawBarActions}`} role="toolbar" aria-label={`${shapeDef(kind).label} actions`}>
      {actions.map((a) => (
        <button
          key={a.label}
          type="button"
          className={`${styles.toolBtnLabeled} ${a.danger ? styles.actDanger : ''} ${a.enabled ? '' : styles.toolDisabled}`}
          title={a.enabled ? a.label : `${a.label} (coming soon)`}
          disabled={!a.enabled}
          onClick={a.enabled ? a.onClick : undefined}
        >
          {renderIconByName(a.icon, 16)}
          <span>{a.label}</span>
        </button>
      ))}
    </div>
  );
}
