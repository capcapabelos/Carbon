// components/workspace/tabs/modelmanager/objecttype/schema-resolution/ResolutionPanel.tsx
//
// Phase B — full resolution UI surfaced inside PropertySidebar
// whenever the open property is stamped `deprecated_at`. Three
// resolution affordances:
//
//   1. Top-3 inline suggestions — one-click rebind without leaving
//      the sidebar. Uses computeRebindSuggestions over the union of
//      every backing dataset's columns.
//   2. Browse all — opens RebindPicker for full search + cross-
//      dataset selection.
//   3. Acknowledge / disable / delete — already in the sidebar via
//      existing affordances; this panel only points to them.
//
// Cross-compatGroup picks always go through the RebindPicker so the
// user sees the type-delta preview before committing.

'use client';

import React, { useMemo, useState, useCallback } from 'react';
import type { PropertyData } from '../ObjectTypeView';
import { renderDataTypeIcon } from '../IconColorPicker';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import {
  computeRebindSuggestions,
  type ScoredCandidate,
} from '@/lib/datasets/computeRebindSuggestions';
import { useRebindCandidates, type RebindDatasetMeta } from './useRebindCandidates';
import { useRebindProperty } from './useRebindProperty';
import RebindPicker from './RebindPicker';
import { formatRelativeTime, usePropertyHealth } from './usePropertyHealth';

const AMBER = '#d9822b';
const AMBER_BG = 'rgba(217, 130, 43, 0.08)';
const AMBER_BORDER = 'rgba(217, 130, 43, 0.22)';
const PRIMARY = '#2d72d2';
const SUCCESS = '#1a7f37';

interface Props {
  property: PropertyData;
  /** Other properties on the same OT — used to compute "already
   *  mapped" conflicts. */
  siblings: PropertyData[];
  /** Datasets backing the OT. Sourced from /api/model GET. */
  backingDatasets: RebindDatasetMeta[];
  /** Fires after a successful rebind so the parent can refresh
   *  PropertyData (the rebind clears `deprecated_at`, changes
   *  column_name, may change data_type). */
  onRebound: () => void;
  /** Optional: when present, the panel renders a "Show activity"
   *  link that asks the parent to expand the timeline section
   *  (the timeline lives in PropertySidebar, not in this panel). */
  onShowActivity?: () => void;
}

