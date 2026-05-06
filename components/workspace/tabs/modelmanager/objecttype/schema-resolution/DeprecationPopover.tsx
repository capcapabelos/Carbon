// components/workspace/tabs/modelmanager/objecttype/schema-resolution/DeprecationPopover.tsx
//
// Phase A — portal-rendered hover card surfacing the break reason
// + relative timestamp + "Open property" jump action. Re-bind and
// Acknowledge are stubs disabled until Phase B/B-resolution-panel.
// Anchored by absolute screen coords passed from the badge.

'use client';

import React from 'react';
import { createPortal } from 'react-dom';
import type { PropertyData } from '../ObjectTypeView';
import { usePropertyHealth, formatRelativeTime } from './usePropertyHealth';

const AMBER = '#d9822b';
const AMBER_BG_SOFT = 'rgba(217, 130, 43, 0.06)';

interface Props {
  property: PropertyData;
  anchor: { top: number; left: number };
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  onOpenProperty?: (propertyId: string) => void;
}

export default function DeprecationPopover({
  property,
  anchor,
  onMouseEnter,
  onMouseLeave,
  onOpenProperty,
}: Props) {
  const { reason, deprecatedAt } = usePropertyHealth(property);
  const when = formatRelativeTime(deprecatedAt);

  return createPortal(
    <div
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      role="tooltip"
      style={{
        position: 'fixed',
        top: anchor.top,
        left: anchor.left,
        transform: 'translateX(-50%)',
        zIndex: 10001,
        width: 320,
        background: 'var(--ws-bg-elevated, #ffffff)',
        border: '1px solid var(--ws-border, rgba(0,0,0,0.1))',
        borderRadius: 8,
        boxShadow: '0 8px 28px rgba(0, 0, 0, 0.14)',
        overflow: 'hidden',
        animation: 'depPopIn 0.12s ease',
      }}
    >
      {/* Header strip */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '10px 14px',
          background: AMBER_BG_SOFT,
          borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
        }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={AMBER} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
          <line x1="12" y1="9" x2="12" y2="13" />
          <line x1="12" y1="17" x2="12.01" y2="17" />
        </svg>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: AMBER, letterSpacing: '0.03em', textTransform: 'uppercase' }}>
            Property deprecated
          </div>
          {when && (
            <div style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', marginTop: 1 }}>
              {when}
            </div>
          )}
        </div>
      </div>

      {/* Body */}
      <div style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div>
          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)', letterSpacing: '0.04em', textTransform: 'uppercase', marginBottom: 4 }}>
            Property
          </div>
          <div style={{ fontSize: 13, color: 'var(--ws-text, #24292f)', fontWeight: 500 }}>
            {property.display_name}
          </div>
          <div style={{ fontSize: 11, color: 'var(--ws-text-secondary, #57606a)', fontFamily: "'SF Mono','Menlo','Consolas',monospace", marginTop: 2 }}>
            {property.column_name}
          </div>
        </div>

        {reason && (
          <div>
            <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)', letterSpacing: '0.04em', textTransform: 'uppercase', marginBottom: 4 }}>
              Reason
            </div>
            <div style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--ws-text, #24292f)' }}>
              {reason}
            </div>
          </div>
        )}
      </div>

      {/* Actions */}
      <div
        style={{
          display: 'flex',
          gap: 6,
          padding: '10px 14px',
          borderTop: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
          background: 'var(--ws-bg-subtle, #fafbfc)',
        }}
      >
        {onOpenProperty ? (
          <button
            type="button"
            onClick={() => onOpenProperty(property.id)}
            style={{
              flex: 1,
              padding: '6px 10px',
              fontSize: 12,
              fontWeight: 600,
              fontFamily: 'inherit',
              border: 'none',
              background: '#2d72d2',
              color: '#fff',
              borderRadius: 5,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 5,
            }}
          >
            Resolve in sidebar
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        ) : (
          <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', flex: 1, textAlign: 'center' }}>
            Open this property to resolve.
          </span>
        )}
      </div>

      <style>{`
        @keyframes depPopIn {
          from { opacity: 0; transform: translateX(-50%) translateY(-2px); }
          to   { opacity: 1; transform: translateX(-50%) translateY(0); }
        }
      `}</style>
    </div>,
    document.body,
  );
}
