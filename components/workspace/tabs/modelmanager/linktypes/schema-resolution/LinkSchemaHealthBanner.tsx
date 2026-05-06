// components/workspace/tabs/modelmanager/linktypes/schema-resolution/LinkSchemaHealthBanner.tsx
//
// Phase E — health surface for the LinkTypeDetailView overview tab.
// Renders nothing when the link is healthy; surfaces a contextual
// resolution affordance when degraded or broken, dispatching by
// join method:
//
//   fk             — Inline "Re-bind FK column" CTA. Opens the
//                    LinkFkRebindPicker (small modal that lists
//                    candidate columns from the source OT's
//                    backing dataset). Same-compat picks apply
//                    one-click; mismatches surface a hint.
//   backing_object — Banner-only. The break reaches the link
//                    through its backing OT, which has its own
//                    Phase A-D resolution surface. We render a
//                    direct "Open backing object type" link.
//   join_table     — Banner-only. The junction dataset's columns
//                    drift; the rebind UX is deferred. We point
//                    the user at the dataset detail view and
//                    suggest manual edit.
//
// Acknowledge action (single dependency) is available regardless
// of join method — calls /api/schema-dependencies/{id}/acknowledge
// with no payload (defaults to dataset head).

'use client';

import React, { useState, useCallback } from 'react';
import LinkFkRebindPicker from './LinkFkRebindPicker';
import { useRebindLinkFk } from './useRebindLinkFk';
import { useLinkHealth, type LinkHealthResponse } from './useLinkHealth';

const TONES = {
  amber: { fg: '#d9822b', bg: 'rgba(217,130,43,0.08)', border: 'rgba(217,130,43,0.22)', textStrong: '#8b5a14' },
  red:   { fg: '#cf222e', bg: 'rgba(207,34,46,0.06)',  border: 'rgba(207,34,46,0.18)',  textStrong: '#86161f' },
  blue:  { fg: '#2d72d2', bg: 'rgba(45,114,210,0.06)', border: 'rgba(45,114,210,0.18)', textStrong: '#1f5aa7' },
} as const;

interface Props {
  linkTypeId: string;
  /** When the user wants to jump to a related entity (the source
   *  OT, the backing OT, the junction dataset). Provided by the
   *  parent so the link's container can route accordingly. */
  onNavigate?: (target: NavigateTarget) => void;
  /** Pre-loaded health response, when the parent already fetched
   *  it (avoids a duplicate round-trip on initial mount). */
  initialHealth?: LinkHealthResponse | null;
  /** Fires after a successful rebind/acknowledge so the parent
   *  detail view can re-fetch its own copy of the link_type row.
   *  Without this the info card alongside the banner keeps
   *  rendering the previous foreign_key_column until the user
   *  manually navigates away. */
  onLinkUpdated?: () => void;
}

export interface NavigateTarget {
  kind: 'object_type' | 'dataset';
  id: string;
}