export default function ResolutionPanel({
  property,
  siblings,
  backingDatasets,
  onRebound,
  onShowActivity,
}: Props) {
  const { status, reason, deprecatedAt } = usePropertyHealth(property);

  const [pickerOpen, setPickerOpen] = useState(false);
  const { candidates, initialLoading } = useRebindCandidates(backingDatasets);
  const { rebind, loading: applying, error: rebindError, reset: resetRebind } =
    useRebindProperty();

  // mappedColumnNames: every column already bound by any sibling
  // property of this OT, MINUS this property's own column (so it
  // doesn't show up as "in use" against itself).
  const mappedColumnNames = useMemo(() => {
    const set = new Set<string>();
    for (const s of siblings) {
      if (s.id !== property.id && s.column_name) set.add(s.column_name);
    }
    return set;
  }, [siblings, property.id]);

  const suggestions = useMemo(
    () =>
      computeRebindSuggestions({
        oldColumnName: property.column_name,
        oldDataType: property.data_type,
        candidates,
        mappedColumnNames,
        selfColumnName: property.column_name,
        topN: 3,
      }),
    [property.column_name, property.data_type, candidates, mappedColumnNames],
  );

  // One-click rebind for inline suggestions. Skips the RebindPicker
  // entirely WHEN the suggestion is same-compat-group (safe path).
  // Cross-compat suggestions still route through the picker so the
  // user sees the impact preview.
  const handleInlinePick = useCallback(
    async (cand: ScoredCandidate) => {
      if (!cand.sameCompatGroup) {
        setPickerOpen(true);
        return;
      }
      const result = await rebind({
        propertyId: property.id,
        newColumnName: cand.name,
        newDataType: undefined, // same compat group → keep current
        newSourceDatasetId:
          cand.datasetId !== (property.source_dataset_id ?? null)
            ? cand.datasetId
            : null,
      });
      if (result) {
        resetRebind();
        onRebound();
      }
    },
    [
      rebind,
      property.id,
      property.source_dataset_id,
      onRebound,
      resetRebind,
    ],
  );

  const handlePickerConfirm = useCallback(
    async (cand: ScoredCandidate) => {
      const result = await rebind({
        propertyId: property.id,
        newColumnName: cand.name,
        // Cross-compat: send the new canonical type so the property
        // label stays coherent. Same-compat: keep existing type.
        newDataType: cand.sameCompatGroup ? undefined : cand.type,
        newSourceDatasetId:
          cand.datasetId !== (property.source_dataset_id ?? null)
            ? cand.datasetId
            : null,
      });
      if (result) {
        setPickerOpen(false);
        resetRebind();
        onRebound();
      }
    },
    [rebind, property.id, property.source_dataset_id, onRebound, resetRebind],
  );

  if (status !== 'deprecated') return null;

  const when = formatRelativeTime(deprecatedAt);
  const hasSuggestions = suggestions.top.length > 0;

  return (
    <>
      <div
        role="region"
        aria-label="Resolve deprecated property binding"
        style={{
          margin: '14px 0',
          padding: '14px 14px 12px',
          background: AMBER_BG,
          border: `1px solid ${AMBER_BORDER}`,
          borderRadius: 8,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke={AMBER}
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
            style={{ flexShrink: 0, marginTop: 1 }}
          >
            <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
            <line x1="12" y1="9" x2="12" y2="13" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  color: AMBER,
                  letterSpacing: '0.05em',
                  textTransform: 'uppercase',
                }}
              >
                Source binding deprecated
              </span>
              {when && (
                <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)' }}>
                  {when}
                </span>
              )}
            </div>
            {reason && (
              <div style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--ws-text, #24292f)', marginTop: 4 }}>
                {reason}
              </div>
            )}
          </div>
        </div>

        {/* Inline suggestions */}
        <div>
          <div
            style={{
              fontSize: 10,
              fontWeight: 700,
              letterSpacing: '0.05em',
              textTransform: 'uppercase',
              color: 'var(--ws-text-tertiary, #8b949e)',
              marginBottom: 6,
            }}
          >
            {initialLoading
              ? 'Looking for matches…'
              : hasSuggestions
              ? 'Suggested re-bindings'
              : 'No automatic match found'}
          </div>

          {hasSuggestions && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {suggestions.top.map((cand) => (
                <SuggestionRow
                  key={`${cand.datasetId}::${cand.name}`}
                  candidate={cand}
                  applying={applying}
                  onPick={() => handleInlinePick(cand)}
                />
              ))}
            </div>
          )}

          {!hasSuggestions && !initialLoading && (
            <div
              style={{
                fontSize: 12,
                lineHeight: 1.5,
                color: 'var(--ws-text-secondary, #57606a)',
                background: 'rgba(255,255,255,0.4)',
                border: '1px dashed var(--ws-border, rgba(0,0,0,0.1))',
                padding: '8px 10px',
                borderRadius: 6,
              }}
            >
              No close match in the {backingDatasets.length} backing dataset
              {backingDatasets.length === 1 ? '' : 's'}. Browse all columns to
              pick manually.
            </div>
          )}
        </div>

        {/* Footer actions */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => {
              resetRebind();
              setPickerOpen(true);
            }}
            disabled={applying || initialLoading}
            style={{
              padding: '6px 12px',
              fontSize: 12,
              fontWeight: 600,
              fontFamily: 'inherit',
              border: `1px solid ${AMBER_BORDER}`,
              background: 'rgba(255,255,255,0.6)',
              color: '#8b5a14',
              borderRadius: 5,
              cursor: applying || initialLoading ? 'not-allowed' : 'pointer',
              opacity: applying || initialLoading ? 0.6 : 1,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
            }}
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
              <polyline points="23 4 23 10 17 10" />
              <polyline points="1 20 1 14 7 14" />
              <path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15" />
            </svg>
            Browse all columns…
          </button>
          {onShowActivity && (
            <button
              type="button"
              onClick={onShowActivity}
              style={{
                padding: '6px 10px',
                fontSize: 11.5,
                fontWeight: 500,
                fontFamily: 'inherit',
                border: 'none',
                background: 'transparent',
                color: 'var(--ws-text-secondary, #57606a)',
                borderRadius: 4,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                textDecoration: 'underline',
                textUnderlineOffset: 2,
              }}
            >
              Show activity
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>
          )}
          {rebindError && (
            <span style={{ fontSize: 11, color: '#cf222e', fontWeight: 500, flex: 1 }}>
              {rebindError}
            </span>
          )}
        </div>
      </div>

      {pickerOpen && (
        <RebindPicker
          oldColumnName={property.column_name}
          oldDataType={property.data_type}
          mappedColumnNames={mappedColumnNames}
          candidates={candidates}
          loadingCandidates={initialLoading}
          totalDatasets={backingDatasets.length}
          onConfirm={handlePickerConfirm}
          onCancel={() => {
            setPickerOpen(false);
            resetRebind();
          }}
          applying={applying}
          error={rebindError}
        />
      )}
    </>
  );
}

