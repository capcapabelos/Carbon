// components/workspace/tabs/modelmanager/objecttype/PropertyRoleBadges.tsx
//
// Shared visual language for property role indicators across the model-
// manager surfaces (ObjectTypeProperties, ColumnMapping, PropertySidebar,
// future panels).
//
//   • Primary key → BP 'key' icon in warm gold
//   • Title       → BP 'bookmark' icon in elegant blue
//   • Hover tooltip mirrors the OrphanIndicator / "Synced · Read-only"
//     pill (same dark #1b1f23 body, arrow flips with viewport fit) so
//     every role badge feels part of the same family.
//
// Keep this file free of business logic so it can be imported anywhere
// without pulling configuration hooks or wizard state.

'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from './IconColorPicker';
import { toCanonicalName, getBaseType } from '@/lib/types/base-types';

// ── Canonical accent colors ────────────────────────────────────────────
export const PK_GOLD     = '#c9a227';
export const TITLE_BLUE  = '#2d72d2';
/** Neutral grey for `unique_id` mapping markers — same key shape as PK
 *  so the visual family stays cohesive, but the colour split signals
 *  "this is a runtime-generated identifier, not the OT's primary key". */
export const ID_GREY     = 'var(--ws-text-secondary, #57606a)';

// ── Canonical icon size ────────────────────────────────────────────────
const DEFAULT_SIZE = 14;

// ═══════════════════════════════════════════════════
// RoleTooltip — portal pill
// Reused for PK / Title / base-type / any property-role hint. Short
// labels only — uses whiteSpace:nowrap so "Primary key" stays on one
// line.
// ═══════════════════════════════════════════════════

const TT_GAP = 10;

export function RoleTooltip({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  const triggerRef = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; side: 'right' | 'left' } | null>(null);

  const show = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    // Width estimate keeps the viewport-flip check honest without measuring
    // the actual rendered tooltip.
    const approxW = Math.max(90, label.length * 7 + 28);
    let side: 'right' | 'left' = 'right';
    let left = rect.right + TT_GAP;
    if (left + approxW > window.innerWidth - 8) {
      side = 'left';
      left = rect.left - TT_GAP;
    }
    setPos({ left, top: rect.top + rect.height / 2, side });
  }, [label]);

  const hide = useCallback(() => setPos(null), []);

  useEffect(() => {
    if (!pos) return;
    // Coords are in fixed/viewport space — any scroll detaches the tooltip
    // from its trigger, so bail out instead of trying to re-compute.
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [pos, hide]);

  return (
    <>
      <span
        ref={triggerRef}
        style={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0 }}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        tabIndex={-1}
        aria-label={label}
        role="img"
      >
        {children}
      </span>

      {pos && typeof document !== 'undefined' && createPortal(
        <div
          role="tooltip"
          style={{
            position: 'fixed',
            left: pos.left,
            top: pos.top,
            transform: pos.side === 'right'
              ? 'translateY(-50%)'
              : 'translate(-100%, -50%)',
            padding: '6px 12px',
            borderRadius: 6,
            background: '#1b1f23',
            color: '#e6edf3',
            fontSize: 11.5,
            fontWeight: 500,
            lineHeight: 1.4,
            whiteSpace: 'nowrap',
            pointerEvents: 'none',
            zIndex: 10001,
            boxShadow: '0 4px 16px rgba(0,0,0,0.3)',
          }}
        >
          {label}
          <div
            style={{
              position: 'absolute',
              top: '50%',
              transform: 'translateY(-50%)',
              width: 0,
              height: 0,
              borderTop: '5px solid transparent',
              borderBottom: '5px solid transparent',
              ...(pos.side === 'right'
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

// ═══════════════════════════════════════════════════
// PkBadge — BP 'key' gold + tooltip
// ═══════════════════════════════════════════════════

export function PkBadge({ size = DEFAULT_SIZE }: { size?: number }) {
  return (
    <RoleTooltip label="Primary key">
      {renderIconByName('key', size, PK_GOLD)}
    </RoleTooltip>
  );
}

// ═══════════════════════════════════════════════════
// TitleBadge — BP 'bookmark' blue + tooltip
// ═══════════════════════════════════════════════════

export function TitleBadge({ size = DEFAULT_SIZE }: { size?: number }) {
  return (
    <RoleTooltip label="Title">
      {renderIconByName('bookmark', size, TITLE_BLUE)}
    </RoleTooltip>
  );
}

// ═══════════════════════════════════════════════════
// IdBadge — BP 'key' grey + tooltip "ID"
//
// Visual marker for `unique_id` mapping kinds (and per-row identifier
// labels in create-object flows). Same key glyph as PrimaryKey for
// visual continuity, but the grey palette + "ID" tooltip make it clear
// this is a runtime-generated identifier — NOT the OT's primary key.
// ═══════════════════════════════════════════════════

export function IdBadge({ size = DEFAULT_SIZE }: { size?: number }) {
  return (
    <RoleTooltip label="ID">
      {renderIconByName('key', size, ID_GREY)}
    </RoleTooltip>
  );
}

// ═══════════════════════════════════════════════════
// formatTypeLabel — capitalised, snake-underscore-stripped type name
// Used as the tooltip label when hovering a base-type chip.
// ═══════════════════════════════════════════════════

export function formatTypeLabel(t: string | null | undefined): string {
  if (!t) return 'Unknown';
  // Resolve to the exact catalog name (handles aliases + any casing, e.g.
  // 'STRING'/'varchar' → 'String', 'timestamptz' → 'Timestamp').
  const canonical = toCanonicalName(t);
  // Prefer the catalog's display label (e.g. 'Object' → 'Struct').
  const entry = getBaseType(canonical);
  if (entry) return entry.label ?? entry.value;
  // Unknown type — normalize casing: first letter upper, the rest lower.
  const s = canonical.replace(/_/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}