export default function LinkSchemaHealthBanner({
  linkTypeId,
  onNavigate,
  initialHealth,
  onLinkUpdated,
}: Props) {
  const { data, loading, error, reload } = useLinkHealth(linkTypeId);
  const merged = data ?? initialHealth ?? null;

  const [pickerOpen, setPickerOpen] = useState(false);
  const [acknowledging, setAcknowledging] = useState(false);
  const [ackErrMsg, setAckErrMsg] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);

  const { rebindFk, loading: rebindLoading, error: rebindError, reset: resetRebind } =
    useRebindLinkFk();

  const handleAcknowledge = useCallback(async () => {
    if (!merged?.dependency) return;
    setAcknowledging(true);
    setAckErrMsg(null);
    try {
      const res = await fetch(
        `/api/schema-dependencies/${encodeURIComponent(merged.dependency.id)}/acknowledge`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setAckErrMsg(body?.error ?? `acknowledge failed (${res.status})`);
        return;
      }
      setOkMsg('Acknowledged at current head.');
      reload();
      onLinkUpdated?.();
    } catch (err) {
      setAckErrMsg(err instanceof Error ? err.message : 'network error');
    } finally {
      setAcknowledging(false);
    }
  }, [merged?.dependency, reload, onLinkUpdated]);

  const handleRebindConfirm = useCallback(
    async (newCol: string) => {
      resetRebind();
      const result = await rebindFk(linkTypeId, newCol);
      if (result) {
        setPickerOpen(false);
        setOkMsg(`Re-bound foreign key to "${result.linkType.foreignKeyColumn}".`);
        reload();
        onLinkUpdated?.();
      }
    },
    [linkTypeId, rebindFk, reload, resetRebind, onLinkUpdated],
  );

  if (loading && !merged) {
    return null; // silent during the first load — banner blinks otherwise
  }
  if (error && !merged) {
    return (
      <div
        style={{
          margin: '12px 0',
          padding: '8px 12px',
          fontSize: 12,
          background: TONES.red.bg,
          border: `1px solid ${TONES.red.border}`,
          borderRadius: 6,
          color: TONES.red.textStrong,
        }}
      >
        Failed to load link health: {error}
      </div>
    );
  }
  if (!merged) return null;

  const { linkType, dependency, sourceDataset } = merged;
  const status = dependency?.healthStatus ?? 'healthy';
  if (status === 'healthy') {
    // No banner when healthy. The okMsg toast is brief — auto-clear
    // after a moment by relying on the parent re-render.
    return okMsg ? (
      <HealthyToast message={okMsg} onDismiss={() => setOkMsg(null)} />
    ) : null;
  }

  const tone = status === 'broken' ? TONES.red : TONES.amber;
  const reason = describeBreakReason(dependency?.lastBreakReason ?? null, linkType.foreignKeyColumn);

  return (
    <>
      <section
        role="region"
        aria-label="Link type schema health"
        style={{
          margin: '12px 0 18px',
          padding: '14px 16px',
          background: tone.bg,
          border: `1px solid ${tone.border}`,
          borderRadius: 8,
          display: 'flex',
          gap: 12,
          alignItems: 'flex-start',
        }}
      >
        <span
          style={{
            flexShrink: 0,
            width: 28,
            height: 28,
            borderRadius: 6,
            background: status === 'broken' ? 'rgba(207,34,46,0.16)' : 'rgba(217,130,43,0.16)',
            border: `1px solid ${tone.border}`,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={tone.fg} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
            <line x1="12" y1="9" x2="12" y2="13" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
        </span>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                color: tone.fg,
                letterSpacing: '0.05em',
                textTransform: 'uppercase',
              }}
            >
              {status === 'broken' ? 'Link binding broken' : 'Link binding degraded'}
            </span>
            <span
              style={{
                fontSize: 11,
                color: 'var(--ws-text-tertiary, #8b949e)',
              }}
            >
              {dependency?.datasetName ? `via ${dependency.datasetName}` : ''}
            </span>
          </div>

          <div
            style={{
              fontSize: 12.5,
              color: 'var(--ws-text, #24292f)',
              lineHeight: 1.5,
              marginTop: 4,
            }}
          >
            {reason}
          </div>

          {/* Per-join-method actions */}
          <div
            style={{
              marginTop: 10,
              display: 'flex',
              gap: 6,
              flexWrap: 'wrap',
              alignItems: 'center',
            }}
          >
            {linkType.joinMethod === 'fk' && (
              <button
                type="button"
                onClick={() => {
                  resetRebind();
                  setPickerOpen(true);
                }}
                disabled={!sourceDataset || rebindLoading}
                style={{
                  padding: '6px 12px',
                  fontSize: 12,
                  fontWeight: 600,
                  fontFamily: 'inherit',
                  border: 'none',
                  background: '#2d72d2',
                  color: '#fff',
                  borderRadius: 5,
                  cursor: !sourceDataset || rebindLoading ? 'not-allowed' : 'pointer',
                  opacity: !sourceDataset || rebindLoading ? 0.6 : 1,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                }}
              >
                {rebindLoading ? 'Applying…' : 'Re-bind FK column'}
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                  <polyline points="9 18 15 12 9 6" />
                </svg>
              </button>
            )}

            {linkType.joinMethod === 'backing_object' &&
              linkType.backingObjectTypeId && (
                <button
                  type="button"
                  onClick={() =>
                    onNavigate?.({
                      kind: 'object_type',
                      id: linkType.backingObjectTypeId!,
                    })
                  }
                  style={{
                    padding: '6px 12px',
                    fontSize: 12,
                    fontWeight: 600,
                    fontFamily: 'inherit',
                    border: '1px solid var(--ws-border, rgba(0,0,0,0.12))',
                    background: 'var(--ws-bg-elevated, #fff)',
                    color: 'var(--ws-text, #24292f)',
                    borderRadius: 5,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                  }}
                >
                  Open backing object type
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                </button>
              )}

            {linkType.joinMethod === 'join_table' && linkType.joinDatasetId && (
              <button
                type="button"
                onClick={() =>
                  onNavigate?.({ kind: 'dataset', id: linkType.joinDatasetId! })
                }
                style={{
                  padding: '6px 12px',
                  fontSize: 12,
                  fontWeight: 600,
                  fontFamily: 'inherit',
                  border: '1px solid var(--ws-border, rgba(0,0,0,0.12))',
                  background: 'var(--ws-bg-elevated, #fff)',
                  color: 'var(--ws-text, #24292f)',
                  borderRadius: 5,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                }}
              >
                Open junction dataset
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                  <polyline points="9 18 15 12 9 6" />
                </svg>
              </button>
            )}

            {dependency && (
              <button
                type="button"
                onClick={handleAcknowledge}
                disabled={acknowledging}
                style={{
                  padding: '6px 12px',
                  fontSize: 12,
                  fontWeight: 500,
                  fontFamily: 'inherit',
                  border: '1px solid var(--ws-border, rgba(0,0,0,0.12))',
                  background: 'transparent',
                  color: 'var(--ws-text-secondary, #57606a)',
                  borderRadius: 5,
                  cursor: acknowledging ? 'not-allowed' : 'pointer',
                  opacity: acknowledging ? 0.6 : 1,
                }}
              >
                {acknowledging ? 'Acknowledging…' : 'Acknowledge'}
              </button>
            )}

            {(rebindError || ackErrMsg) && (
              <span style={{ fontSize: 11, color: TONES.red.fg, fontWeight: 500 }}>
                {rebindError ?? ackErrMsg}
              </span>
            )}
            {okMsg && !rebindError && !ackErrMsg && (
              <span style={{ fontSize: 11, color: '#1a7f37', fontWeight: 500 }}>
                {okMsg}
              </span>
            )}
          </div>
        </div>
      </section>

      {pickerOpen && linkType.joinMethod === 'fk' && sourceDataset && (
        <LinkFkRebindPicker
          linkName={linkType.displayName ?? linkType.name}
          datasetId={sourceDataset.id}
          datasetName={sourceDataset.name}
          currentForeignKeyColumn={linkType.foreignKeyColumn}
          onConfirm={handleRebindConfirm}
          onCancel={() => {
            setPickerOpen(false);
            resetRebind();
          }}
          applying={rebindLoading}
          error={rebindError}
        />
      )}
    </>
  );
}