// ──────────────────────────────────────────────────────────────────

function SuggestionRow({
  candidate,
  applying,
  onPick,
}: {
  candidate: ScoredCandidate;
  applying: boolean;
  onPick: () => void;
}) {
  const tag = pickTag(candidate);
  return (
    <button
      type="button"
      onClick={onPick}
      disabled={applying}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '7px 10px',
        background: 'rgba(255,255,255,0.55)',
        border: '1px solid rgba(217,130,43,0.18)',
        borderRadius: 6,
        cursor: applying ? 'not-allowed' : 'pointer',
        textAlign: 'left',
        fontFamily: 'inherit',
        opacity: applying ? 0.6 : 1,
        transition: 'background 0.15s',
      }}
      onMouseEnter={(e) => {
        if (!applying) (e.currentTarget.style.background = 'rgba(255,255,255,0.85)');
      }}
      onMouseLeave={(e) => {
        if (!applying) (e.currentTarget.style.background = 'rgba(255,255,255,0.55)');
      }}
    >
      <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
        {renderDataTypeIcon(candidate.type, 13)}
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontFamily: "'SF Mono','Menlo','Consolas',monospace",
            fontSize: 12,
            color: 'var(--ws-text, #24292f)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {candidate.name}
        </div>
        <div
          style={{
            fontSize: 10.5,
            color: 'var(--ws-text-secondary, #57606a)',
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            marginTop: 1,
          }}
        >
          {renderDatasetIcon(10)}
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {candidate.datasetName ?? 'dataset'} · {candidate.type}
          </span>
        </div>
      </div>
      {tag && (
        <span
          style={{
            flexShrink: 0,
            fontSize: 9.5,
            fontWeight: 700,
            letterSpacing: '0.04em',
            textTransform: 'uppercase',
            padding: '2px 6px',
            borderRadius: 3,
            background: tag.bg,
            color: tag.color,
          }}
        >
          {tag.label}
        </span>
      )}
      <span
        style={{
          flexShrink: 0,
          color: candidate.sameCompatGroup ? SUCCESS : AMBER,
          display: 'inline-flex',
          alignItems: 'center',
        }}
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
          <polyline points="9 18 15 12 9 6" />
        </svg>
      </span>
    </button>
  );
}

function pickTag(c: ScoredCandidate): { label: string; color: string; bg: string } | null {
  if (c.reasons.includes('exact-name')) return { label: 'Same name', color: SUCCESS, bg: 'rgba(26,127,55,0.1)' };
  if (c.reasons.includes('near-name')) return { label: 'Near name', color: SUCCESS, bg: 'rgba(26,127,55,0.1)' };
  if (c.reasons.includes('similar-name')) return { label: 'Similar', color: PRIMARY, bg: 'rgba(45,114,210,0.1)' };
  if (c.reasons.includes('name-overlap')) return { label: 'Overlap', color: PRIMARY, bg: 'rgba(45,114,210,0.1)' };
  if (!c.sameCompatGroup) return { label: 'Type ≠', color: AMBER, bg: 'rgba(217,130,43,0.12)' };
  return null;
}
