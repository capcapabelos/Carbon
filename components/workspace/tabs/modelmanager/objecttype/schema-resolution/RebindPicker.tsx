// components/workspace/tabs/modelmanager/objecttype/schema-resolution/RebindPicker.tsx
//
// Modal column picker for property re-binding. Mirrors the affordances
// of the PK picker (PropertySidebar.pkPickerPopover) but adapted to
// the rebind contract:
//
//   · Smart suggestions tier — top 3 by computeRebindSuggestions
//     (same name, similar name, type-group match).
//   · Browse all tier — every candidate column across every backing
//     dataset, filtered/grouped so the user can scan deliberately.
//   · Cross-compatGroup picks require an explicit confirmation step;
//     the picker surfaces the type delta in the right-hand detail
//     pane so the user sees what they're committing to before they
//     click apply.
//
// The picker itself is render-only — it doesn't POST. The parent
// owns the `useRebindProperty` hook + post-success state changes
// (refresh sidebar, toast, etc.).

'use client';

import React, { useMemo, useState } from 'react';
import { renderDataTypeIcon } from '../IconColorPicker';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import {
  computeRebindSuggestions,
  type CandidateColumn,
  type ScoredCandidate,
} from '@/lib/datasets/computeRebindSuggestions';

const AMBER = '#d9822b';
const AMBER_BG_SOFT = 'rgba(217, 130, 43, 0.06)';
const AMBER_BORDER = 'rgba(217, 130, 43, 0.22)';
const PRIMARY = '#2d72d2';
const SUCCESS = '#1a7f37';

export interface RebindPickerProps {
  /** The deprecated property's previous binding. */
  oldColumnName: string;
  oldDataType: string;
  /** column_names already used by other properties on the same OT. */
  mappedColumnNames: Set<string>;
  /** Candidates — typically the union of every backing dataset's
   *  current columns. Provided by useRebindCandidates. */
  candidates: CandidateColumn[];
  loadingCandidates?: boolean;
  /** Optional: indicate which datasets the OT is linked to so the
   *  empty/loading copy stays informative. */
  totalDatasets?: number;
  /** Fires when the user picks + confirms. The parent wires this to
   *  useRebindProperty.rebind. */
  onConfirm: (pick: ScoredCandidate) => void;
  onCancel: () => void;
  /** Outer-state busy flag (set when the parent is mid-RPC). Locks
   *  the picker so the user can't double-submit. */
  applying?: boolean;
  /** Server-side error message from useRebindProperty; rendered in
   *  the footer when present. */
  error?: string | null;
}

