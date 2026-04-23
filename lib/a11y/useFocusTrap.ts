// lib/a11y/useFocusTrap.ts
/**
 * Focus trap for modal-like surfaces.
 *
 * Captures Tab/Shift+Tab inside `ref.current` while `active` is true,
 * cycles focus between the first and last tabbable descendant, and
 * restores the previously focused element on unmount or deactivation.
 *
 * Usage:
 *   const ref = useRef<HTMLDivElement>(null);
 *   useFocusTrap(ref, isOpen);
 *   return <div ref={ref} role="dialog" aria-modal="true">…</div>;
 *
 * If `initialFocus` is set, focus lands on the first element matching
 * the selector when the trap activates; otherwise the first tabbable
 * descendant gets focus.
 */

import { useEffect, useRef } from 'react';

const TABBABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'textarea:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
].join(',');

export interface FocusTrapOptions {
  /** Selector for the element that should receive initial focus. */
  initialFocus?: string;
  /** Skip the initial autofocus step. Useful when the caller manages it. */
  skipInitialFocus?: boolean;
}

export function useFocusTrap<T extends HTMLElement>(
  containerRef: React.RefObject<T | null>,
  active: boolean,
  options: FocusTrapOptions = {},
): void {
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!active) return;

    const root = containerRef.current;
    if (!root) return;

    // Remember where focus was so we can restore on close.
    previousFocusRef.current = document.activeElement as HTMLElement | null;

    // Initial focus — respect an explicit selector, fall back to first tabbable.
    if (!options.skipInitialFocus) {
      const target = options.initialFocus
        ? root.querySelector<HTMLElement>(options.initialFocus)
        : root.querySelector<HTMLElement>(TABBABLE_SELECTOR);
      target?.focus();
    }

    const handleKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const tabbables = Array.from(root.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR))
        .filter(el => !el.hasAttribute('aria-hidden') && el.offsetParent !== null);
      if (tabbables.length === 0) { e.preventDefault(); return; }

      const first = tabbables[0];
      const last = tabbables[tabbables.length - 1];
      const activeEl = document.activeElement as HTMLElement | null;

      if (e.shiftKey && (activeEl === first || !root.contains(activeEl))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && activeEl === last) {
        e.preventDefault();
        first.focus();
      }
    };

    root.addEventListener('keydown', handleKey);
    return () => {
      root.removeEventListener('keydown', handleKey);
      // Restore focus to whoever had it before the trap activated.
      const previous = previousFocusRef.current;
      if (previous && typeof previous.focus === 'function' && document.contains(previous)) {
        previous.focus();
      }
    };
  }, [active, containerRef, options.initialFocus, options.skipInitialFocus]);
}
