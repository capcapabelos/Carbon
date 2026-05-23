'use client';

import React, { useCallback, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { keys } from '@/lib/query/keys';
import type { ModelAlias, ModelVersion } from '@/lib/ml/registry';
import { useModelAliases } from './useModelAliases';
import AliasChip from './AliasChip';
import PromoteVersionModal from './PromoteVersionModal';
import ArchiveVersionDialog from './ArchiveVersionDialog';
import CompareVersionsModal from './CompareVersionsModal';
import s from './mlModelWizard.module.css';

// ─────────────────────────────────────────────────────────────────────
// VersionsList — fetches and renders every version of one model.
// Used by:
//   • MLModelDetail Overview (main pane, when versions.length > 0)
//   • UploadArtifactTab ("Available versions" section)
//
// Polling: 5 s while any version is non-terminal so freshly-uploaded
// rows visibly flip to `ready`; stops once everything is terminal.
//
// Operations (Phase 5):
//   • Show archived toggle (default off) — archived versions live
//     forever in the registry; hiding by default keeps the list
//     focused on operationally-relevant rows.
//   • Archive (ready row) / Discard (failed row) actions, both
//     routed through ArchiveVersionDialog → POST /transition.
//   • Alias-block safety: archiving a version that has an alias
//     pointing at it is rejected client-side before opening the
//     dialog. User must remove the alias from Live deployment first.
// ─────────────────────────────────────────────────────────────────────

interface Props {
  modelNameOrId: string;
  /** Hide the section header so the listing can be embedded inside a
   *  card that already has its own title. */
  bare?: boolean;
}

interface ListResponse {
  versions: ModelVersion[];
}

type ArchiveTarget = { version: ModelVersion; flavor: 'archive' | 'discard' };

function humanBytes(n: number | null): string {
  if (n == null) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

function relativeTime(iso: string): string {
  try {
    const date = new Date(iso);
    const sec = Math.floor((Date.now() - date.getTime()) / 1000);
    if (sec < 60) return 'just now';
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}h ago`;
    const day = Math.floor(hr / 24);
    return `${day}d ago`;
  } catch { return ''; }
}

function shortHash(h: string | null): string {
  if (!h) return '—';
  return h.length > 12 ? `${h.slice(0, 12)}…` : h;
}

// Short human-friendly label for the adapter, shown as a chip on the
// version row. Keeps the row scannable: "CatBoost · classifier" beats
// "catboost_classifier" visually.
function algorithmLabel(algo: string | null): string | null {
  if (!algo) return null;
  const map: Record<string, string> = {
    xgboost_classifier:                 'XGBoost classifier',
    xgboost_regressor:                  'XGBoost regressor',
    lightgbm_classifier:                'LightGBM classifier',
    lightgbm_regressor:                 'LightGBM regressor',
    catboost_classifier:                'CatBoost classifier',
    catboost_regressor:                 'CatBoost regressor',
    sklearn_logistic:                   'sklearn logistic',
    sklearn_linear_regression:          'sklearn linear',
    sklearn_random_forest_classifier:   'sklearn RF classifier',
    sklearn_random_forest_regressor:    'sklearn RF regressor',
    kmeans:                             'k-means',
    isolation_forest:                   'isolation forest',
  };
  return map[algo] ?? algo;
}

function StatusBadge({ status }: { status: ModelVersion['status'] }) {
  const cls = s[`versionStatusBadge_${status}`] ?? '';
  const label = status === 'ready' ? 'Ready'
              : status === 'validating' ? 'Validating'
              : status === 'uploading' ? 'Uploading'
              : 'Failed';
  return (
    <span className={`${s.versionStatusBadge} ${cls}`}>
      <span className={s.versionStatusDot} />
      {label}
    </span>
  );
}

function ArchivedBadge() {
  return (
    <span className={`${s.versionStatusBadge} ${s.versionStatusBadge_archived}`}>
      <span className={s.versionStatusDot} />
      Archived
    </span>
  );
}

/** Schema summary chip — "3in 1out" with full field details in the
 *  hover title. Surfaced inline so the user can verify their model's
 *  signature matches what they expect without opening a drawer. */
function SignatureChip({ signature }: { signature: ModelVersion['signature'] }) {
  const inCount  = signature.inputs.length;
  const outCount = signature.outputs.length;
  const tooltip = [
    inCount  > 0 ? `Inputs:\n  ${signature.inputs.map((f) => `${f.name}: ${f.type}${f.optional || f.nullable ? '?' : ''}`).join('\n  ')}`  : null,
    outCount > 0 ? `Outputs:\n  ${signature.outputs.map((f) => `${f.name}: ${f.type}`).join('\n  ')}` : null,
  ].filter(Boolean).join('\n\n');
  return (
    <span className={s.versionSignatureChip} title={tooltip}>
      {inCount}in · {outCount}out
    </span>
  );
}

export default function VersionsList({ modelNameOrId, bare }: Props) {
  const [promoting, setPromoting] = useState<ModelVersion | null>(null);
  const [archiving, setArchiving] = useState<ArchiveTarget | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  // Selection for the Compare modal. Cap at 2 — side-by-side stays
  // readable; MLflow allows N but we don't need that yet.
  const [compareSelection, setCompareSelection] = useState<Set<string>>(new Set());
  const [compareOpen, setCompareOpen] = useState(false);
  const { aliases } = useModelAliases(modelNameOrId);

  // version_id → aliases pointing at it (1+). Used to render chips inline
  // AND to short-circuit Archive on aliased rows (Foundry-strict safety).
  const aliasesByVersionId = useMemo(() => {
    const m = new Map<string, ModelAlias[]>();
    for (const a of aliases) {
      const arr = m.get(a.versionId) ?? [];
      arr.push(a);
      m.set(a.versionId, arr);
    }
    return m;
  }, [aliases]);

  const query = useQuery({
    queryKey: keys.ml.versions.list(modelNameOrId),
    enabled: !!modelNameOrId && modelNameOrId !== 'dev-stub',
    staleTime: 1_000,
    refetchIntervalInBackground: false,
    refetchInterval: (q) => {
      const list = (q.state.data as ModelVersion[] | undefined) ?? [];
      const hasActive = list.some(
        (v) => v.status === 'uploading' || v.status === 'validating',
      );
      return hasActive ? 5_000 : false;
    },
    queryFn: async (): Promise<ModelVersion[]> => {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelNameOrId)}/versions`,
      );
      if (res.status === 404) return [];
      if (!res.ok) {
        const body = await res.json().catch(() => ({} as any));
        throw new Error(body?.message || `versions list failed (${res.status})`);
      }
      const data: ListResponse = await res.json();
      return data.versions ?? [];
    },
  });

  const allVersions = query.data ?? [];
  const archivedCount = allVersions.filter((v) => v.stage === 'archived').length;
  const versions = showArchived
    ? allVersions
    : allVersions.filter((v) => v.stage !== 'archived');

  const handlePromote = useCallback((v: ModelVersion) => {
    setPromoting(v);
  }, []);

  const handleArchive = useCallback((v: ModelVersion) => {
    const chips = aliasesByVersionId.get(v.id) ?? [];
    if (chips.length > 0) {
      // Alias-block safety: force explicit alias removal before retiring
      // a serving version. Avoids the confusing "@production points to
      // an archived row" state.
      toast.error('Remove aliases first', {
        description: `v${v.version} is aliased by ${chips.map((c) => c.alias).join(', ')}. Remove from the Live deployment tab.`,
        duration: 5000,
      });
      return;
    }
    setArchiving({ version: v, flavor: 'archive' });
  }, [aliasesByVersionId]);

  const handleDiscard = useCallback((v: ModelVersion) => {
    setArchiving({ version: v, flavor: 'discard' });
  }, []);

  const toggleCompare = useCallback((id: string) => {
    setCompareSelection((cur) => {
      const next = new Set(cur);
      if (next.has(id)) {
        next.delete(id);
      } else if (next.size < 2) {
        next.add(id);
      } else {
        // Replace oldest selection — keeps the cap at 2 without
        // forcing the user to uncheck manually.
        const oldest = next.values().next().value as string;
        next.delete(oldest);
        next.add(id);
      }
      return next;
    });
  }, []);

  const compareVersions = useMemo(() => {
    if (compareSelection.size !== 2) return null;
    const ids = Array.from(compareSelection);
    const a = allVersions.find((v) => v.id === ids[0]);
    const b = allVersions.find((v) => v.id === ids[1]);
    if (!a || !b) return null;
    // Order by version number ascending so left is always the older.
    return a.version < b.version ? { left: a, right: b } : { left: b, right: a };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- allVersions is the source of truth
  }, [compareSelection, query.data]);

  if (query.isLoading) {
    return (
      <div className={s.versionsCard}>
        <div className={s.versionsEmpty}>Loading versions…</div>
      </div>
    );
  }

  return (
    <div className={s.versionsCard}>
      {!bare && (
        <div className={s.versionsHeader}>
          <span className={s.versionsTitle}>
            Available versions <span className={s.versionsCount}>({versions.length})</span>
          </span>
        </div>
      )}

      {/* Filter row + compare bar. Renders when there's something to
          show (archived rows hidden, OR ≥1 selection for compare). */}
      {(archivedCount > 0 || compareSelection.size > 0) && (
        <div className={s.versionsFilterRow}>
          {archivedCount > 0 ? (
            <label className={s.versionsFilterToggle}>
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => setShowArchived(e.target.checked)}
              />
              <span>Show archived</span>
            </label>
          ) : <span />}
          <div className={s.versionsFilterRight}>
            {!showArchived && archivedCount > 0 && (
              <span className={s.versionsHiddenCount}>
                {archivedCount} archived hidden
              </span>
            )}
            {compareSelection.size > 0 && (
              <>
                <span className={s.versionsHiddenCount}>
                  {compareSelection.size}/2 selected to compare
                </span>
                <button
                  type="button"
                  className={s.versionsCompareBtn}
                  onClick={() => setCompareOpen(true)}
                  disabled={compareSelection.size !== 2}
                >
                  Compare
                </button>
                <button
                  type="button"
                  className={s.versionsClearBtn}
                  onClick={() => setCompareSelection(new Set())}
                >
                  Clear
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {versions.length === 0 ? (
        <div className={s.versionsEmpty}>
          {allVersions.length === 0 ? 'No versions yet.' : 'No active versions — all archived.'}
        </div>
      ) : (
        <div className={s.versionRows}>
          {versions.map((v) => {
            const chips = aliasesByVersionId.get(v.id) ?? [];
            const isArchived = v.stage === 'archived';
            const isSelected = compareSelection.has(v.id);
            return (
              <div key={v.id} className={`${s.versionRow} ${isArchived ? s.versionRowArchived : ''} ${isSelected ? s.versionRowSelected : ''}`}>
                <label className={s.versionCompareCell} title="Select for comparison">
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => toggleCompare(v.id)}
                    disabled={isArchived || v.status !== 'ready'}
                  />
                </label>
                <span className={s.versionLabel}>v{v.version}</span>
                {isArchived ? <ArchivedBadge /> : <StatusBadge status={v.status} />}
                <span className={s.versionAliasCell}>
                  {chips.map((a) => (
                    <AliasChip key={a.id} alias={a.alias} title={`Updated ${relativeTime(a.updatedAt)}`} />
                  ))}
                  {v.sourceType === 'external' ? (
                    <span
                      className={s.versionExternalChip}
                      title={v.externalConfig?.url ?? 'external endpoint'}
                    >
                      external
                    </span>
                  ) : (
                    algorithmLabel(v.algorithm) && (
                      <span className={s.versionAlgorithmChip} title={v.algorithm ?? ''}>
                        {algorithmLabel(v.algorithm)}
                      </span>
                    )
                  )}
                  {(v.signature.inputs.length > 0 || v.signature.outputs.length > 0) && (
                    <SignatureChip signature={v.signature} />
                  )}
                </span>
                <span className={s.versionHash} title={v.artifactHash ?? ''}>
                  {shortHash(v.artifactHash)}
                </span>
                <span className={s.versionSize}>{humanBytes(v.sizeBytes)}</span>
                <span className={s.versionTime}>{relativeTime(v.createdAt)}</span>
                {v.failureReason ? (
                  <span className={s.versionFailureReason} title={v.failureReason}>
                    {v.failureReason.length > 60
                      ? `${v.failureReason.slice(0, 60)}…`
                      : v.failureReason}
                  </span>
                ) : <span />}
                <div className={s.versionActions}>
                  {isArchived ? (
                    <span className={s.versionArchivedMeta}>
                      retired {relativeTime(v.updatedAt)}
                    </span>
                  ) : v.status === 'ready' ? (
                    <>
                      <button
                        type="button"
                        className={s.versionPromoteBtn}
                        onClick={() => handlePromote(v)}
                      >
                        Promote
                      </button>
                      <button
                        type="button"
                        className={s.versionArchiveBtn}
                        onClick={() => handleArchive(v)}
                        title={chips.length > 0 ? 'Remove aliases first' : 'Archive this version'}
                      >
                        Archive
                      </button>
                    </>
                  ) : v.status === 'failed' ? (
                    <button
                      type="button"
                      className={s.versionDiscardBtn}
                      onClick={() => handleDiscard(v)}
                    >
                      Discard
                    </button>
                  ) : (
                    // uploading | validating — no actions yet
                    <span />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {promoting && (
        <PromoteVersionModal
          modelNameOrId={modelNameOrId}
          version={promoting}
          onClose={() => setPromoting(null)}
        />
      )}

      {archiving && (
        <ArchiveVersionDialog
          modelNameOrId={modelNameOrId}
          version={archiving.version}
          flavor={archiving.flavor}
          onClose={() => setArchiving(null)}
        />
      )}

      {compareOpen && compareVersions && (
        <CompareVersionsModal
          modelNameOrId={modelNameOrId}
          left={compareVersions.left}
          right={compareVersions.right}
          aliases={aliases}
          onClose={() => setCompareOpen(false)}
        />
      )}
    </div>
  );
}
