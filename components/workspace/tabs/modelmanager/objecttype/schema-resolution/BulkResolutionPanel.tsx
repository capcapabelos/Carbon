// components/workspace/tabs/modelmanager/objecttype/schema-resolution/BulkResolutionPanel.tsx
//
// Phase D — scale surface for object_types with multiple deprecated
// properties. Mounted at the top of the Properties tab whenever the
// OT has ≥1 deprecated property; surfaces them all together so the
// operator can resolve the batch without N round-trips through the
// PropertySidebar.
//
// Per row: the deprecated property + its top auto-suggestion (from
// computeRebindSuggestions) + a contextual action:
//   · Apply         — same-compat suggestion, one-click rebind
//   · Open picker   — cross-compat suggestion or no clear winner;
//                     opens RebindPicker pre-loaded with the row's
//                     candidates so the user reviews before commit.
//
// Footer actions:
//   · Apply all matched (n) — bulk-rebind every same-compat row
//   · Acknowledge all       — calls acknowledge_dependencies_by_version
//                             via /acknowledge-all-deps; clears the
//                             red/amber tone without rebinding
//
// Everything goes through the canonical RPCs; this component is
// orchestration over Phase B + Phase C primitives.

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
import { useBulkRebind, type BulkRebindEntry } from './useBulkRebind';
import { useAcknowledgeAllDeps } from './useAcknowledgeAllDeps';
import RebindPicker from './RebindPicker';
import { formatRelativeTime } from './usePropertyHealth';

const AMBER = '#d9822b';
const AMBER_BG = 'rgba(217, 130, 43, 0.06)';
const AMBER_BORDER = 'rgba(217, 130, 43, 0.18)';
const PRIMARY = '#2d72d2';
const SUCCESS = '#1a7f37';
const NEUTRAL = '#8b949e';

interface Props {
  objectTypeId: string;
  /** Every property of the OT — the panel filters down to deprecated. */
  properties: PropertyData[];
  /** Datasets backing the OT. Sourced from /api/model GET. */
  backingDatasets: RebindDatasetMeta[];
  /** Fires after a rebind / acknowledge so the parent reloads
   *  PropertyData (deprecated_at clears, sidebar re-renders, etc). */
  onResolved: () => void;
}

interface DeprecatedRow {
  property: PropertyData;
  topSuggestion: ScoredCandidate | null;
  /** All candidates ranked, used when the user clicks "Open picker". */
  allCandidates: ScoredCandidate[];
}

