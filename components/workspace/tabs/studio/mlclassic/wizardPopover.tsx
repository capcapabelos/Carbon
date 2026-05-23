'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * Portal-based popover anchored to a trigger element.
 *
 * Renders its children into document.body with `position: fixed`, so
 * the menu always escapes ancestor `overflow: hidden` / `overflow: auto`
 * clipping (nested cards, scroll containers, etc.).
 *
 * Closes on:
 *  - outside mouse click
 *  - window resize
 *  - scroll on any ancestor that isn't the menu itself
 */
export function PopoverMenu({
  triggerRef,
  open,
  onClose,
  children,
  className,
  offset = 4,
  align = 'left',
  minWidth,
}: {
  triggerRef: React.RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  className?: string;
  offset?: number;
  /** Align menu's `left` edge to trigger (default) or its `right` edge. */
  align?: 'left' | 'right';
  /** When set, menu uses `min-width = max(trigger, minWidth)` and lets its
   *  content grow. Otherwise menu width matches the trigger exactly. Use
   *  this for narrow triggers whose option labels need more room. */
  minWidth?: number;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    width: number;
    placement: 'top' | 'bottom';
  } | null>(null);

  // Position when opening / on trigger size changes. Auto-flips upward when
  // there isn't enough room below the trigger (and there's more room above).
  // Uses ESTIMATED_MENU_H as an upper bound so we don't need to render twice.
  useEffect(() => {
    if (!open || !triggerRef.current) { setPos(null); return; }
    const r = triggerRef.current.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const ESTIMATED_MENU_H = 280; // covers max-height of selectMenu (240) + sticky filter
    const spaceBelow = viewportH - r.bottom - offset;
    const spaceAbove = r.top - offset;
    const flipUp = spaceBelow < ESTIMATED_MENU_H && spaceAbove > spaceBelow;
    if (flipUp) {
      setPos({
        bottom: viewportH - r.top + offset,
        left: r.left,
        width: r.width,
        placement: 'top',
      });
    } else {
      setPos({
        top: r.bottom + offset,
        left: r.left,
        width: r.width,
        placement: 'bottom',
      });
    }
  }, [open, triggerRef, offset]);

  // Outside click / resize / ancestor scroll → close.
  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      if (triggerRef.current?.contains(e.target as Node)) return;
      onClose();
    };
    const onScroll = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      onClose();
    };
    const onResize = () => onClose();
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open, onClose, triggerRef]);

  if (!open || !pos || typeof document === 'undefined') return null;

  const styleLeft = align === 'right'
    ? { left: undefined as unknown as number, right: window.innerWidth - (pos.left + pos.width) }
    : { left: pos.left };

  // minWidth mode: anchor minWidth = max(trigger, requested), let content grow.
  // Otherwise force width to match the trigger exactly.
  const widthStyle = minWidth != null
    ? { minWidth: Math.max(minWidth, pos.width) }
    : { width: pos.width };

  const vStyle = pos.placement === 'top'
    ? { bottom: pos.bottom }
    : { top: pos.top };

  return createPortal(
    <div
      ref={menuRef}
      className={className}
      style={{
        position: 'fixed',
        zIndex: 9999,
        ...vStyle,
        ...styleLeft,
        ...widthStyle,
      }}
    >
      {children}
    </div>,
    document.body,
  );
}
