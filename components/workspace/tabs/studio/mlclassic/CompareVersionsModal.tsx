'use client';

import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { ModelAlias, ModelVersion } from '@/lib/ml/registry';
import { useVersionTags } from './useRegistryTags';
import AliasChip from './AliasChip';
import s from './mlModelWizard.module.css';

// ─────────────────────────────────────────────────────────────────────
// CompareVersionsModal — MLflow-style side-by-side diff of two model
// versions. Rows are attribute-by-attribute; cells where left ≠ right
// get a subtle highlight so the eye lands on the deltas first.
//
// Two versions max for now (most operational compares are A-vs-B).
// MLflow allows N; we can extend if the visual holds (it stops being
// readable past 3 columns in a sidebar-constrained modal anyway).
// ─────────────────────────────────────────────────────────────────────

interface Props {
  modelNameOrId: string;
  left: ModelVersion;
  right: ModelVersion;
  /** Aliases for the parent model, used to surface which alias points
   *  at each version. Optional — empty array works. */
  aliases: ModelAlias[];
  onClose: () => void;
}

function fmtBytes(n: number | null): string {
  if (n == null) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

function fmtHash(h: string | null): string {
  if (!h) return '—';
  return h.length > 16 ? `${h.slice(0, 16)}…` : h;
}

function fmtDate(iso: string): string {
  try { return new Date(iso).toLocaleString(); } catch { return iso; }
}

function fmtSignatureFields(fields: ModelVersion['signature']['inputs']): string {
  if (fields.length === 0) return '—';
  return fields
    .map((f) => `${f.name}: ${f.type}${f.optional || f.nullable ? '?' : ''}`)
    .join(', ');
}

function fmtTags(tags: { key: string; value: string | null }[]): string {
  if (tags.length === 0) return '—';
  return tags
    .map((t) => (t.value ? `${t.key}=${t.value}` : t.key))
    .join(', ');
}

interface RowProps {
  label: string;
  leftRaw: React.ReactNode;
  rightRaw: React.ReactNode;
  /** Hash key for diff detection. When omitted we stringify the
   *  rendered nodes — works for primitives, not arbitrary React. */
  diffKey?: (side: 'left' | 'right') => string;
  diffOverride?: boolean;
}

function Row({ label, leftRaw, rightRaw, diffKey, diffOverride }: RowProps) {
  const different =
    diffOverride !== undefined
      ? diffOverride
      : diffKey
        ? diffKey('left') !== diffKey('right')
        : String(leftRaw) !== String(rightRaw);
  const cellClass = different ? `${s.cmpCell} ${s.cmpCellDiff}` : s.cmpCell;
  return (
    <div className={s.cmpRow}>
      <div className={s.cmpRowLabel}>{label}</div>
      <div className={cellClass}>{leftRaw}</div>
      <div className={cellClass}>{rightRaw}</div>
    </div>
  );
}

export default function CompareVersionsModal({
  modelNameOrId, left, right, aliases, onClose,
}: Props) {
  // Per-version tags. Both hooks fire in parallel.
  const leftTags  = useVersionTags(modelNameOrId, left.version);
  const rightTags = useVersionTags(modelNameOrId, right.version);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (typeof document === 'undefined') return null;

  const aliasesFor = (id: string) => aliases.filter((a) => a.versionId === id);
  const aliasesLeft  = aliasesFor(left.id);
  const aliasesRight = aliasesFor(right.id);

  return createPortal(
    <div
      className={s.reviewModalOverlay}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className={s.cmpModalCard} role="dialog" aria-modal="true" aria-labelledby="cmp-modal-title">
        <div className={s.promoteModalHeader}>
          <h3 id="cmp-modal-title" className={s.promoteModalTitle}>
            Compare versions
          </h3>
          <button
            type="button"
            className={s.promoteModalCloseBtn}
            onClick={onClose}
            aria-label="Close"
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>

        <div className={s.cmpBody}>
          {/* Column headers (sticky) */}
          <div className={`${s.cmpRow} ${s.cmpRowHeader}`}>
            <div className={s.cmpRowLabel}>Attribute</div>
            <div className={s.cmpCell}><strong>v{left.version}</strong></div>
            <div className={s.cmpCell}><strong>v{right.version}</strong></div>
          </div>

          <Row label="Status"     leftRaw={left.status}     rightRaw={right.status} />
          <Row label="Stage"      leftRaw={left.stage}      rightRaw={right.stage} />
          <Row label="Source"     leftRaw={left.sourceType} rightRaw={right.sourceType} />
          <Row
            label="Algorithm"
            leftRaw={left.algorithm  ?? '—'}
            rightRaw={right.algorithm ?? '—'}
          />
          <Row
            label="Hash"
            leftRaw={<code className={s.cmpMono}>{fmtHash(left.artifactHash)}</code>}
            rightRaw={<code className={s.cmpMono}>{fmtHash(right.artifactHash)}</code>}
            diffKey={(side) => (side === 'left' ? left.artifactHash : right.artifactHash) ?? ''}
          />
          <Row
            label="Size"
            leftRaw={<code className={s.cmpMono}>{fmtBytes(left.sizeBytes)}</code>}
            rightRaw={<code className={s.cmpMono}>{fmtBytes(right.sizeBytes)}</code>}
          />
          <Row
            label="Aliases"
            leftRaw={
              aliasesLeft.length === 0
                ? '—'
                : <span className={s.cmpAliasList}>{aliasesLeft.map((a) => <AliasChip key={a.id} alias={a.alias} />)}</span>
            }
            rightRaw={
              aliasesRight.length === 0
                ? '—'
                : <span className={s.cmpAliasList}>{aliasesRight.map((a) => <AliasChip key={a.id} alias={a.alias} />)}</span>
            }
            diffKey={(side) =>
              (side === 'left' ? aliasesLeft : aliasesRight)
                .map((a) => a.alias).sort().join(',')
            }
          />
          <Row
            label="Inputs"
            leftRaw={<code className={s.cmpMono}>{fmtSignatureFields(left.signature.inputs)}</code>}
            rightRaw={<code className={s.cmpMono}>{fmtSignatureFields(right.signature.inputs)}</code>}
          />
          <Row
            label="Outputs"
            leftRaw={<code className={s.cmpMono}>{fmtSignatureFields(left.signature.outputs)}</code>}
            rightRaw={<code className={s.cmpMono}>{fmtSignatureFields(right.signature.outputs)}</code>}
          />
          <Row
            label="Tags"
            leftRaw={<code className={s.cmpMono}>{fmtTags(leftTags.tags)}</code>}
            rightRaw={<code className={s.cmpMono}>{fmtTags(rightTags.tags)}</code>}
            diffKey={(side) =>
              (side === 'left' ? leftTags.tags : rightTags.tags)
                .map((t) => `${t.key}=${t.value ?? ''}`)
                .sort()
                .join('|')
            }
          />
          <Row
            label="External URL"
            leftRaw={<code className={s.cmpMono}>{left.externalConfig?.url ?? '—'}</code>}
            rightRaw={<code className={s.cmpMono}>{right.externalConfig?.url ?? '—'}</code>}
          />
          <Row
            label="Description"
            leftRaw={left.description ?? '—'}
            rightRaw={right.description ?? '—'}
          />
          <Row
            label="Created"
            leftRaw={fmtDate(left.createdAt)}
            rightRaw={fmtDate(right.createdAt)}
          />
          <Row
            label="By"
            leftRaw={left.createdBy ?? '—'}
            rightRaw={right.createdBy ?? '—'}
          />
        </div>

        <div className={s.promoteModalFooter}>
          <button type="button" className={s.reviewModalCancelBtn} onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