export default function BulkResolutionPanel({
  objectTypeId,
  properties,
  backingDatasets,
  onResolved,
}: Props) {
  const { candidates, initialLoading } = useRebindCandidates(backingDatasets);
  const { rebindMany, loading: bulkApplying, error: bulkError, reset: resetBulk } =
    useBulkRebind();
  const { acknowledgeAll, loading: ackLoading, error: ackError, reset: resetAck } =
    useAcknowledgeAllDeps();

  const [pickerForRow, setPickerForRow] = useState<DeprecatedRow | null>(null);
  const [confirmAck, setConfirmAck] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [lastResultMessage, setLastResultMessage] = useState<string | null>(null);

  // Set of column_names already mapped by NOT-deprecated siblings.
  // Deprecated props are excluded so a deprecated->deprecated rebind
  // can swap correctly; the per-property RPC enforces uniqueness
  // server-side anyway.
  const mappedColumnNames = useMemo(() => {
    const set = new Set<string>();
    for (const p of properties) {
      if (!p.deprecated_at && p.column_name) set.add(p.column_name);
    }
    return set;
  }, [properties]);

  // Rows: one per deprecated property, with top-1 suggestion.
  const rows = useMemo<DeprecatedRow[]>(() => {
    return properties
      .filter((p) => !!p.deprecated_at)
      .map((p) => {
        const result = computeRebindSuggestions({
          oldColumnName: p.column_name,
          oldDataType: p.data_type,
          candidates,
          mappedColumnNames,
          selfColumnName: p.column_name,
          topN: 3,
        });
        return {
          property: p,
          topSuggestion: result.top[0] ?? null,
          allCandidates: result.all,
        };
      });
  }, [properties, candidates, mappedColumnNames]);

  // Same-compat suggestions are bulk-applicable. Cross-compat / no-
  // suggestion rows go through the picker for explicit review.
  const matchedRows = useMemo(
    () =>
      rows.filter(
        (r) => r.topSuggestion && r.topSuggestion.sameCompatGroup,
      ),
    [rows],
  );

  const applyAllMatched = useCallback(async () => {
    if (matchedRows.length === 0) return;
    resetBulk();
    setLastResultMessage(null);
    const batch: BulkRebindEntry[] = matchedRows.map((r) => ({
      propertyId: r.property.id,
      newColumnName: r.topSuggestion!.name,
      newSourceDatasetId:
        r.topSuggestion!.datasetId !== (r.property.source_dataset_id ?? null)
          ? r.topSuggestion!.datasetId
          : null,
    }));
    const result = await rebindMany(objectTypeId, batch);
    if (!result) return;
    onResolved();
    if (result.failed.length === 0) {
      setLastResultMessage(
        `Applied ${result.applied.length} re-binding${result.applied.length === 1 ? '' : 's'}.`,
      );
    } else {
      setLastResultMessage(
        `Applied ${result.applied.length}, failed ${result.failed.length}: ${result.failed
          .slice(0, 2)
          .map((f) => f.error)
          .join('; ')}${result.failed.length > 2 ? '…' : ''}`,
      );
    }
  }, [matchedRows, objectTypeId, rebindMany, onResolved, resetBulk]);

  const handlePickerConfirm = useCallback(
    async (cand: ScoredCandidate) => {
      if (!pickerForRow) return;
      resetBulk();
      const result = await rebindMany(objectTypeId, [
        {
          propertyId: pickerForRow.property.id,
          newColumnName: cand.name,
          newDataType: cand.sameCompatGroup ? undefined : cand.type,
          newSourceDatasetId:
            cand.datasetId !== (pickerForRow.property.source_dataset_id ?? null)
              ? cand.datasetId
              : null,
        },
      ]);
      if (result && result.failed.length === 0 && result.applied.length === 1) {
        setPickerForRow(null);
        setLastResultMessage(`Re-bound ${pickerForRow.property.display_name}.`);
        onResolved();
      } else if (result?.failed[0]) {
        setLastResultMessage(`Failed: ${result.failed[0].error}`);
      }
    },
    [pickerForRow, objectTypeId, rebindMany, onResolved, resetBulk],
  );

  const handleAcknowledgeAll = useCallback(async () => {
    resetAck();
    setLastResultMessage(null);
    const result = await acknowledgeAll(objectTypeId);
    if (!result) return;
    onResolved();
    setConfirmAck(false);
    setLastResultMessage(
      result.acknowledgedCount === 0
        ? 'Nothing to acknowledge — every dependency was already at head.'
        : `Acknowledged ${result.acknowledgedCount} dependency${
            result.acknowledgedCount === 1 ? '' : ' bindings'
          }.`,
    );
  }, [objectTypeId, acknowledgeAll, onResolved, resetAck]);

  if (rows.length === 0) return null;

  return (
    <>
      <section
        role="region"
        aria-label="Bulk resolution for deprecated bindings"
        style={{
          marginBottom: 18,
          background: AMBER_BG,
          border: `1px solid ${AMBER_BORDER}`,
          borderRadius: 8,
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <header
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 12,
            padding: '12px 16px',
            borderBottom: collapsed ? 'none' : `1px solid ${AMBER_BORDER}`,
          }}
        >
          <span
            style={{
              flexShrink: 0,
              width: 28,
              height: 28,
              borderRadius: 6,
              background: 'rgba(217,130,43,0.16)',
              border: `1px solid ${AMBER_BORDER}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={AMBER} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
              <line x1="12" y1="9" x2="12" y2="13" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text, #24292f)' }}>
              {rows.length} deprecated property binding{rows.length === 1 ? '' : 's'}
            </div>
            <div style={{ fontSize: 12, color: 'var(--ws-text-secondary, #57606a)', marginTop: 2, lineHeight: 1.5 }}>
              {initialLoading
                ? 'Loading source columns…'
                : matchedRows.length > 0
                ? `${matchedRows.length} can re-bind automatically. ${rows.length - matchedRows.length} need review.`
                : `Review each binding manually — no automatic same-type match was found.`}
            </div>
            {lastResultMessage && (
              <div
                style={{
                  marginTop: 6,
                  fontSize: 12,
                  color: lastResultMessage.startsWith('Failed') ? '#cf222e' : SUCCESS,
                  fontWeight: 500,
                }}
              >
                {lastResultMessage}
              </div>
            )}
            {(bulkError || ackError) && (
              <div style={{ marginTop: 6, fontSize: 12, color: '#cf222e', fontWeight: 500 }}>
                {bulkError ?? ackError}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-expanded={!collapsed}
            style={{
              flexShrink: 0,
              padding: 4,
              border: 'none',
              background: 'transparent',
              cursor: 'pointer',
              color: 'var(--ws-text-secondary, #57606a)',
              borderRadius: 4,
            }}
            title={collapsed ? 'Expand' : 'Collapse'}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" style={{ transform: collapsed ? 'rotate(0deg)' : 'rotate(180deg)', transition: 'transform 0.15s' }}>
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>
        </header>

        {/* Body */}
        {!collapsed && (
          <>
            <div style={{ background: 'var(--ws-bg-elevated, #fff)' }}>
              {rows.map((row) => (
                <BulkRow
                  key={row.property.id}
                  row={row}
                  applying={bulkApplying}
                  onApply={async () => {
                    if (!row.topSuggestion || !row.topSuggestion.sameCompatGroup) return;
                    resetBulk();
                    setLastResultMessage(null);
                    const result = await rebindMany(objectTypeId, [
                      {
                        propertyId: row.property.id,
                        newColumnName: row.topSuggestion.name,
                        newSourceDatasetId:
                          row.topSuggestion.datasetId !==
                          (row.property.source_dataset_id ?? null)
                            ? row.topSuggestion.datasetId
                            : null,
                      },
                    ]);
                    if (result && result.applied.length === 1) {
                      onResolved();
                      setLastResultMessage(`Re-bound ${row.property.display_name}.`);
                    } else if (result?.failed[0]) {
                      setLastResultMessage(`Failed: ${result.failed[0].error}`);
                    }
                  }}
                  onOpenPicker={() => {
                    resetBulk();
                    setPickerForRow(row);
                  }}
                />
              ))}
            </div>

            {/* Footer */}
            <footer
              style={{
                padding: '10px 16px',
                background: 'var(--ws-bg-subtle, #fafbfc)',
                borderTop: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
                display: 'flex',
                gap: 8,
                alignItems: 'center',
                flexWrap: 'wrap',
              }}
            >
              <button
                type="button"
                onClick={applyAllMatched}
                disabled={matchedRows.length === 0 || bulkApplying || initialLoading}
                style={{
                  padding: '7px 14px',
                  fontSize: 12.5,
                  fontWeight: 600,
                  fontFamily: 'inherit',
                  border: 'none',
                  background:
                    matchedRows.length > 0 && !bulkApplying && !initialLoading
                      ? PRIMARY
                      : NEUTRAL,
                  color: '#fff',
                  borderRadius: 5,
                  cursor:
                    matchedRows.length > 0 && !bulkApplying && !initialLoading
                      ? 'pointer'
                      : 'not-allowed',
                  opacity:
                    matchedRows.length > 0 && !bulkApplying && !initialLoading
                      ? 1
                      : 0.5,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                {bulkApplying
                  ? 'Applying…'
                  : `Apply all matched (${matchedRows.length})`}
              </button>

              {!confirmAck ? (
                <button
                  type="button"
                  onClick={() => setConfirmAck(true)}
                  disabled={ackLoading}
                  title="Marks every dataset binding of this object type as healthy at the dataset's current head. Properties stay deprecated until you re-bind them."
                  style={{
                    padding: '7px 14px',
                    fontSize: 12.5,
                    fontWeight: 600,
                    fontFamily: 'inherit',
                    border: '1px solid var(--ws-border, rgba(0,0,0,0.12))',
                    background: 'var(--ws-bg-elevated, #fff)',
                    color: 'var(--ws-text, #24292f)',
                    borderRadius: 5,
                    cursor: ackLoading ? 'not-allowed' : 'pointer',
                    opacity: ackLoading ? 0.6 : 1,
                  }}
                >
                  Acknowledge all bindings…
                </button>
              ) : (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '4px 8px',
                    background: 'rgba(207,34,46,0.05)',
                    border: '1px solid rgba(207,34,46,0.18)',
                    borderRadius: 5,
                  }}
                >
                  <span style={{ fontSize: 11.5, color: 'var(--ws-text, #24292f)' }}>
                    Accepts every dataset binding of this object type at head — properties stay deprecated. Sure?
                  </span>
                  <button
                    type="button"
                    onClick={handleAcknowledgeAll}
                    disabled={ackLoading}
                    style={{
                      padding: '4px 10px',
                      fontSize: 11.5,
                      fontWeight: 600,
                      fontFamily: 'inherit',
                      border: 'none',
                      background: '#cf222e',
                      color: '#fff',
                      borderRadius: 4,
                      cursor: ackLoading ? 'not-allowed' : 'pointer',
                      opacity: ackLoading ? 0.6 : 1,
                    }}
                  >
                    {ackLoading ? '…' : 'Yes, acknowledge'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmAck(false)}
                    disabled={ackLoading}
                    style={{
                      padding: '4px 10px',
                      fontSize: 11.5,
                      fontFamily: 'inherit',
                      border: '1px solid var(--ws-border, rgba(0,0,0,0.12))',
                      background: 'transparent',
                      color: 'var(--ws-text-secondary, #57606a)',
                      borderRadius: 4,
                      cursor: 'pointer',
                    }}
                  >
                    Cancel
                  </button>
                </span>
              )}

              {!confirmAck && initialLoading && (
                <span style={{ fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)' }}>
                  Computing suggestions…
                </span>
              )}
            </footer>
          </>
        )}
      </section>

      {pickerForRow && (
        <RebindPicker
          oldColumnName={pickerForRow.property.column_name}
          oldDataType={pickerForRow.property.data_type}
          mappedColumnNames={
            new Set(
              properties
                .filter((p) => p.id !== pickerForRow.property.id && p.column_name)
                .map((p) => p.column_name),
            )
          }
          candidates={candidates}
          loadingCandidates={initialLoading}
          totalDatasets={backingDatasets.length}
          onConfirm={handlePickerConfirm}
          onCancel={() => {
            setPickerForRow(null);
            resetBulk();
          }}
          applying={bulkApplying}
          error={bulkError}
        />
      )}
    </>
  );
}

// ──────────────────────────────────────────────────────────────────

function BulkRow({
  row,
  applying,
  onApply,
  onOpenPicker,
}: {
  row: DeprecatedRow;
  applying: boolean;
  onApply: () => void;
  onOpenPicker: () => void;
}) {
  const { property, topSuggestion } = row;
  const canQuickApply = !!topSuggestion && topSuggestion.sameCompatGroup;
  const sourceWasDataset = property.source_dataset_id ?? null;

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'minmax(180px, 1fr) auto minmax(180px, 1fr) auto',
        alignItems: 'center',
        gap: 12,
        padding: '10px 16px',
        borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.05))',
        fontSize: 12.5,
      }}
    >
      {/* From */}
      <div style={{ minWidth: 0 }}>
        <div
          style={{
            fontSize: 12.5,
            color: 'var(--ws-text, #24292f)',
            fontWeight: 500,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {property.display_name}
        </div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            fontSize: 11,
            color: 'var(--ws-text-secondary, #57606a)',
            marginTop: 1,
          }}
        >
          {renderDataTypeIcon(property.data_type, 11)}
          <span
            style={{
              fontFamily: "'SF Mono','Menlo','Consolas',monospace",
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {property.column_name}
          </span>
        </div>
        {property.deprecated_at && (
          <div style={{ fontSize: 10.5, color: AMBER, marginTop: 1 }}>
            deprecated {formatRelativeTime(property.deprecated_at)}
          </div>
        )}
      </div>

      {/* Arrow */}
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={NEUTRAL} strokeWidth="2.2" strokeLinecap="round" style={{ flexShrink: 0 }}>
        <path d="M5 12h14M13 5l7 7-7 7" />
      </svg>

      {/* To */}
      <div style={{ minWidth: 0 }}>
        {topSuggestion ? (
          <>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 12.5,
                color: 'var(--ws-text, #24292f)',
                fontWeight: 500,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {renderDataTypeIcon(topSuggestion.type, 12)}
              <span
                style={{
                  fontFamily: "'SF Mono','Menlo','Consolas',monospace",
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {topSuggestion.name}
              </span>
              {!topSuggestion.sameCompatGroup && (
                <span
                  style={{
                    fontSize: 9.5,
                    fontWeight: 700,
                    letterSpacing: '0.04em',
                    textTransform: 'uppercase',
                    padding: '1px 5px',
                    borderRadius: 3,
                    background: 'rgba(217,130,43,0.12)',
                    color: AMBER,
                  }}
                >
                  Type ≠
                </span>
              )}
              {topSuggestion.sameCompatGroup &&
                topSuggestion.reasons.includes('exact-name') && (
                  <span
                    style={{
                      fontSize: 9.5,
                      fontWeight: 700,
                      letterSpacing: '0.04em',
                      textTransform: 'uppercase',
                      padding: '1px 5px',
                      borderRadius: 3,
                      background: 'rgba(26,127,55,0.1)',
                      color: SUCCESS,
                    }}
                  >
                    Same name
                  </span>
                )}
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 10.5,
                color: 'var(--ws-text-secondary, #57606a)',
                marginTop: 1,
              }}
            >
              {renderDatasetIcon(10)}
              <span
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {topSuggestion.datasetName ?? 'dataset'}
                {topSuggestion.datasetId !== sourceWasDataset && ' · cross-dataset'}
              </span>
            </div>
          </>
        ) : (
          <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)' }}>
            No automatic match
          </div>
        )}
      </div>

      {/* Action */}
      <div style={{ flexShrink: 0 }}>
        {canQuickApply ? (
          <button
            type="button"
            onClick={onApply}
            disabled={applying}
            style={{
              padding: '5px 11px',
              fontSize: 11.5,
              fontWeight: 600,
              fontFamily: 'inherit',
              border: 'none',
              background: SUCCESS,
              color: '#fff',
              borderRadius: 4,
              cursor: applying ? 'not-allowed' : 'pointer',
              opacity: applying ? 0.6 : 1,
            }}
          >
            Apply
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenPicker}
            disabled={applying}
            style={{
              padding: '5px 11px',
              fontSize: 11.5,
              fontWeight: 600,
              fontFamily: 'inherit',
              border: '1px solid var(--ws-border, rgba(0,0,0,0.12))',
              background: 'var(--ws-bg-elevated, #fff)',
              color: 'var(--ws-text, #24292f)',
              borderRadius: 4,
              cursor: applying ? 'not-allowed' : 'pointer',
              opacity: applying ? 0.6 : 1,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            {topSuggestion ? 'Review' : 'Pick column'}
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        )}
      </div>
    </div>
  );
}
