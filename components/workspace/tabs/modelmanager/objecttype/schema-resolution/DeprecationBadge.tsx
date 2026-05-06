// components/workspace/tabs/modelmanager/objecttype/schema-resolution/DeprecationBadge.tsx
//
// Phase A — amber pill rendered inline next to a deprecated
// property. Two variants:
//   compact  → icon-only square (used in compact list rows where
//              horizontal space is tight)
//   full     → icon + "DEPRECATED" label (used in the Properties
//              table Status cell)
//
// Hover anywhere on the badge surfaces the DeprecationPopover with
// the break reason + relative timestamp. Click is a no-op at this
// phase — the popover is the discovery surface.

'use client';

import React, { useRef, useState, useCallback } from 'react';
import DeprecationPopover from './DeprecationPopover';
import type { PropertyData } from '../ObjectTypeView';

type Variant = 'compact' | 'full';

interface Props {
  property: PropertyData;
  variant?: Variant;
  /** Forwarded to the popover so users can jump to the property
   *  detail. When omitted, the popover hides the action. */
  onOpenProperty?: (propertyId: string) => void;
}

const AMBER = '#d9822b';
const AMBER_BG = 'rgba(217, 130, 43, 0.1)';
const AMBER_BORDER = 'rgba(217, 130, 43, 0.28)';

export default function DeprecationBadge({
  property,
  variant = 'full',
  onOpenProperty,
}: Props) {
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const closeTimer = useRef<number | null>(null);

  const showPopover = useCallback(() => {
    if (closeTimer.current) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    const r = triggerRef.current?.getBoundingClientRect();
    if (!r) return;
    setPos({ top: r.bottom + 6, left: r.left + r.width / 2 });
    setOpen(true);
  }, []);

  const hidePopover = useCallback(() => {
    closeTimer.current = window.setTimeout(() => {
      setOpen(false);
      setPos(null);
    }, 120);
  }, []);

  const cancelHide = useCallback(() => {
    if (closeTimer.current) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);

  const Icon = (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke={AMBER} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );

  return (
    <>
      <span
        ref={triggerRef}
        onMouseEnter={showPopover}
        onMouseLeave={hidePopover}
        onFocus={showPopover}
        onBlur={hidePopover}
        tabIndex={0}
        role="status"
        aria-label="Property deprecated"
        style={
          variant === 'compact'
            ? {
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 18,
                height: 18,
                borderRadius: 4,
                background: AMBER_BG,
                border: `1px solid ${AMBER_BORDER}`,
                cursor: 'help',
                flexShrink: 0,
              }
            : {
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                padding: '2px 7px',
                borderRadius: 3,
                background: AMBER_BG,
                border: `1px solid ${AMBER_BORDER}`,
                color: AMBER,
                fontSize: 10,
                fontWeight: 600,
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
                cursor: 'help',
                whiteSpace: 'nowrap',
              }
        }
      >
        {Icon}
        {variant === 'full' && <span>Deprecated</span>}
      </span>
      {open && pos && (
        <DeprecationPopover
          property={property}
          anchor={pos}
          onMouseEnter={cancelHide}
          onMouseLeave={hidePopover}
          onOpenProperty={onOpenProperty}
        />
      )}
    </>
  );
}
