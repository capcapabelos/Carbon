// components/workspace/tabs/pipelines/rightRail/RailPanelHost.tsx
// Animation envelope for the active right-rail panel. Owns the
// mount/unmount lifecycle so the exit transition can complete
// before React removes the subcomponent from the tree.

import { useEffect, useState } from 'react';
import type { RailPanelDef } from './panels';
import styles from './railPanelHost.module.css';

interface Props {
  panel: RailPanelDef | null;
  onClose: () => void;
}

// Must match the CSS transition duration on `.host`. A few ms of
// slack keeps the unmount strictly after the visual close instead
// of racing it on slow renders.
const EXIT_MS = 280;

export function RailPanelHost({ panel, onClose }: Props) {
  // Tracks what's actually in the DOM. Stays set during the exit
  // animation so the panel doesn't pop out before sliding closed.
  const [rendered, setRendered] = useState<RailPanelDef | null>(panel);
  // Drives the open/closed CSS class. Decoupled from `panel` so the
  // OPEN path can render one frame in the closed state and flip on
  // the next — without that gap, the browser commits straight to the
  // open layout with no "before" to interpolate from and the slide-in
  // never plays. Closing follows the natural path (true → false).
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    if (panel) {
      setRendered(panel);
      // Double rAF: first frame paints the closed state, second frame
      // flips to open and the transition runs. A single rAF is enough
      // most of the time, but two guarantees the layout commit has
      // landed before the class change.
      let inner = 0;
      const outer = requestAnimationFrame(() => {
        inner = requestAnimationFrame(() => setIsOpen(true));
      });
      return () => {
        cancelAnimationFrame(outer);
        if (inner) cancelAnimationFrame(inner);
      };
    }
    // Closing — flip class immediately so width animates to 0, then
    // unmount once the transition finishes.
    setIsOpen(false);
    const t = setTimeout(() => setRendered(null), EXIT_MS);
    return () => clearTimeout(t);
  }, [panel]);

  if (!rendered) return null;

  return (
    <div
      className={`${styles.host} ${isOpen ? styles.hostOpen : ''}`}
      aria-hidden={!isOpen}
      data-rail-host
    >
      <div className={styles.inner}>
        <rendered.Component onClose={onClose} />
      </div>
    </div>
  );
}