export default function RebindPicker(props: RebindPickerProps) {
  const {
    oldColumnName,
    oldDataType,
    mappedColumnNames,
    candidates,
    loadingCandidates,
    totalDatasets,
    onConfirm,
    onCancel,
    applying,
    error,
  } = props;

  const [hoveredName, setHoveredName] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  // Compute suggestions once per candidates payload — pure derivation.
  const suggestion = useMemo(
    () =>
      computeRebindSuggestions({
        oldColumnName,
        oldDataType,
        candidates,
        mappedColumnNames,
        selfColumnName: oldColumnName,
        topN: 3,
      }),
    [oldColumnName, oldDataType, candidates, mappedColumnNames],
  );

  const filteredAll = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return suggestion.all;
    return suggestion.all.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.type.toLowerCase().includes(q) ||
        (c.datasetName ?? '').toLowerCase().includes(q),
    );
  }, [search, suggestion.all]);

  const candidateKey = (c: ScoredCandidate) => `${c.datasetId}::${c.name}`;
  const selected = useMemo(
    () => suggestion.all.find((c) => candidateKey(c) === selectedKey) ?? null,
    [suggestion.all, selectedKey],
  );

  const hovered = useMemo(() => {
    if (!hoveredName) return selected;
    return suggestion.all.find((c) => candidateKey(c) === hoveredName) ?? selected;
  }, [hoveredName, selected, suggestion.all]);

  const canConfirm =
    !!selected && !selected.isSelf && !selected.conflicts && !applying;

  return (
    <div
      role="dialog"
      aria-label="Re-bind property to a new column"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9998,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'rgba(15, 18, 24, 0.4)',
        backdropFilter: 'blur(2px)',
      }}
      onClick={onCancel}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 720,
          maxWidth: '94vw',
          maxHeight: '88vh',
          background: 'var(--ws-bg-elevated, #fff)',
          borderRadius: 10,
          border: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
          boxShadow: '0 12px 36px rgba(0,0,0,0.18)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '14px 18px',
            borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
            display: 'flex',
            alignItems: 'flex-start',
            gap: 12,
          }}
        >
          <div
            style={{
              flexShrink: 0,
              width: 32,
              height: 32,
              borderRadius: 6,
              background: AMBER_BG_SOFT,
              border: `1px solid ${AMBER_BORDER}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={AMBER} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
              <line x1="12" y1="9" x2="12" y2="13" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text, #24292f)' }}>
              Re-bind property to a new column
            </div>
            <div style={{ fontSize: 12, color: 'var(--ws-text-secondary, #57606a)', marginTop: 3, lineHeight: 1.45 }}>
              Was bound to{' '}
              <span style={{ fontFamily: "'SF Mono','Menlo','Consolas',monospace", color: 'var(--ws-text, #24292f)' }}>
                {oldColumnName}
              </span>
              {' '}({oldDataType}). Pick a new column from one of the backing datasets.
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel"
            style={{
              flexShrink: 0,
              padding: 4,
              border: 'none',
              background: 'transparent',
              cursor: 'pointer',
              color: 'var(--ws-text-tertiary, #8b949e)',
              borderRadius: 4,
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Body — two-pane */}
        <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
          {/* Left: list */}
          <div
            style={{
              flex: 1,
              minWidth: 0,
              borderRight: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            <div
              style={{
                padding: '10px 14px',
                borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
                background: 'var(--ws-bg-subtle, #fafbfc)',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="2" strokeLinecap="round">
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                autoFocus
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search columns…"
                style={{
                  flex: 1,
                  border: 'none',
                  background: 'transparent',
                  fontSize: 13,
                  fontFamily: 'inherit',
                  color: 'var(--ws-text, #24292f)',
                  outline: 'none',
                }}
              />
            </div>

            <div style={{ flex: 1, overflowY: 'auto' }}>
              {/* Smart suggestions */}
              {!search.trim() && suggestion.top.length > 0 && (
                <>
                  <SectionHeader
                    label="Suggested"
                    hint={`${suggestion.top.length} match${suggestion.top.length === 1 ? '' : 'es'}`}
                  />
                  {suggestion.top.map((c) => (
                    <CandidateRow
                      key={candidateKey(c)}
                      candidate={c}
                      selected={selectedKey === candidateKey(c)}
                      hovered={hoveredName === candidateKey(c)}
                      onSelect={() => setSelectedKey(candidateKey(c))}
                      onHover={(over) =>
                        setHoveredName(over ? candidateKey(c) : null)
                      }
                      isSuggestion
                    />
                  ))}
                </>
              )}

              {/* Browse all */}
              <SectionHeader
                label={search.trim() ? 'Search results' : 'All columns'}
                hint={
                  loadingCandidates
                    ? 'loading…'
                    : `${filteredAll.length} of ${suggestion.all.length}`
                }
              />
              {loadingCandidates && filteredAll.length === 0 ? (
                <div style={{ padding: '24px 14px', fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)', textAlign: 'center' }}>
                  Loading columns from {totalDatasets ?? '…'} dataset
                  {totalDatasets === 1 ? '' : 's'}…
                </div>
              ) : filteredAll.length === 0 ? (
                <div style={{ padding: '24px 14px', fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)', textAlign: 'center' }}>
                  No matching columns.
                </div>
              ) : (
                filteredAll.map((c) => (
                  <CandidateRow
                    key={candidateKey(c)}
                    candidate={c}
                    selected={selectedKey === candidateKey(c)}
                    hovered={hoveredName === candidateKey(c)}
                    onSelect={() => setSelectedKey(candidateKey(c))}
                    onHover={(over) =>
                      setHoveredName(over ? candidateKey(c) : null)
                    }
                  />
                ))
              )}
            </div>
          </div>

          {/* Right: detail */}
          <div
            style={{
              width: 280,
              flexShrink: 0,
              padding: '14px 16px',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              overflowY: 'auto',
              background: 'var(--ws-bg-subtle, #fafbfc)',
            }}
          >
            {hovered ? (
              <DetailPane
                candidate={hovered}
                oldColumnName={oldColumnName}
                oldDataType={oldDataType}
              />
            ) : (
              <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)', paddingTop: 40, textAlign: 'center' }}>
                Hover or select a column to see its details and the rebind impact.
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '12px 18px',
            borderTop: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            background: 'var(--ws-bg, #fafbfc)',
          }}
        >
          <div style={{ flex: 1, fontSize: 12, minWidth: 0 }}>
            {error ? (
              <span style={{ color: '#cf222e', fontWeight: 500 }}>
                {error}
              </span>
            ) : selected?.conflicts ? (
              <span style={{ color: '#cf222e' }}>
                That column already backs another property. Pick a different one.
              </span>
            ) : selected?.isSelf ? (
              <span style={{ color: 'var(--ws-text-tertiary, #8b949e)' }}>
                That's the property's current binding — pick a different column.
              </span>
            ) : selected && !selected.sameCompatGroup ? (
              <span style={{ color: AMBER, fontWeight: 500 }}>
                Cross-type rebind: {oldDataType} → {selected.type}. Existing values may need coercion.
              </span>
            ) : selected ? (
              <span style={{ color: 'var(--ws-text-secondary, #57606a)' }}>
                Will rebind to{' '}
                <span style={{ fontFamily: "'SF Mono','Menlo','Consolas',monospace", color: 'var(--ws-text, #24292f)' }}>
                  {selected.name}
                </span>{' '}
                in <span style={{ fontWeight: 500 }}>{selected.datasetName ?? 'dataset'}</span>.
              </span>
            ) : (
              <span style={{ color: 'var(--ws-text-tertiary, #8b949e)' }}>
                Select a column to apply.
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={applying}
            style={{
              padding: '7px 14px',
              fontSize: 13,
              fontFamily: 'inherit',
              border: '1px solid var(--ws-border, rgba(0,0,0,0.12))',
              background: 'var(--ws-bg-elevated, #fff)',
              color: 'var(--ws-text, #24292f)',
              borderRadius: 6,
              cursor: applying ? 'not-allowed' : 'pointer',
              opacity: applying ? 0.6 : 1,
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => selected && onConfirm(selected)}
            disabled={!canConfirm}
            style={{
              padding: '7px 14px',
              fontSize: 13,
              fontWeight: 600,
              fontFamily: 'inherit',
              border: 'none',
              background: canConfirm ? PRIMARY : '#8b949e',
              color: '#fff',
              borderRadius: 6,
              cursor: canConfirm ? 'pointer' : 'not-allowed',
              opacity: canConfirm ? 1 : 0.6,
            }}
          >
            {applying ? 'Applying…' : 'Re-bind'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// Subcomponents
// ──────────────────────────────────────────────────────────────────

function SectionHeader({ label, hint }: { label: string; hint?: string }) {
  return (
    <div
      style={{
        padding: '8px 14px 6px',
        fontSize: 10,
        fontWeight: 700,
        letterSpacing: '0.06em',
        textTransform: 'uppercase',
        color: 'var(--ws-text-tertiary, #8b949e)',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'baseline',
      }}
    >
      <span>{label}</span>
      {hint && (
        <span style={{ fontWeight: 500, letterSpacing: 0, textTransform: 'none' }}>
          {hint}
        </span>
      )}
    </div>
  );
}

function CandidateRow({
  candidate,
  selected,
  hovered,
  onSelect,
  onHover,
  isSuggestion,
}: {
  candidate: ScoredCandidate;
  selected: boolean;
  hovered: boolean;
  onSelect: () => void;
  onHover: (over: boolean) => void;
  isSuggestion?: boolean;
}) {
  const disabled = candidate.isSelf || candidate.conflicts;
  const tag = pickReasonTag(candidate);

  return (
    <div
      role="option"
      aria-selected={selected}
      aria-disabled={disabled}
      onClick={() => !disabled && onSelect()}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '8px 14px',
        fontSize: 13,
        cursor: disabled ? 'not-allowed' : 'pointer',
        background: selected
          ? 'rgba(45,114,210,0.08)'
          : hovered
          ? 'var(--ws-bg-hover, rgba(0,0,0,0.03))'
          : 'transparent',
        borderLeft: selected ? `2px solid ${PRIMARY}` : '2px solid transparent',
        opacity: disabled ? 0.55 : 1,
      }}
    >
      <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
        {renderDataTypeIcon(candidate.type, 14)}
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontFamily: "'SF Mono','Menlo','Consolas',monospace",
            fontSize: 12.5,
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
            color: 'var(--ws-text-tertiary, #8b949e)',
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
      {isSuggestion && !disabled && !tag && (
        <span style={{ flexShrink: 0, color: SUCCESS, display: 'flex' }}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
            <polyline points="20 6 9 17 4 12" />
          </svg>
        </span>
      )}
    </div>
  );
}

function pickReasonTag(c: ScoredCandidate): { label: string; color: string; bg: string } | null {
  if (c.isSelf) return { label: 'Current', color: '#57606a', bg: 'rgba(139,148,158,0.16)' };
  if (c.conflicts) return { label: 'In use', color: '#cf222e', bg: 'rgba(207,34,46,0.1)' };
  if (c.reasons.includes('exact-name')) return { label: 'Same name', color: SUCCESS, bg: 'rgba(26,127,55,0.1)' };
  if (c.reasons.includes('near-name')) return { label: 'Near name', color: SUCCESS, bg: 'rgba(26,127,55,0.1)' };
  if (c.reasons.includes('similar-name')) return { label: 'Similar', color: PRIMARY, bg: 'rgba(45,114,210,0.1)' };
  if (c.reasons.includes('name-overlap')) return { label: 'Overlap', color: PRIMARY, bg: 'rgba(45,114,210,0.1)' };
  if (!c.sameCompatGroup && c.reasons.includes('cross-type-group'))
    return { label: 'Type ≠', color: AMBER, bg: 'rgba(217,130,43,0.12)' };
  return null;
}

function DetailPane({
  candidate,
  oldColumnName,
  oldDataType,
}: {
  candidate: ScoredCandidate;
  oldColumnName: string;
  oldDataType: string;
}) {
  return (
    <>
      <div>
        <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--ws-text-tertiary, #8b949e)', marginBottom: 4 }}>
          Pick
        </div>
        <div style={{ fontFamily: "'SF Mono','Menlo','Consolas',monospace", fontSize: 13, color: 'var(--ws-text, #24292f)', wordBreak: 'break-all', fontWeight: 600 }}>
          {candidate.name}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 6, fontSize: 12, color: 'var(--ws-text, #24292f)' }}>
          {renderDataTypeIcon(candidate.type, 13)}
          <span>{candidate.type}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 4, fontSize: 11, color: 'var(--ws-text-secondary, #57606a)' }}>
          {renderDatasetIcon(11)}
          <span>{candidate.datasetName ?? 'dataset'}</span>
        </div>
      </div>

      <div>
        <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--ws-text-tertiary, #8b949e)', marginBottom: 4 }}>
          Replaces
        </div>
        <div style={{ fontFamily: "'SF Mono','Menlo','Consolas',monospace", fontSize: 12.5, color: 'var(--ws-text, #24292f)', wordBreak: 'break-all' }}>
          {oldColumnName}
        </div>
        <div style={{ fontSize: 11, color: 'var(--ws-text-secondary, #57606a)', marginTop: 3 }}>
          {oldDataType}
        </div>
      </div>

      <div
        style={{
          padding: '8px 10px',
          borderRadius: 6,
          border: `1px solid ${candidate.sameCompatGroup ? 'rgba(26,127,55,0.2)' : AMBER_BORDER}`,
          background: candidate.sameCompatGroup ? 'rgba(26,127,55,0.06)' : AMBER_BG_SOFT,
          fontSize: 11,
          lineHeight: 1.45,
          color: 'var(--ws-text, #24292f)',
        }}
      >
        <div style={{ fontWeight: 600, color: candidate.sameCompatGroup ? SUCCESS : AMBER, marginBottom: 3 }}>
          {candidate.isSelf
            ? 'Identical binding'
            : candidate.conflicts
            ? 'Already in use'
            : candidate.sameCompatGroup
            ? 'Compatible'
            : 'Cross-type rebind'}
        </div>
        {candidate.isSelf
          ? `This is the property's current source column.`
          : candidate.conflicts
          ? 'A different property already backs this column. Re-bind that one first if you need to swap them.'
          : candidate.sameCompatGroup
          ? 'Type group matches — existing queries continue to resolve without coercion.'
          : `${oldDataType} and ${candidate.type} are in different compatibility groups. Stored values may need coercion or appear as null when the type can't be cast.`}
      </div>

      {candidate.sampleValues && candidate.sampleValues.length > 0 && (
        <div>
          <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--ws-text-tertiary, #8b949e)', marginBottom: 4 }}>
            Sample values
          </div>
          {candidate.sampleValues.slice(0, 4).map((v, i) => (
            <div
              key={i}
              style={{
                fontSize: 11,
                fontFamily: "'SF Mono','Menlo','Consolas',monospace",
                color: 'var(--ws-text-secondary, #57606a)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {v === null || v === undefined ? (
                <em style={{ color: '#8b949e' }}>null</em>
              ) : (
                String(v)
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
