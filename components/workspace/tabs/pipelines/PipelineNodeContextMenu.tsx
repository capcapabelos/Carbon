'use client';

import React, { useEffect, useMemo, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import type { LucideIcon } from 'lucide-react';
import styles from './pipelineNodeContextMenu.module.css';

export interface PipelineContextMenuItem {
  id: string;
  label: string;
  icon?: LucideIcon;
  shortcut?: string;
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
}

export default function PipelineNodeContextMenu({ open, position, items, onAction, onClose }: Props) {
  const menuRef = useRef<HTMLDivElement>(null);

  // Click-outside / Escape close.
  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const t = setTimeout(() => document.addEventListener('mousedown', onMouseDown), 0);
    document.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(t);
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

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
    <AnimatePresence>
      {open && items.length > 0 && (
        <motion.div
          ref={menuRef}
          className={styles.menu}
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
                  {Icon && <Icon size={16} className={styles.icon} />}
                  <span className={styles.label}>{item.label}</span>
                </span>
                {item.shortcut && <span className={styles.shortcut}>{item.shortcut}</span>}
              </button>
            );
          })}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