// ──────────────────────────────────────────────────────────────────

function describeBreakReason(
  reason: Record<string, unknown> | null,
  fkColumn: string | null,
): string {
  if (!reason) {
    return fkColumn
      ? `The schema dependency on column "${fkColumn}" is not at head — the next reconciliation pass will refine this message.`
      : 'The link is no longer aligned with its source dataset.';
  }
  const dropped = Array.isArray((reason as any).droppedColumns)
    ? ((reason as any).droppedColumns as string[])
    : [];
  const typeChanges = Array.isArray((reason as any).typeChanges)
    ? ((reason as any).typeChanges as Array<{
        column: string;
        from: string;
        to: string;
        sameCompatGroup: boolean;
      }>)
    : [];

  if (dropped.length > 0) {
    return `Source column ${dropped.map((c) => `"${c}"`).join(', ')} was dropped from the dataset. The auto-link trigger silently no-ops on missing FK values until you re-bind.`;
  }
  const incompat = typeChanges.find((c) => !c.sameCompatGroup);
  if (incompat) {
    return `Source column "${incompat.column}" type changed from ${incompat.from} to ${incompat.to} (different compat group). FK resolution may produce nulls until re-bound.`;
  }
  if (typeChanges.length > 0) {
    return `Source column "${typeChanges[0].column}" type changed within compat group (${typeChanges[0].from} → ${typeChanges[0].to}). Existing links resolve, but pin to head explicitly to silence this advisory.`;
  }
  return (
    (reason as any).hint ?? 'The link is no longer aligned with its source dataset.'
  );
}

function HealthyToast({
  message,
  onDismiss,
}: {
  message: string;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      onClick={onDismiss}
      style={{
        margin: '12px 0',
        padding: '8px 12px',
        fontSize: 12,
        fontWeight: 500,
        background: 'rgba(26,127,55,0.06)',
        border: '1px solid rgba(26,127,55,0.22)',
        borderRadius: 6,
        color: '#1a7f37',
        cursor: 'pointer',
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
      }}
      title="Click to dismiss"
    >
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
        <polyline points="20 6 9 17 4 12" />
      </svg>
      {message}
    </div>
  );
}
