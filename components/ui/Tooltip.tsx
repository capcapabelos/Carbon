// components/ui/Tooltip.tsx
//
// Single source of truth for the app's "elegant black pill" tooltip.
// Originally inlined inside OrphanIndicator (Project & Files dataset
// rows); extracted here so any element — icon button, chip, label —
// can opt in without re-implementing portal positioning, flip-on-clip,
// or the visual styling.
//
// Usage:
//   <Tooltip content="Run snippet in a cell">
//     <button disabled>...</button>
//   </Tooltip>
//
// The trigger is wrapped in an inline-flex <span>; pointer events on
// disabled children still bubble to the wrapper so disabled buttons
// keep their hover tooltip.

'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export type TooltipPlacement = 'top' | 'bottom' | 'left' | 'right';

interface TooltipProps {
  content: React.ReactNode;
  /** Preferred side. Auto-flips to the opposite if it would clip. */
  placement?: TooltipPlacement;
  /** Cap on tooltip width before wrapping. */
  maxWidth?: number;
  /** Pixel gap between trigger edge and tooltip. */
  gap?: number;
  /** When false, the tooltip never shows but the child still renders. */
  enabled?: boolean;
  /** Override the wrapper's CSS — by default it's `inline-flex` which
   *  works for icons/chips but collapses full-width children like table
   *  rows. Pass `{ display: 'block' }` (or similar) when wrapping
   *  larger containers so they keep their layout. */
  wrapperStyle?: React.CSSProperties;
  children: React.ReactElement;
}

interface Coords {
  left: number;
  top: number;
  /** Final placement (= preferred unless we flipped). */
  placement: TooltipPlacement;
}

const ARROW_SIZE = 5;
const VIEWPORT_PAD = 8;
const TOOLTIP_BG = '#1b1f23';
const TOOLTIP_FG = '#e6edf3';

export default function Tooltip({
  content,
  placement = 'top',
  maxWidth = 240,
  gap = 8,
  enabled = true,
  wrapperStyle,
  children,
}: TooltipProps) {
  const wrapRef = useRef<HTMLSpanElement>(null);
  const [coords, setCoords] = useState<Coords | null>(null);

  const show = useCallback(() => {
    if (!enabled) return;
    const el = wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();

    // Rough size estimates for clipping checks. Real tooltips can be
    // smaller, so this errs on the side of flipping more eagerly than
    // strictly necessary — visually safer than clipping.
    const estW = Math.min(maxWidth, 240);
    const estH = 36;

    const wouldClip = (p: TooltipPlacement): boolean => {
      switch (p) {
        case 'top':    return rect.top - gap - estH < VIEWPORT_PAD;
        case 'bottom': return rect.bottom + gap + estH > window.innerHeight - VIEWPORT_PAD;
        case 'left':   return rect.left - gap - estW < VIEWPORT_PAD;
        case 'right':  return rect.right + gap + estW > window.innerWidth - VIEWPORT_PAD;
      }
    };

    let p: TooltipPlacement = placement;
    if (wouldClip(p)) {
      const flip: Record<TooltipPlacement, TooltipPlacement> = {
        top: 'bottom', bottom: 'top', left: 'right', right: 'left',
      };
      const opp = flip[p];
      if (!wouldClip(opp)) p = opp;
    }

    let left = 0;
    let top = 0;
    switch (p) {
      case 'top':
        left = rect.left + rect.width / 2;
        top  = rect.top - gap;
        break;
      case 'bottom':
        left = rect.left + rect.width / 2;
        top  = rect.bottom + gap;
        break;
      case 'left':
        left = rect.left - gap;
        top  = rect.top + rect.height / 2;
        break;
      case 'right':
        left = rect.right + gap;
        top  = rect.top + rect.height / 2;
        break;
    }

    setCoords({ left, top, placement: p });
  }, [enabled, placement, gap, maxWidth]);

  const hide = useCallback(() => setCoords(null), []);

  // Coordinates are absolute on the viewport — they drift if the page
  // scrolls or resizes while the tooltip is open. Cheaper to just hide
  // and let the next hover recompute than to recompute on every event.
  useEffect(() => {
    if (!coords) return;
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [coords, hide]);

  return (
    <>
      <span
        ref={wrapRef}
        style={{ display: 'inline-flex', ...wrapperStyle }}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
      >
        {children}
      </span>

      {coords && typeof document !== 'undefined' && createPortal(
        <div
          role="tooltip"
          style={{
            position: 'fixed',
            left: coords.left,
            top: coords.top,
            transform: anchorTransform(coords.placement),
            maxWidth,
            padding: '7px 14px',
            borderRadius: 6,
            background: TOOLTIP_BG,
            color: TOOLTIP_FG,
            fontSize: 11.5,
            fontWeight: 500,
            lineHeight: 1.5,
            pointerEvents: 'none',
            zIndex: 10001,
            boxShadow: '0 4px 16px rgba(0, 0, 0, 0.3)',
            whiteSpace: 'normal',
          }}
        >
          {content}
          <Arrow placement={coords.placement} />
        </div>,
        document.body,
      )}
    </>
  );
}

// `coords` always points at an anchor on the trigger; this transform
// pulls the tooltip's box into position relative to that anchor.
function anchorTransform(p: TooltipPlacement): string {
  switch (p) {
    case 'top':    return 'translate(-50%, -100%)';
    case 'bottom': return 'translate(-50%, 0)';
    case 'left':   return 'translate(-100%, -50%)';
    case 'right':  return 'translate(0, -50%)';
  }
}

function Arrow({ placement }: { placement: TooltipPlacement }) {
  const base: React.CSSProperties = { position: 'absolute', width: 0, height: 0 };
  switch (placement) {
    case 'top':
      return (
        <span style={{
          ...base,
          bottom: -ARROW_SIZE,
          left: '50%',
          transform: 'translateX(-50%)',
          borderLeft:  `${ARROW_SIZE}px solid transparent`,
          borderRight: `${ARROW_SIZE}px solid transparent`,
          borderTop:   `${ARROW_SIZE}px solid ${TOOLTIP_BG}`,
        }} />
      );
    case 'bottom':
      return (
        <span style={{
          ...base,
          top: -ARROW_SIZE,
          left: '50%',
          transform: 'translateX(-50%)',
          borderLeft:   `${ARROW_SIZE}px solid transparent`,
          borderRight:  `${ARROW_SIZE}px solid transparent`,
          borderBottom: `${ARROW_SIZE}px solid ${TOOLTIP_BG}`,
        }} />
      );
    case 'left':
      return (
        <span style={{
          ...base,
          right: -ARROW_SIZE,
          top: '50%',
          transform: 'translateY(-50%)',
          borderTop:    `${ARROW_SIZE}px solid transparent`,
          borderBottom: `${ARROW_SIZE}px solid transparent`,
          borderLeft:   `${ARROW_SIZE}px solid ${TOOLTIP_BG}`,
        }} />
      );
    case 'right':
      return (
        <span style={{
          ...base,
          left: -ARROW_SIZE,
          top: '50%',
          transform: 'translateY(-50%)',
          borderTop:    `${ARROW_SIZE}px solid transparent`,
          borderBottom: `${ARROW_SIZE}px solid transparent`,
          borderRight:  `${ARROW_SIZE}px solid ${TOOLTIP_BG}`,
        }} />
      );
  }
}
