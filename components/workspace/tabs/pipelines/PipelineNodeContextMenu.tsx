'use client';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
  /** Hovering the item opens a flyout to its right rendering this
   *  content (e.g. the legend color list for "Color nodes"). Implies
   *  `submenu` styling and suppresses the item's own click action. */
  renderSubmenu?: () => React.ReactNode;
  /** Override the flyout width (px) for this item's `renderSubmenu`.
   *  Defaults to 214 — the Paste panel needs more room. */
  flyoutWidth?: number;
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
  const submenuRef = useRef<HTMLDivElement>(null);
  // Which item's flyout is open + the anchor rect to position it against.
  const [submenu, setSubmenu] = useState<{ id: string; rect: DOMRect } | null>(null);
  useEffect(() => { if (!open) setSubmenu(null); }, [open]);

  // Escape closes always. Outside clicks: when `backdrop` is on, the overlay
  // below handles (and swallows) them; otherwise fall back to a document
  // mousedown listener. The portaled flyout counts as "inside" so clicking
  // a color row doesn't dismiss the menu before its onClick fires.
  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || submenuRef.current?.contains(t)) return;
      onClose();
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

  // Menu corner anchors at the cursor; flip left/up when it would overflow so
  // it never ends up clipped or hidden off-screen.
  const [coords, setCoords] = useState(position);
  useLayoutEffect(() => {
    if (!open || !menuRef.current || typeof window === 'undefined') return;
    const W = menuRef.current.offsetWidth;
    const H = menuRef.current.offsetHeight;
    const m = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let x = position.x;
    if (x + W + m > vw) x = position.x - W >= m ? position.x - W : Math.max(m, vw - W - m);
    // Prefer opening upward (bottom corner at the cursor); fall back to
    // downward, then clamp inside the viewport.
    let y;
    if (position.y - H >= m) y = position.y - H;
    else if (position.y + H + m <= vh) y = position.y;
    else y = Math.max(m, vh - H - m);
    setCoords({ x, y });
  }, [open, position.x, position.y, items.length]);

  // While open, swallow wheel events outside the menu so the canvas beneath
  // neither scrolls nor zooms.
  useEffect(() => {
    if (!open) return;
    const block = (e: WheelEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || submenuRef.current?.contains(t)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('wheel', block, { passive: false, capture: true });
    return () => window.removeEventListener('wheel', block, { capture: true } as EventListenerOptions);
  }, [open]);

  // Flyout geometry — anchored to the hovered item's right edge, flipped
  // left when it would overflow the viewport.
  const activeSubmenu = submenu ? items.find((i) => i.id === submenu.id) ?? null : null;
  const FLYOUT_W = activeSubmenu?.flyoutWidth ?? 214;
  let flyoutLeft = 0, flyoutTop = 0;
  if (submenu && typeof window !== 'undefined') {
    const r = submenu.rect;
    flyoutLeft = r.right + 4 + FLYOUT_W > window.innerWidth ? Math.max(8, r.left - FLYOUT_W - 4) : r.right + 4;
    flyoutTop = Math.max(8, Math.min(r.top - 5, window.innerHeight - 320));
  }

  // Render the menu + backdrop through a portal to <body> so the
  // fixed-position menu escapes any ancestor stacking context (the
  // canvas shell / top bar create their own) and always pops ABOVE
  // the shell. Positioning math is unchanged — the menu is
  // position:fixed with viewport coordinates.
  if (typeof document === 'undefined') return null;

  return createPortal(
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
          style={{ left: coords.x, top: coords.y }}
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
                onMouseEnter={(e) => {
                  if (item.renderSubmenu && !item.disabled) {
                    setSubmenu({ id: item.id, rect: e.currentTarget.getBoundingClientRect() });
                  } else {
                    setSubmenu(null);
                  }
                }}
                onClick={() => {
                  if (item.disabled || item.renderSubmenu) return;
                  onAction(item.id);
                }}
                role="menuitem"
              >
                <span className={styles.itemContent}>
                  <span className={styles.icon}>
                    {item.iconName
                      ? renderIconByName(item.iconName, 16, 'currentColor')
                      : Icon ? <Icon size={16} /> : null}
                  </span>
                  <span className={styles.label}>{item.label}</span>
                  {item.badge && <span className={styles.badge}>{item.badge}</span>}
                </span>
                {item.shortcut && <span className={styles.shortcut}>{item.shortcut}</span>}
                {(item.submenu || item.renderSubmenu) && <ChevronRight size={14} className={styles.submenuArrow} />}
              </button>
            );
          })}
        </motion.div>
      )}
      </AnimatePresence>
      {open && submenu && activeSubmenu?.renderSubmenu && typeof document !== 'undefined' && createPortal(
        <div ref={submenuRef} className={styles.flyout} style={{ left: flyoutLeft, top: flyoutTop, width: FLYOUT_W }}>
          {activeSubmenu.renderSubmenu()}
        </div>,
        document.body,
      )}
    </>,
    document.body,
  );
}
