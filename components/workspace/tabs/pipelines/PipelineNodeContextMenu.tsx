'use client';

import React, { useEffect, useMemo, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronRight, type LucideIcon } from 'lucide-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import styles from './pipelineNodeContextMenu.module.css';

export interface PipelineContextMenuItem {
  id: string;
  label: string;
  icon?: LucideIcon;
  /** Blueprint icon name (renderIconByName) — takes precedence over `icon`. */
  iconName?: string;
  shortcut?: string;
  /** Soft pill rendered after the label (e.g. "Beta"). */
  badge?: string;
  /** Trailing chevron marking a nested submenu. */
  submenu?: boolean;
  danger?: boolean;
  disabled?: boolean;
  divider?: boolean;
}

interface Props {
  open: boolean;
  position: { x: number; y: number };
  items: PipelineContextMenuItem[];
  onAction: (itemId: string) => void;
  onClose: () => void;
  /** Square corners (drops the rounded radius on the menu + items). */
  square?: boolean;
  /** Render a transparent overlay that consumes the dismissing click so it
   *  never leaks to the canvas underneath. For anchored dropdowns (File/Help)
   *  — the right-click node menu leaves this off to keep reposition-on-click. */
  backdrop?: boolean;
}

export default function PipelineNodeContextMenu({ open, position, items, onAction, onClose, square = false, backdrop = false }: Props) {
  const menuRef = useRef<HTMLDivElement>(null);

  // Escape closes always. Outside clicks: when `backdrop` is on, the overlay
  // below handles (and swallows) them; otherwise fall back to a document
  // mousedown listener.
  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const t = backdrop ? null : setTimeout(() => document.addEventListener('mousedown', onMouseDown), 0);
    document.addEventListener('keydown', onKey);
    return () => {
      if (t) clearTimeout(t);
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose, backdrop]);

  // Keep the menu inside the viewport.
  const adjusted = useMemo(() => {
    if (typeof window === 'undefined') return position;
    const W = 220;
    const H = items.length * 36 + 16;
    let x = position.x;
    let y = position.y;
    if (x + W > window.innerWidth) x = window.innerWidth - W - 10;
    if (y + H > window.innerHeight) y = window.innerHeight - H - 10;
    return { x, y };
  }, [position, items.length]);

  return (
    <>
      {backdrop && open && items.length > 0 && (
        <div
          className={styles.backdrop}
          onMouseDown={(e) => e.preventDefault()}
          onClick={onClose}
          onContextMenu={(e) => { e.preventDefault(); onClose(); }}
        />
      )}
      <AnimatePresence>
      {open && items.length > 0 && (
        <motion.div
          ref={menuRef}
          className={`${styles.menu}${square ? ` ${styles.square}` : ''}`}
          style={{ left: adjusted.x, top: adjusted.y }}
          initial={{ opacity: 0, scale: 0.95, y: -5 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: -5 }}
          transition={{ duration: 0.15 }}
          role="menu"
        >
          {items.map((item, i) => {
            if (item.divider) {
              return <div key={`divider-${i}`} className={styles.divider} />;
            }
            const Icon = item.icon;
            const cls = [
              styles.item,
              item.disabled ? styles.disabled : '',
              item.danger ? styles.danger : '',
            ].filter(Boolean).join(' ');
            return (
              <button
                key={item.id}
                type="button"
                className={cls}
                disabled={item.disabled}
                onClick={() => {
                  if (item.disabled) return;
                  onAction(item.id);
                }}
                role="menuitem"
              >
                <span className={styles.itemContent}>
                  {item.iconName
                    ? <span className={styles.icon}>{renderIconByName(item.iconName, 16, 'currentColor')}</span>
                    : Icon && <Icon size={16} className={styles.icon} />}
                  <span className={styles.label}>{item.label}</span>
                  {item.badge && <span className={styles.badge}>{item.badge}</span>}
                </span>
                {item.shortcut && <span className={styles.shortcut}>{item.shortcut}</span>}
                {item.submenu && <ChevronRight size={14} className={styles.submenuArrow} />}
              </button>
            );
          })}
        </motion.div>
      )}
      </AnimatePresence>
    </>
  );
}
