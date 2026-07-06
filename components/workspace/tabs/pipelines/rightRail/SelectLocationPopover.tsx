'use client';

// components/workspace/tabs/pipelines/rightRail/SelectLocationPopover.tsx
// Floating panel for "Select location" — pick the Warehouse catalog + schema
// this output dataset is saved under (its `datasets.schema_id`). Mirrors the
// ConfigureWriteModePopover shell (portal to body, positioned to the LEFT of the
// rail, outside-click / Escape close, staged Apply / Cancel) and embeds the
// shared WarehouseDestinationCard as the catalog→schema picker.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import WarehouseDestinationCard, {
  type WarehouseDestination,
} from '@/components/sources/newsource/WarehouseDestinationCard';

interface Props {
  open: boolean;
  anchorEl: HTMLElement | null;
  /** Currently-persisted destination (null → main.default). */
  value: WarehouseDestination | null;
  onApply: (dest: WarehouseDestination | null) => void;
  onClose: () => void;
}

const POPOVER_WIDTH = 460;
const POPOVER_MAX_HEIGHT = 560;
const GAP = 12;

export function SelectLocationPopover({ open, anchorEl, value, onApply, onClose }: Props) {
  const [draft, setDraft] = useState<WarehouseDestination | null>(value);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  // Snap the draft to the persisted value ONLY on the closed→open transition —
  // the canvas autosave churns `value`'s reference on every re-render, which
  // would otherwise clobber an in-flight pick.
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (open && !wasOpenRef.current) setDraft(value);
    wasOpenRef.current = open;
  }, [open, value]);

  const updatePos = useCallback(() => {
    if (!anchorEl) return;
    const btnRect = anchorEl.getBoundingClientRect();
    const railEl = anchorEl.closest('[data-rail-host]') as HTMLElement | null;
    const railRect = railEl?.getBoundingClientRect();
    const anchorLeft = railRect ? railRect.left : btnRect.left;
    let left = anchorLeft - POPOVER_WIDTH - GAP;
    if (left < 12) left = 12;
    let top = btnRect.top;
    if (top + POPOVER_MAX_HEIGHT > window.innerHeight - 12) {
      top = Math.max(12, window.innerHeight - POPOVER_MAX_HEIGHT - 12);
    }
    if (top < 12) top = 12;
    setPos({ top, left });
  }, [anchorEl]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePos();
    const onSR = () => updatePos();
    window.addEventListener('scroll', onSR, true);
    window.addEventListener('resize', onSR);
    return () => {
      window.removeEventListener('scroll', onSR, true);
      window.removeEventListener('resize', onSR);
    };
  }, [open, updatePos]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (popoverRef.current?.contains(t)) return;
      if (anchorEl?.contains(t)) return;
      // The card's "create schema" modal portals to body outside our subtree —
      // don't treat interacting with it as an outside-click.
      if (t instanceof Element && t.closest('[data-create-schema-modal]')) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Let the create-schema modal own Escape while it's open.
      if (document.querySelector('[data-create-schema-modal]')) return;
      onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, anchorEl, onClose]);

  if (!open || !pos || typeof document === 'undefined') return null;

  const dirty = (draft?.schemaId ?? null) !== (value?.schemaId ?? null);

  return createPortal(
    <div
      ref={popoverRef}
      style={{
        position: 'fixed', top: pos.top, left: pos.left, width: POPOVER_WIDTH,
        maxHeight: POPOVER_MAX_HEIGHT, display: 'flex', flexDirection: 'column',
        background: 'var(--ws-bg-elevated, #fff)',
        border: '1px solid var(--ws-border, #dce0e5)', borderRadius: 8,
        boxShadow: '0 12px 32px rgba(0,0,0,0.22)', zIndex: 1000, fontFamily: 'inherit',
      }}
      role="dialog"
      aria-label="Select output dataset location"
    >
      <div style={{ padding: '14px 16px 0' }}>
        <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--ws-text, #1c2127)' }}>
          Output location
        </span>
        <p style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--ws-text-tertiary, #5c7080)', margin: '4px 0 12px' }}>
          Choose the Warehouse <b>catalog</b> and <b>schema</b> this dataset is saved under. Leave unset to
          land in <code style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11.5 }}>main.default</code>.
        </p>
        <WarehouseDestinationCard value={draft} onChange={setDraft} />
      </div>

      <div style={{
        display: 'flex', gap: 8, justifyContent: 'flex-end',
        padding: '12px 16px', marginTop: 'auto',
        borderTop: '1px solid var(--ws-border, #eceff1)',
      }}>
        <button
          type="button"
          onClick={() => { onApply(draft); onClose(); }}
          disabled={!dirty}
          style={{
            padding: '6px 16px', borderRadius: 6, border: 'none',
            cursor: dirty ? 'pointer' : 'not-allowed',
            background: dirty ? '#2d72d2' : 'var(--ws-bg-subtle, #e1e5ea)',
            color: dirty ? '#fff' : 'var(--ws-text-tertiary, #8b949e)',
            fontSize: 12.5, fontWeight: 600, fontFamily: 'inherit',
          }}
        >
          Apply
        </button>
        <button
          type="button"
          onClick={onClose}
          style={{
            padding: '6px 16px', borderRadius: 6, cursor: 'pointer',
            border: '1px solid var(--ws-border, #dce0e5)', background: 'var(--ws-bg-elevated, #fff)',
            color: 'var(--ws-text-secondary, #5c7080)', fontSize: 12.5, fontWeight: 500, fontFamily: 'inherit',
          }}
        >
          Cancel
        </button>
      </div>
    </div>,
    document.body,
  );
}
