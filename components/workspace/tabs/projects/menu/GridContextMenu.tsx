// components/workspace/tabs/projects/GridContextMenu.tsx
/**
 * Grid Context Menu — Read-only power actions for dataset grid
 *
 * Row menu:   View cell content, View full row, Copy cell, Copy row JSON
 * Column menu: Sort asc/desc, Freeze, Expand column, Copy column name, Copy all values
 */

'use client';

import React, { useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import styles from './GridContextMenu.module.css';

// ============================================================================
// TYPES
// ============================================================================

export type RowMenuAction =
  | 'view-cell'
  | 'view-row'
  | 'copy-cell'
  | 'copy-row-json';

export type ColumnMenuAction =
  | 'sort-asc'
  | 'sort-desc'
  | 'sort-clear'
  | 'freeze'
  | 'unfreeze'
  | 'expand-column'
  | 'copy-col-name'
  | 'copy-col-values';

export interface RowMenuContext {
  kind: 'row';
  x: number;
  y: number;
  rowIndex: number;
  columnKey: string;
  cellValue: any;
  row: Record<string, any>;
}

export interface ColumnMenuContext {
  kind: 'column';
  x: number;
  y: number;
  columnKey: string;
  columnName: string;
  columnType: string;
  isFrozen: boolean;
  currentSort: 'asc' | 'desc' | null;
}

export type MenuContext = RowMenuContext | ColumnMenuContext;

interface GridContextMenuProps {
  context: MenuContext;
  onAction: (action: RowMenuAction | ColumnMenuAction) => void;
  onClose: () => void;
}

interface MenuItem { id: string; label: string; icon: React.ReactNode; active?: boolean; separator?: false; }
interface MenuSeparator { separator: true; id: string; }
type MenuEntry = MenuItem | MenuSeparator;

// ── Icons ──

const I = {
  eye: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M1 8s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5z" /><circle cx="8" cy="8" r="2" /></svg>,
  row: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="5.5" width="12" height="5" rx="1" /><path d="M2 3h12M2 13h12" strokeOpacity="0.25" /></svg>,
  copy: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="5" y="5" width="8" height="8" rx="1" /><path d="M3 11V3a1 1 0 011-1h8" /></svg>,
  json: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M4 2C3 2 2 3 2 4v2c0 1-1 1.5-1 2s1 1 1 2v2c0 1 1 2 2 2" /><path d="M12 2c1 0 2 1 2 2v2c0 1 1 1.5 1 2s-1 1-1 2v2c0 1-1 2-2 2" /></svg>,
  sortUp: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M8 12V4M5 7l3-3 3 3" /></svg>,
  sortDn: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M8 4v8M5 9l3 3 3-3" /></svg>,
  sortX: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M4 4l8 8M12 4l-8 8" /></svg>,
  freeze: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="2" y="2" width="12" height="12" rx="2" /><path d="M6 2v12" strokeWidth="2" strokeOpacity="0.5" /></svg>,
  expand: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M6 2h-2a2 2 0 00-2 2v2M14 6V4a2 2 0 00-2-2h-2M6 14H4a2 2 0 01-2-2v-2M14 10v2a2 2 0 01-2 2h-2" /></svg>,
  col: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="5" y="2" width="6" height="12" rx="1" /></svg>,
};

// ============================================================================
// COMPONENT
// ============================================================================

export default function GridContextMenu({ context, onAction, onClose }: GridContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const onClick = (e: MouseEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) onClose(); };
    const onScroll = () => onClose();
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick, true);
    document.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClick, true);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, [onClose]);

  useEffect(() => {
    if (!menuRef.current) return;
    const r = menuRef.current.getBoundingClientRect();
    if (r.right > window.innerWidth) menuRef.current.style.left = `${context.x - r.width}px`;
    if (r.bottom > window.innerHeight) menuRef.current.style.top = `${context.y - r.height}px`;
  }, [context.x, context.y]);

  const entries: MenuEntry[] = useMemo(() => {
    if (context.kind === 'row') {
      return [
        { id: 'view-cell', label: 'View cell content', icon: I.eye },
        { id: 'view-row', label: 'View full row', icon: I.row },
        { separator: true, id: 's1' },
        { id: 'copy-cell', label: 'Copy cell value', icon: I.copy },
        { id: 'copy-row-json', label: 'Copy row as JSON', icon: I.json },
      ];
    }
    const items: MenuEntry[] = [
      { id: 'sort-asc', label: 'Sort ascending', icon: I.sortUp, active: context.currentSort === 'asc' },
      { id: 'sort-desc', label: 'Sort descending', icon: I.sortDn, active: context.currentSort === 'desc' },
    ];
    if (context.currentSort) items.push({ id: 'sort-clear', label: 'Clear sort', icon: I.sortX });
    items.push(
      { separator: true, id: 's1' },
      { id: context.isFrozen ? 'unfreeze' : 'freeze', label: context.isFrozen ? 'Unfreeze column' : 'Freeze column', icon: I.freeze },
      { id: 'expand-column', label: 'Expand column', icon: I.expand },
      { separator: true, id: 's2' },
      { id: 'copy-col-name', label: 'Copy column name', icon: I.copy },
      { id: 'copy-col-values', label: 'Copy all values', icon: I.col },
    );
    return items;
  }, [context]);

  const fire = useCallback((id: string) => { onAction(id as any); onClose(); }, [onAction, onClose]);

  return createPortal(
    <div ref={menuRef} className={styles.gcmMenu} style={{ left: context.x, top: context.y }}>
      <div className={styles.gcmHeader}>
        {context.kind === 'row' ? `Row ${(context as RowMenuContext).rowIndex}` : (context as ColumnMenuContext).columnName}
        {context.kind === 'column' && <span className={styles.gcmHeaderType}>{(context as ColumnMenuContext).columnType}</span>}
      </div>
      {entries.map(e =>
        'separator' in e && e.separator
          ? <div key={e.id} className={styles.gcmSeparator} />
          : <button key={e.id} className={`${styles.gcmItem} ${'active' in e && e.active ? styles.gcmItemActive : ''}`} onClick={() => fire(e.id)}>
              <span className={styles.gcmItemIcon}>{(e as MenuItem).icon}</span>
              <span className={styles.gcmItemLabel}>{(e as MenuItem).label}</span>
              {'active' in e && e.active && <span className={styles.gcmItemCheck}>✓</span>}
            </button>
      )}
    </div>,
    document.body
  );
}
