// components/workspace/shared/DarkTooltip.tsx
// ═══════════════════════════════════════════════════════════════════
// The regulation dark hover tooltip — black (#1b1f23) pill portalled to
// body. Mirrors the Datasets tab sync/warn tooltip exactly. Shared SSOT for
// every app. `placement` (default 'bottom') = below the trigger with an
// upward caret; 'left' = to the left of the trigger, vertically centred, with
// the caret on the pill's right edge.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export default function DarkTooltip({
  label,
  children,
  style,
  maxWidth,
  placement = 'bottom',
}: {
  label: string;
  children: React.ReactNode;
  style?: React.CSSProperties;
  maxWidth?: number;
  placement?: 'bottom' | 'left';
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const show = () => {
    if (typeof window === 'undefined') return;
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    if (placement === 'left') {
      // Pill to the LEFT of the trigger, vertically centred; the (right-edge)
      // caret points back at it. Anchored by its right edge / vertical centre.
      setPos({ left: r.left - 8, top: r.top + r.height / 2 });
      return;
    }
    // Clamp the centre so the (centred) pill stays within the viewport — keeps
    // edge-anchored tooltips from spilling off-screen. Non-edge triggers are
    // unaffected (no clamp needed).
    const w = maxWidth || Math.min(label.length * 6.4 + 22, 320);
    const m = 8;
    let cx = r.left + r.width / 2;
    cx = Math.max(w / 2 + m, Math.min(cx, window.innerWidth - w / 2 - m));
    setPos({ left: cx, top: r.bottom + 8 });
  };
  const hide = () => setPos(null);
  return (
    <>
      <span ref={ref} onMouseEnter={show} onMouseLeave={hide}
        style={{ display: 'inline-flex', alignItems: 'center', cursor: 'help', ...style }}>
        {children}
      </span>
      {pos && typeof document !== 'undefined' && createPortal(
        <div style={{
          position: 'fixed', left: pos.left, top: pos.top,
          transform: placement === 'left' ? 'translate(-100%, -50%)' : 'translateX(-50%)',
          padding: '6px 10px', borderRadius: 6, background: '#1b1f23', color: '#e6edf3',
          fontSize: 11.5, fontWeight: 500, lineHeight: 1.4,
          whiteSpace: maxWidth ? 'normal' : 'nowrap', ...(maxWidth ? { width: maxWidth } : {}),
          pointerEvents: 'none', zIndex: 10001, boxShadow: '0 4px 16px rgba(0,0,0,0.3)',
        }}>
          {label}
          {placement === 'left' ? (
            <div style={{
              position: 'absolute', right: -5, top: '50%', transform: 'translateY(-50%)',
              width: 0, height: 0, borderTop: '5px solid transparent', borderBottom: '5px solid transparent',
              borderLeft: '5px solid #1b1f23',
            }} />
          ) : (
            <div style={{
              position: 'absolute', top: -5, left: '50%', transform: 'translateX(-50%)',
              width: 0, height: 0, borderLeft: '5px solid transparent', borderRight: '5px solid transparent',
              borderBottom: '5px solid #1b1f23',
            }} />
          )}
        </div>,
        document.body,
      )}
    </>
  );
}
