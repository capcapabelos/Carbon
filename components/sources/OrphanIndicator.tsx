// components/sources/OrphanIndicator.tsx
//
// Single source of truth for the "orphaned" visual marker that appears
// next to datasets and syncs whose source has been permanently removed.
//
// Renders a small orange BP `warning-sign` icon with a portal-rendered
// black tooltip on hover. Returns `null` when not orphaned, so callers
// can drop it inline without an extra conditional. Use the same
// component in every dataset list / picker / sidebar across the app so
// the visual language stays uniform.
//
// Tooltip styling is intentionally identical to the "Synced · Read-only"
// tooltip in DatasetTab — same dark pill, same arrow, same shadow — so
// the two badges feel like part of the same family.

'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';

interface Props {
  /** Computed by the caller — true when the item should be marked as orphaned. */
  orphaned: boolean | null | undefined;
  /** BP icon size in pixels. Defaults to 14 (matches Project & Files file rows). */
  size?: number;
  /** Optional className to add layout/spacing on top of the inline defaults. */
  className?: string;
  /** Optional inline style override (merged into the defaults). */
  style?: React.CSSProperties;
  /** Override the default tooltip text — useful when the noun is "sync" instead of "dataset". */
  title?: string;
}

/** The canonical "warnings orange" used across the app. */
export const ORPHAN_ORANGE = '#C87619';

const DEFAULT_TITLE =
  'Orphaned — source has been removed.';

// Tooltip layout constants — kept here so any future tweak (e.g. width,
// gap) is a single edit instead of touching call sites.
const TOOLTIP_WIDTH = 240;
const TOOLTIP_GAP = 10; // px between trigger right edge and tooltip left edge

interface TooltipPos {
  left: number;
  top: number;
  /** Side relative to the trigger — drives which arrow side renders. */
  side: 'right' | 'left';
}

export default function OrphanIndicator({
  orphaned,
  size = 14,
  className,
  style,
  title,
}: Props) {
  const triggerRef = useRef<HTMLSpanElement>(null);
  const [tooltipPos, setTooltipPos] = useState<TooltipPos | null>(null);
  const tooltipText = title || DEFAULT_TITLE;

  // Compute the tooltip's screen position once on hover. Done in JS
  // (not pure CSS) so the tooltip can render via a portal — escapes any
  // overflow:hidden / clipped row containers without coupling the call
  // sites to a specific positioning context.
  const showTooltip = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();

    // Default: open to the right of the icon, vertically centred.
    let side: 'right' | 'left' = 'right';
    let left = rect.right + TOOLTIP_GAP;

    // If we'd clip the right viewport edge, flip to the left side.
    if (left + TOOLTIP_WIDTH > window.innerWidth - 8) {
      side = 'left';
      left = rect.left - TOOLTIP_GAP - TOOLTIP_WIDTH;
    }

    const top = rect.top + rect.height / 2;
    setTooltipPos({ left, top, side });
  }, []);

  const hideTooltip = useCallback(() => {
    setTooltipPos(null);
  }, []);

  // Hide on scroll / resize — the absolute coords would otherwise lag
  // behind the trigger and look detached. Cheap to attach because we
  // only register the listeners while the tooltip is actually visible.
  useEffect(() => {
    if (!tooltipPos) return;
    window.addEventListener('scroll', hideTooltip, true);
    window.addEventListener('resize', hideTooltip);
    return () => {
      window.removeEventListener('scroll', hideTooltip, true);
      window.removeEventListener('resize', hideTooltip);
    };
  }, [tooltipPos, hideTooltip]);

  if (!orphaned) return null;

  return (
    <>
      <span
        ref={triggerRef}
        className={className}
        style={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0, ...style }}
        onMouseEnter={showTooltip}
        onMouseLeave={hideTooltip}
        onFocus={showTooltip}
        onBlur={hideTooltip}
        tabIndex={-1}
        aria-label={tooltipText}
        role="img"
      >
        {renderIconByName('warning-sign', size, ORPHAN_ORANGE)}
      </span>

      {tooltipPos && typeof document !== 'undefined' && createPortal(
        <div
          role="tooltip"
          style={{
            position: 'fixed',
            left: tooltipPos.left,
            top: tooltipPos.top,
            transform: 'translateY(-50%)',
            width: TOOLTIP_WIDTH,
            padding: '7px 14px',
            borderRadius: 6,
            background: '#1b1f23',
            color: '#e6edf3',
            fontSize: 11.5,
            fontWeight: 500,
            lineHeight: 1.5,
            pointerEvents: 'none',
            zIndex: 10001,
            boxShadow: '0 4px 16px rgba(0,0,0,0.3)',
            whiteSpace: 'normal',
          }}
        >
          {tooltipText}
          {/* Arrow — points back at the trigger. Position flips with `side`
              so the tooltip is correctly anchored regardless of which side
              of the icon it ended up on. */}
          <div
            style={{
              position: 'absolute',
              top: '50%',
              transform: 'translateY(-50%)',
              width: 0,
              height: 0,
              borderTop: '5px solid transparent',
              borderBottom: '5px solid transparent',
              ...(tooltipPos.side === 'right'
                ? { left: -5, borderRight: '5px solid #1b1f23' }
                : { right: -5, borderLeft: '5px solid #1b1f23' }),
            }}
          />
        </div>,
        document.body,
      )}
    </>
  );
}
