// lib/a11y/useEscape.ts
/**
 * Bind an ESC-key handler while `active` is true.
 *
 * Registers on window (capture phase optional) so nested interactive
 * elements don't need to bubble their keydown. Automatic cleanup on
 * unmount or when `active` flips to false.
 *
 * Usage:
 *   useEscape(() => setModalOpen(false), isOpen);
 *
 * Pass an inert handler (e.g. when a save is mid-flight) to prevent
 * accidental dismissal:
 *   useEscape(() => { if (!isSaving) setModalOpen(false); }, isOpen);
 */

import { useEffect } from 'react';

export function useEscape(handler: () => void, active: boolean = true): void {
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        handler();
      }
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => window.removeEventListener('keydown', onKey, { capture: true });
  }, [handler, active]);
}
