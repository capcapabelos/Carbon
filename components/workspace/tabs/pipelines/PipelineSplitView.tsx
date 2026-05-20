'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileEdit,
  Save,
  X,
  ChevronDown,
  MoreHorizontal,
  Plus,
  Trash2,
  Loader2,
  Search as SearchIcon,
} from 'lucide-react';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import PipelineConditionInput, {
  type ConditionValue,
  type ExpressionArg,
} from './PipelineConditionInput';
import PipelineEditorExitDialog from './PipelineEditorExitDialog';
import EditableArtifactTitle from './EditableArtifactTitle';
import { UpstreamChip, type UpstreamArtifactKind } from './UpstreamChip';
import {
  buildSplitSpec,
  specToConditions,
  matchModeToSpec,
  isSplitSpec,
  SPLIT_SPEC_KIND,
  type SplitSpec,
  type SplitMatchModeUI,
} from '@/lib/pipelines/splitSpec';
import { getCompatGroup, normalizeDbType } from '@/lib/types/base-types';
import { getExpression, type ExpressionDef } from '@/lib/pipelines/expressions/catalog';
import {
  getOperator,
  operatorsForGroup,
  operatorLabelFor,
  reshapeRight,
  type OperatorDef,
  type LeftCompatGroup,
} from '@/lib/pipelines/operators/catalog';
import styles from './pipelineSplitView.module.css';

interface SchemaColumn {
  name: string;
  type: string;
  nullable: boolean;
}

interface DatasetRecord {
  id: string;
  name: string;
  display_name: string | null;
  schema: SchemaColumn[] | null;
  column_count: number | null;
}

interface Props {
  datasetId: string;
  /** Pipeline that owns this Split. Required for the apply endpoint
   *  and for fetching the existing pair on re-hydration. */
  pipelineId: string;
  onClose: () => void;
  /** Fired after every apply attempt — success OR failure — so the
   *  canvas can refresh its artifact descriptor for this Split pair
   *  (typically via `splitArtifact.fetchOne(pairKey)` →
   *  `splitSync.upsert(pair)`). Mirrors how the Transformations
   *  pipeline refreshes its node regardless of apply outcome: the
   *  pair persists in 'error' state on re-apply failure, so the
   *  canvas must reflect that too. Receives the sourceDatasetId as
   *  an explicit argument so the canvas can build the pair key
   *  without depending on a captured-state closure (which would go
   *  stale if the editor closed before the apply resolved). */
  onApplied?: (sourceDatasetId: string) => void;
}

type ApplyState = 'idle' | 'success' | 'error';

interface SerializedTransformPathRow {
  id: string;
  name: string;
  source_dataset_id: string;
  output_branch?: 'matched' | 'unmatched' | null;
  widget_snapshot: unknown;
}

// `right` is a union: single ConditionValue for eq/neq/gt/…, or a list
// for variadic ops (is_one_of). Unary ops (is_null/is_not_null) keep
// whatever was last in `right` so toggling between unary and non-unary
// doesn't destroy the user's previous value.
type ConditionRight = ConditionValue | ConditionValue[];

interface Condition {
  id: string;
  left: ConditionValue;
  operatorId: string;
  right: ConditionRight;
}

const newConditionId = () => `c_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

const DEFAULT_OPERATOR_ID = 'eq';

export default function PipelineSplitView({ datasetId, pipelineId, onClose, onApplied }: Props) {
  const [dataset, setDataset] = useState<DatasetRecord | null>(null);
  const [upstream, setUpstream] = useState<{ kind: UpstreamArtifactKind; name: string; appliedAt: string | null } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [matchMode, setMatchMode] = useState<SplitMatchModeUI>('all conditions');
  const [conditions, setConditions] = useState<Condition[]>([
    { id: newConditionId(), left: null, operatorId: DEFAULT_OPERATOR_ID, right: null },
  ]);

  // Dirty + exit-dialog state. Every interactive mutation flips
  // `dirty` to true via markDirty(); the close button consults this
  // to decide whether to prompt the 3-way exit dialog (Apply & close
  // / Close without applying / Cancel) or close immediately. Mirrors
  // the contract used by PipelineJoinView so the canvas-level UX
  // stays consistent across widget editors.
  const [dirty, setDirty] = useState(false);
  const markDirty = () => setDirty(true);
  const [showExitDialog, setShowExitDialog] = useState(false);

  // Editable artifact title — populated from one of the pair's branch
  // rows after re-hydration or first Apply. `branchTpId` is the row
  // we PATCH against; the server detects pair semantics and rewrites
  // BOTH branch names atomically. Suffix (` — matched` / ` — unmatched`)
  // is stripped server-side response in EditableArtifactTitle.
  const [artifactName, setArtifactName] = useState<string>('');
  const [branchTpId, setBranchTpId] = useState<string | null>(null);

  // Apply lifecycle — Foundry-style fire-and-forget. `running` is a
  // brief in-flight window between POST and response; we don't show
  // a spinner on the Apply button (per the user's preference set in
  // the Join builder iteration) but the state is needed to disable
  // the button against double-clicks and to track outcome.
  const [applyState, setApplyState] = useState<ApplyState>('idle');
  const [applyError, setApplyError] = useState<string | null>(null);

  const updateCondition = (id: string, patch: Partial<Condition>) => {
    markDirty();
    setConditions((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };

  const schemaColumns = dataset?.schema ?? [];

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDataset(null);
    (async () => {
      try {
        // Effective-schema lookup pattern (same contract as the
        // Transform widget): the dataset row carries metadata + a
        // fallback schema; the dedicated /effective-schema endpoint
        // resolves to the upstream artifact's `transform_paths.
        // output_schema` when this dataset is an artifact output. The
        // editor's condition column picker, validation, and preview
        // all key off `dataset.schema`, so this merge is the single
        // point that fixes the "phantom primary columns" bug for
        // chained splits.
        const [metaRes, schemaRes] = await Promise.all([
          fetch(`/api/datasets?datasetId=${datasetId}`, { cache: 'no-store' }),
          fetch(`/api/datasets/${datasetId}/effective-schema`, { cache: 'no-store' }),
        ]);
        if (!metaRes.ok) {
          const text = await metaRes.text().catch(() => '');
          throw new Error(text || `HTTP ${metaRes.status}`);
        }
        const meta = await metaRes.json();
        const baseDataset: DatasetRecord | null = meta?.dataset ?? null;
        if (cancelled) return;
        if (schemaRes.ok) {
          const eff = await schemaRes.json() as {
            schema: SchemaColumn[] | null;
            source?: 'dataset' | 'artifact';
            upstreamArtifactKind?: UpstreamArtifactKind;
            upstreamArtifactName?: string;
            upstreamAppliedAt?: string | null;
          };
          if (baseDataset && Array.isArray(eff?.schema)) {
            baseDataset.schema = eff.schema;
            baseDataset.column_count = eff.schema.length;
          }
          if (eff?.source === 'artifact' && eff.upstreamArtifactKind && eff.upstreamArtifactName) {
            setUpstream({
              kind: eff.upstreamArtifactKind,
              name: eff.upstreamArtifactName,
              appliedAt: eff.upstreamAppliedAt ?? null,
            });
          } else {
            setUpstream(null);
          }
        }
        if (cancelled) return;
        setDataset(baseDataset);
      } catch (e: any) {
        if (!cancelled) setError(e?.message ?? 'Failed to load dataset');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [datasetId]);

  // Re-hydration: when this Split has already been applied for the
  // (pipeline, source) pair, the editor opens pre-populated with the
  // persisted spec instead of the default empty condition. We hit
  // the pipeline-wide list endpoint (same one the canvas hydrates
  // from), filter to Split rows for this source, and decode either
  // branch's widget_snapshot (they're identical). Failures fall
  // through silently to the default empty state — re-hydration is a
  // convenience, never a hard requirement.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(
          `/api/pipelines/${pipelineId}/transform-paths`,
          { cache: 'no-store' },
        );
        if (!r.ok) return;
        const j = (await r.json()) as { transformPaths?: SerializedTransformPathRow[] };
        const rows = j.transformPaths ?? [];
        const splitRow = rows.find(
          (row) =>
            row.source_dataset_id === datasetId &&
            (row.output_branch === 'matched' || row.output_branch === 'unmatched'),
        );
        if (!splitRow) return;
        const snap = splitRow.widget_snapshot;
        if (!isSplitSpec(snap)) return;
        if (cancelled) return;
        // Capture branch row id + the base name (strip the suffix
        // server-side wrote: ` — matched` / ` — unmatched`).
        setBranchTpId(splitRow.id);
        if (typeof splitRow.name === 'string') {
          setArtifactName(splitRow.name.replace(/ — (matched|unmatched)$/, ''));
        }
        const decoded = specToConditions(snap, newConditionId);
        setConditions(decoded.conditions.map((c) => ({
          id: c.id,
          left: c.left,
          operatorId: c.operatorId,
          right: c.right,
        })));
        setMatchMode(decoded.matchMode);
        // The editor opens "clean" against the persisted spec — a
        // user must edit before Apply turns blue again.
        setDirty(false);
        setApplyState('success');
      } catch {
        // Re-hydration is opportunistic; silent failure leaves the
        // editor in its default empty state.
      }
    })();
    return () => { cancelled = true; };
  }, [datasetId, pipelineId]);

  const display = dataset?.display_name || dataset?.name || '';
  const columnCount = dataset?.schema?.length || dataset?.column_count || 0;

  const addCondition = () => {
    markDirty();
    setConditions((prev) => [
      ...prev,
      { id: newConditionId(), left: null, operatorId: DEFAULT_OPERATOR_ID, right: null },
    ]);
  };

  const cycleMatchMode = () => {
    markDirty();
    setMatchMode((m) => (m === 'all conditions' ? 'any condition' : 'all conditions'));
  };

  // Apply-button health. Mirrors the Join pattern: amber when the
  // condition stack still has obvious holes (empty source, empty
  // value-kind literal, variadic with no slots filled, etc.); blue
  // when every condition is fully specified and ready to compile.
  // Server-side validation is still authoritative — this is a UX
  // hint surfaced on the button colour + hover tooltip.
  const applyBlockReason = useMemo<string | null>(() => {
    if (loading)   return 'Loading dataset…';
    if (error)     return 'Dataset failed to load.';
    if (conditions.length === 0) {
      return 'Add at least one condition.';
    }
    for (let i = 0; i < conditions.length; i++) {
      const c = conditions[i];
      const label = conditions.length > 1 ? `Condition ${i + 1}` : 'Condition';
      const reason = describeConditionGap(c);
      if (reason) return `${label}: ${reason}`;
    }
    return null;
  }, [loading, error, conditions]);

  const schemaOk = applyBlockReason === null;

  // Apply / exit handlers. Mirrors the Transformations contract:
  // Apply is ALWAYS clickable (no schema gate on the client), the
  // button flips to "Applied" optimistically the instant we call
  // out — regardless of amber/blue — and the server is the sole
  // authority on whether the spec is acceptable. If the server
  // rejects (missing params, invalid expression, etc.), we revert
  // the optimistic state and surface the message inline.
  //
  // onApplied fires unconditionally in finally — same posture as
  // Transformations' commitTransformPath, which re-fetches the
  // artifact "pase lo que pase" so the canvas always reflects the
  // persisted state (success, error, or just-created pending pair).
  const handleApply = async (): Promise<boolean> => {
    const spec: SplitSpec = buildSplitSpec(
      conditions.map((c) => ({
        left: c.left,
        operatorId: c.operatorId,
        right: c.right,
      })),
      matchModeToSpec(matchMode),
    );
    setApplyState('success');
    setApplyError(null);
    setDirty(false);
    try {
      const r = await fetch(
        `/api/pipelines/${pipelineId}/splits/apply`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sourceDatasetId: datasetId, spec }),
        },
      );
      const body = await r.json().catch(() => null);
      if (!r.ok) {
        const message =
          (body && typeof body === 'object' && 'message' in body && typeof body.message === 'string'
            ? body.message
            : null) ??
          `Apply failed (HTTP ${r.status}).`;
        throw new Error(message);
      }
      // Unified apply contract: HTTP 200 can still carry an authoring
      // error in `body.status`. Pair + empty outputs persisted server-
      // side so the canvas will render the artefact (in 'error' state
      // with red border). We mirror the message into the Apply button
      // tooltip so the in-builder context surfaces what's wrong too.
      if (body && typeof body === 'object' && body.status === 'error') {
        const msg = typeof body.errorMessage === 'string'
          ? body.errorMessage
          : 'Apply completed with errors.';
        setApplyError(msg);
      }
      // Capture the branch TP id on first apply so the rename chip
      // unlocks immediately. The matched row is canonical (server
      // ensures both branches share the base name).
      if (body && typeof body === 'object' && body.matched?.transformPathId) {
        setBranchTpId(body.matched.transformPathId as string);
      }
      return true;
    } catch (e: any) {
      const msg = e?.message ?? 'Apply failed.';
      // Mirrors Transformations' contract: the button stays "Applied"
      // even when the server rejects, because Applied reflects the
      // user's confirmed intent, not the server's verdict. The error
      // surfaces via `applyError` (tooltip + red title chip) — the
      // user can re-click Apply (button is re-enabled below) to retry.
      setApplyError(msg);
      return false;
    } finally {
      // Pase lo que pase: tell the canvas to re-sync the pair. On
      // success it picks up the freshly-materialised pair; on
      // re-apply failure it picks up the pair in 'error' status;
      // on first-apply rejection (no rows yet) fetchOne returns
      // null and the canvas leaves the state untouched.
      onApplied?.(datasetId);
    }
  };
  const handleApplyAndClose = async () => {
    setShowExitDialog(false);
    // Fire-and-forget: close immediately. The runtime persists state
    // either way — if apply errors, the canvas refresh in the
    // background will pick up the 'error' status on both branch rows.
    onClose();
    void handleApply();
  };
  const requestClose = () => {
    if (!dirty) {
      onClose();
      return;
    }
    setShowExitDialog(true);
  };

  return (
    <div className={styles.root}>
      <header className={styles.actionRow}>
        <div className={styles.actionRowLeft}>
          {branchTpId ? (
            <EditableArtifactTitle
              className={styles.titleChip}
              value={artifactName || 'Split'}
              transformPathId={branchTpId}
              icon={<span className={styles.titleChipIcon}>{renderIconByName('split-columns', 13, '#166534')}</span>}
              onCommit={(canonical) => {
                setArtifactName(canonical);
                onApplied?.(datasetId);
              }}
            />
          ) : (
            <span className={styles.titleChip}>
              <span className={styles.titleChipIcon}>{renderIconByName('split-columns', 13, '#166534')}</span>
              <span>Split</span>
            </span>
          )}
          <button type="button" className={styles.descBtn}>
            <FileEdit size={13} />
            <span>Description</span>
          </button>
        </div>
        <div className={styles.actionRowRight}>
          <button
            type="button"
            className={schemaOk ? styles.btnApplyOk : styles.btnApply}
            // Disabled (opacity 0.55 via :disabled rule) only while the
            // pair sits in the truly-satisfied state: applied + no
            // pending edits + no server error. If the server rejected,
            // the button stays "Applied" but is re-clickable so the
            // user can retry without having to edit a condition first.
            disabled={
              loading
              || !!error
              || (applyState === 'success' && !dirty && !applyError)
            }
            title={applyError ?? applyBlockReason ?? undefined}
            onClick={() => { void handleApply(); }}
          >
            <Save size={13} />
            <span>{applyState === 'success' && !dirty ? 'Applied' : 'Apply'}</span>
          </button>
          <button type="button" className={styles.btnClose} onClick={requestClose}>
            <X size={14} />
            <span>Close</span>
          </button>
        </div>
      </header>

      {showExitDialog && (
        <PipelineEditorExitDialog
          onApplyAndClose={handleApplyAndClose}
          onCloseWithoutApplying={() => {
            setShowExitDialog(false);
            onClose();
          }}
          onCancel={() => setShowExitDialog(false)}
        />
      )}

      {loading ? (
        <div className={styles.fullState}>
          <Loader2 size={28} className={styles.loadingSpinner} />
        </div>
      ) : error ? (
        <div className={styles.fullState}>
          <span>Couldn’t load dataset.</span>
          <span style={{ fontSize: 11, color: '#b91c1c' }}>{error}</span>
        </div>
      ) : (
        <main className={styles.body}>
          <div className={styles.datasetChipRow}>
            <span className={styles.datasetChip}>
              <span className={styles.datasetChipIcon}>{renderDatasetIcon(13)}</span>
              <span>{display}</span>
            </span>
            <span className={styles.columnCount}>{columnCount} columns</span>
            {upstream && (
              <UpstreamChip kind={upstream.kind} name={upstream.name} appliedAt={upstream.appliedAt} />
            )}
          </div>

          <section className={styles.card}>
            <h2 className={styles.cardTitle}>Split on condition</h2>
            <p className={styles.cardDesc}>
              Define a condition to partition the input. Rows where the condition is true will be
              sent to the first output, and rows where the condition is false will be sent to the
              second output.
            </p>

            <div className={styles.matchRow}>
              <span>Include rows that match</span>
              <button type="button" className={styles.matchSelect} onClick={cycleMatchMode}>
                <span>{matchMode}</span>
                <ChevronDown size={11} />
              </button>
            </div>

            <div className={styles.conditionList}>
              {conditions.map((c) => (
                <ConditionRow
                  key={c.id}
                  condition={c}
                  columns={schemaColumns}
                  onChangeLeft={(next) => updateCondition(c.id, { left: next })}
                  onChangeOperator={(opId) => {
                    const op = getOperator(opId);
                    const nextCardinality = op?.cardinality ?? 'single';
                    updateCondition(c.id, {
                      operatorId: opId,
                      right: reshapeRight(c.right, nextCardinality),
                    });
                  }}
                  onChangeRight={(next) => updateCondition(c.id, { right: next })}
                />
              ))}
            </div>

            <div className={styles.addRow}>
              <button type="button" className={styles.addBtn} onClick={addCondition}>
                <span className={styles.addBtnIcon}><Plus size={12} /></span>
                <span>Add condition</span>
              </button>
              <button type="button" className={styles.addBtn}>
                <span className={styles.addBtnIcon}><Plus size={12} /></span>
                <span>Add condition group</span>
              </button>
            </div>
          </section>
        </main>
      )}
    </div>
  );
}

// ── Type inference for the left-hand value ────────────────────────
// Resolves the ConditionValue's effective compat group so the operator
// picker can filter the offered ops. Falls back to `null` (universal-
// only) when the left is empty or its type is unknowable.

function inferLeftGroup(value: ConditionValue, columns: SchemaColumn[]): LeftCompatGroup | null {
  if (value === null) return null;
  switch (value.kind) {
    case 'value':
      return groupOrNull(getCompatGroup(value.baseType));
    case 'column': {
      const col = columns.find((c) => c.name === value.columnName);
      return col ? groupOrNull(getCompatGroup(col.type)) : null;
    }
    case 'expression': {
      const def = getExpression(value.expressionId);
      return def ? groupOrNull(def.returnType) : null;
    }
  }
}

function groupOrNull(group: string): LeftCompatGroup | null {
  switch (group) {
    case 'string':
    case 'numeric':
    case 'decimal':
    case 'boolean':
    case 'date':
    case 'timestamp':
    case 'array':
    case 'json':
    case 'binary':
    case 'geo':
      return group;
    default:
      return null;
  }
}

// Operand type alignment — resolves the left-hand's effective base
// type so the right-hand TypeSelector can seed itself with the same.
// For columns we normalise the raw DB type (e.g. 'int8' → 'Long') so
// the bias maps onto a real BASE_TYPES entry. For expressions we map
// the catalog `returnType` (compatGroup-shaped) to its representative
// base type — these are defaults, the user can override on the right.

function inferLeftBaseType(value: ConditionValue, columns: SchemaColumn[]): string | null {
  if (value === null) return null;
  switch (value.kind) {
    case 'value':
      return value.baseType;
    case 'column': {
      const col = columns.find((c) => c.name === value.columnName);
      return col ? normalizeDbType(col.type) : null;
    }
    case 'expression': {
      const def = getExpression(value.expressionId);
      if (!def) return null;
      // Polymorphic expressions resolve their return type from their
      // filled-in args (e.g. `cast` returns whatever `target_type`
      // says, `if` returns the type of `then`, `coalesce` the type of
      // the first non-null value). Static `returnType` is a fallback
      // for unfilled or non-inferable cases.
      const polymorphic = resolvePolymorphicReturnType(def, value.args, columns);
      if (polymorphic) return polymorphic;
      return returnTypeToBaseType(def.returnType);
    }
  }
}

// Inspect a single value-arg to extract its baseType. Recursive for
// nested expressions (left side of an `if`'s `then` could itself be
// another expression). Returns null when the type can't be statically
// determined (e.g. unset slot, column without schema match).
function inspectValueArgBaseType(
  arg: ExpressionArg | undefined,
  columns: SchemaColumn[],
): string | null {
  if (arg === null || arg === undefined) return null;
  if (typeof arg !== 'object' || Array.isArray(arg)) return null;
  const cv = arg as ConditionValue;
  if (cv === null) return null;
  switch (cv.kind) {
    case 'value':  return cv.baseType;
    case 'column': {
      const col = columns.find((c) => c.name === cv.columnName);
      return col ? normalizeDbType(col.type) : null;
    }
    case 'expression': {
      const def = getExpression(cv.expressionId);
      if (!def) return null;
      const polymorphic = resolvePolymorphicReturnType(def, cv.args, columns);
      if (polymorphic) return polymorphic;
      return returnTypeToBaseType(def.returnType);
    }
  }
}

// Castability matrix — which compat groups can a left's type accept
// on the right? Scalars are mutually castable (Numeric ↔ String ↔
// Boolean ↔ Date ↔ Timestamp ↔ Decimal ↔ Binary all have well-
// defined SQL CAST semantics). Complex / opaque types (Array, Object,
// Geo) are isolated — there's no meaningful coercion from a scalar to
// an array, so the picker hides incompatible columns entirely.
const SCALAR_COMPAT_GROUPS: LeftCompatGroup[] = [
  'string', 'numeric', 'decimal', 'boolean', 'date', 'timestamp', 'binary',
];

function computeAcceptableCompatGroups(leftBaseType: string | null): string[] | null {
  if (!leftBaseType) return null;
  const leftGroup = getCompatGroup(leftBaseType);
  if ((SCALAR_COMPAT_GROUPS as string[]).includes(leftGroup)) {
    return SCALAR_COMPAT_GROUPS as string[];
  }
  return [leftGroup];
}

// When the user picks a column on the right whose base type doesn't
// match the left's, transparently wrap it in `cast(column, target=
// leftType)` so the comparison compiles. Columns whose type already
// matches pass through untouched; explicit value or expression picks
// from the user are never auto-wrapped.
function wrapColumnInCast(
  value: ConditionValue,
  leftBaseType: string | null,
  columns: SchemaColumn[],
): ConditionValue {
  if (!value || value.kind !== 'column' || !leftBaseType) return value;
  const col = columns.find((c) => c.name === value.columnName);
  if (!col) return value;
  const colBaseType = normalizeDbType(col.type);
  if (colBaseType === leftBaseType) return value;
  return {
    kind: 'expression',
    expressionId: 'cast',
    args: {
      value,
      target_type: leftBaseType,
    },
  };
}

// Apply the column-cast normalization to a right-hand value (single
// or variadic). Variadic slots get the same per-element treatment.
function normalizeRight(
  value: ConditionValue | ConditionValue[],
  leftBaseType: string | null,
  columns: SchemaColumn[],
): ConditionValue | ConditionValue[] {
  if (Array.isArray(value)) {
    return value.map((v) => wrapColumnInCast(v, leftBaseType, columns));
  }
  return wrapColumnInCast(value, leftBaseType, columns);
}

// Reconcile a stale `cast` wrap on the right whose `target_type` no
// longer matches the left's effective base type (the left was re-
// typed after the right was committed). Two outcomes:
//   • The wrapped column now matches the left's type directly →
//     unwrap, the column flows through as-is.
//   • The wrapped column still mismatches → re-wrap with the new
//     target so the comparison compiles cleanly.
// Returns the input value unchanged when no stale wrap is detected;
// callers compare by reference identity to decide whether to commit.
function reconcileStaleCast(
  value: ConditionValue,
  leftBaseType: string,
  columns: SchemaColumn[],
): ConditionValue {
  if (!value || value.kind !== 'expression' || value.expressionId !== 'cast') return value;
  const target = value.args.target_type;
  if (typeof target !== 'string' || target === leftBaseType) return value;
  const innerArg = value.args.value;
  if (!innerArg || typeof innerArg !== 'object' || Array.isArray(innerArg)) return value;
  const inner = innerArg as ConditionValue;
  if (!inner || inner.kind !== 'column') return value;
  const col = columns.find((c) => c.name === inner.columnName);
  if (!col) return value;
  const colBaseType = normalizeDbType(col.type);
  if (colBaseType === leftBaseType) {
    return inner;
  }
  return {
    kind: 'expression',
    expressionId: 'cast',
    args: { value: inner, target_type: leftBaseType },
  };
}

function reconcileStaleCastRight(
  right: ConditionValue | ConditionValue[],
  leftBaseType: string,
  columns: SchemaColumn[],
): ConditionValue | ConditionValue[] {
  if (Array.isArray(right)) {
    let changed = false;
    const next = right.map((v) => {
      const r = reconcileStaleCast(v, leftBaseType, columns);
      if (r !== v) changed = true;
      return r;
    });
    return changed ? next : right;
  }
  return reconcileStaleCast(right, leftBaseType, columns);
}

// Describe the first gap that would block a condition from compiling
// cleanly — null when the condition is fully specified. Inspects the
// source kind, operator cardinality, and target slot(s) to pinpoint
// which piece is missing. Plain-English message goes straight onto
// the Apply button's tooltip.
function describeConditionGap(c: Condition): string | null {
  if (!isFilled(c.left)) return 'pick a source value, column, or expression.';
  const op = getOperator(c.operatorId);
  if (!op) return 'pick an operator.';
  if (op.cardinality === 'unary') return null;
  if (op.cardinality === 'variadic') {
    const list = Array.isArray(c.right) ? c.right : c.right === null ? [] : [c.right];
    if (list.length === 0) return 'add at least one value to compare against.';
    const emptyIdx = list.findIndex((v) => !isFilled(v));
    if (emptyIdx !== -1) return `fill value ${emptyIdx + 1} of the list.`;
    return null;
  }
  // 'single'
  const single = Array.isArray(c.right) ? c.right[0] ?? null : c.right;
  if (!isFilled(single)) return 'pick a target value, column, or expression.';
  return null;
}

function isFilled(v: ConditionValue): boolean {
  if (v === null) return false;
  switch (v.kind) {
    case 'value':      return v.value.length > 0 || v.baseType === 'Boolean';
    case 'column':     return v.columnName.length > 0;
    case 'expression': return v.expressionId.length > 0;
  }
}

function resolvePolymorphicReturnType(
  def: ExpressionDef,
  args: Record<string, ExpressionArg>,
  columns: SchemaColumn[],
): string | null {
  switch (def.id) {
    case 'cast': {
      // `target_type` is an enum arg (string) — the user picked the
      // resulting base type explicitly. Use it directly.
      const target = args.target_type;
      return typeof target === 'string' && target.length > 0 ? target : null;
    }
    case 'if': {
      // Return type matches the `then` branch (or `else` if then is
      // unset). Either branch is a single value-arg.
      return (
        inspectValueArgBaseType(args.then, columns) ??
        inspectValueArgBaseType(args.else, columns)
      );
    }
    case 'case': {
      // Return type matches the final `else` arg. Branches share the
      // type with `else` by convention.
      return inspectValueArgBaseType(args.else, columns);
    }
    case 'coalesce':
    case 'greatest':
    case 'least': {
      // Return type matches the first variadic value whose type we
      // can resolve.
      const values = args.values;
      if (Array.isArray(values)) {
        for (const v of values) {
          const t = inspectValueArgBaseType(v as ExpressionArg, columns);
          if (t) return t;
        }
      }
      return null;
    }
  }
  return null;
}

function returnTypeToBaseType(rt: string): string {
  switch (rt) {
    case 'string':    return 'String';
    case 'numeric':   return 'Double';
    case 'boolean':   return 'Boolean';
    case 'datetime':  return 'Timestamp';  // legacy expression returnType — collapses to Timestamp
    case 'date':      return 'Date';
    case 'timestamp': return 'Timestamp';
    case 'array':     return 'Array';
    case 'json':      return 'Object';
    case 'binary':    return 'Binary';
    default:          return 'String';
  }
}

// ── Condition row ─────────────────────────────────────────────────

interface ConditionRowProps {
  condition: Condition;
  columns: SchemaColumn[];
  onChangeLeft: (next: ConditionValue) => void;
  onChangeOperator: (opId: string) => void;
  onChangeRight: (next: ConditionRight) => void;
}

function ConditionRow({
  condition, columns, onChangeLeft, onChangeOperator, onChangeRight,
}: ConditionRowProps) {
  const leftGroup = inferLeftGroup(condition.left, columns);
  const leftBaseType = inferLeftBaseType(condition.left, columns);
  const op = getOperator(condition.operatorId);
  const cardinality = op?.cardinality ?? 'single';
  const acceptableCompatGroups = computeAcceptableCompatGroups(leftBaseType);

  // Intercept right commits to apply column-cast normalization: if
  // the picked column's type differs from the left's, wrap it in
  // `cast(column, target=leftType)` so the operator can compile.
  const normalizedOnChangeRight = (next: ConditionRight) => {
    onChangeRight(normalizeRight(next, leftBaseType, columns));
  };

  // Stale-cast reconciliation. When the left's effective type changes
  // after the right was already committed, any auto-cast wrap on the
  // right may now point at the wrong `target_type`. Re-evaluate and
  // either re-wrap with the new target or unwrap if the inner column
  // now matches directly. Idempotent — reference equality on the
  // reconciled value gates the commit, so repeated renders without
  // an actual change never loop.
  useEffect(() => {
    if (!leftBaseType) return;
    const reconciled = reconcileStaleCastRight(condition.right, leftBaseType, columns);
    if (reconciled !== condition.right) {
      onChangeRight(reconciled);
    }
  }, [leftBaseType, condition.right, columns, onChangeRight]);

  // Variadic operators (is_one_of) — vertical stack layout. Source
  // and operator each claim their own full-width row; values stack
  // below with one PipelineConditionInput per row. Single / unary
  // operators stay in the compact horizontal row below.
  if (cardinality === 'variadic') {
    const list = Array.isArray(condition.right)
      ? condition.right
      : condition.right === null ? [] : [condition.right];

    const addSlot = () => normalizedOnChangeRight([...list, null]);
    const removeSlot = (i: number) =>
      normalizedOnChangeRight(list.filter((_, idx) => idx !== i));
    const updateSlot = (i: number, next: ConditionValue) =>
      normalizedOnChangeRight(list.map((item, idx) => (idx === i ? next : item)));

    return (
      <div className={styles.conditionStack}>
        <div className={styles.conditionStackTopRow}>
          <PipelineConditionInput
            value={condition.left}
            onChange={onChangeLeft}
            columns={columns}
          />
          <button type="button" className={styles.moreBtn} aria-label="More">
            <MoreHorizontal size={14} />
          </button>
        </div>
        <div className={styles.conditionStackOpRow}>
          <OperatorPicker
            operatorId={condition.operatorId}
            leftGroup={leftGroup}
            onChange={onChangeOperator}
          />
        </div>
        <div className={styles.variadicStack}>
          {list.length === 0 && (
            <div className={styles.variadicRightEmpty}>No values yet — add one to start.</div>
          )}
          {list.map((slot, i) => (
            <div key={i} className={styles.variadicSlotRow}>
              <PipelineConditionInput
                value={slot}
                onChange={(v) => updateSlot(i, v)}
                columns={columns}
                defaultBaseType={leftBaseType ?? undefined}
                acceptableCompatGroups={acceptableCompatGroups ?? undefined}
              />
              <button
                type="button"
                className={styles.variadicRightRemove}
                onClick={() => removeSlot(i)}
                aria-label="Remove value"
                title="Remove"
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
          <button type="button" className={styles.variadicRightAdd} onClick={addSlot}>
            <Plus size={12} />
            <span>Add item</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.conditionRow}>
      <PipelineConditionInput
        value={condition.left}
        onChange={onChangeLeft}
        columns={columns}
      />
      <button type="button" className={styles.moreBtn} aria-label="More"><MoreHorizontal size={14} /></button>

      <OperatorPicker
        operatorId={condition.operatorId}
        leftGroup={leftGroup}
        onChange={onChangeOperator}
      />

      <ConditionRightField
        cardinality={cardinality}
        right={condition.right}
        columns={columns}
        defaultBaseType={leftBaseType}
        acceptableCompatGroups={acceptableCompatGroups}
        onChange={normalizedOnChangeRight}
      />
      <button type="button" className={styles.moreBtn} aria-label="More"><MoreHorizontal size={14} /></button>
    </div>
  );
}

// ── Right-side adapter ────────────────────────────────────────────
// Renders one of three shapes based on the operator's cardinality:
//   • unary    → nothing (the op is self-contained)
//   • single   → single PipelineConditionInput
//   • variadic → vertical list of slots with add/remove (is_one_of)

// Renders the right operand for `single` and `unary` cardinalities.
// `variadic` is handled directly in ConditionRow (vertical stack
// layout) so the source/operator/values get full-width rows each
// instead of being crammed into a single horizontal line.
function ConditionRightField({
  cardinality, right, columns, defaultBaseType, acceptableCompatGroups, onChange,
}: {
  cardinality: OperatorDef['cardinality'];
  right: ConditionRight;
  columns: SchemaColumn[];
  defaultBaseType: string | null;
  acceptableCompatGroups: string[] | null;
  onChange: (next: ConditionRight) => void;
}) {
  if (cardinality === 'unary') {
    return <div className={styles.unaryRightSpacer} aria-hidden="true" />;
  }

  // 'single' — typical path. typeLocked enforces operand-type
  // alignment with the left: the right's TypeSelector is hidden so
  // the user can't drift away from the left's type.
  const single = Array.isArray(right) ? (right[0] ?? null) : right;
  return (
    <PipelineConditionInput
      value={single}
      onChange={onChange}
      columns={columns}
      defaultBaseType={defaultBaseType ?? undefined}
      acceptableCompatGroups={acceptableCompatGroups ?? undefined}
      typeLocked={defaultBaseType !== null}
    />
  );
}

// ── Operator picker ───────────────────────────────────────────────
// Custom dropdown matching Foundry's pattern: glyph + label trigger,
// search-filterable popover, options filtered by the left-hand's
// compat group so the user only sees ops applicable to their type.

function OperatorPicker({
  operatorId, leftGroup, onChange,
}: {
  operatorId: string;
  leftGroup: LeftCompatGroup | null;
  onChange: (next: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const wrapperRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      setSearch('');
      const t = setTimeout(() => searchRef.current?.focus(), 0);
      return () => clearTimeout(t);
    }
  }, [open]);

  const available = useMemo(() => {
    const ops = operatorsForGroup(leftGroup);
    const q = search.trim().toLowerCase();
    if (!q) return ops;
    return ops.filter((op) => {
      const label = operatorLabelFor(op, leftGroup);
      return label?.toLowerCase().includes(q);
    });
  }, [leftGroup, search]);

  const current = getOperator(operatorId);
  const currentLabel = current ? operatorLabelFor(current, leftGroup) ?? current.id : operatorId;
  const currentGlyph = current?.glyph ?? '=';

  return (
    <div className={styles.opWrap} ref={wrapperRef}>
      <button
        type="button"
        className={styles.opTrigger}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className={styles.opGlyph}>{currentGlyph}</span>
        <span className={styles.opLabel}>{currentLabel}</span>
        <ChevronDown size={12} className={styles.opCaret} />
      </button>
      {open && (
        <div className={styles.opPopover} role="listbox">
          <div className={styles.opSearchRow}>
            <SearchIcon size={13} className={styles.opSearchIcon} />
            <input
              ref={searchRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter…"
              className={styles.opSearchInput}
            />
            {search && (
              <button
                type="button"
                className={styles.opSearchClear}
                onClick={() => { setSearch(''); searchRef.current?.focus(); }}
                aria-label="Clear search"
              >
                <X size={11} />
              </button>
            )}
          </div>
          {available.length === 0 ? (
            <div className={styles.opEmpty}>No matching operators.</div>
          ) : (
            available.map((op) => {
              const label = operatorLabelFor(op, leftGroup);
              if (!label) return null;
              const selected = op.id === operatorId;
              return (
                <button
                  key={op.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className={`${styles.opOption} ${selected ? styles.opOptionSelected : ''}`}
                  onClick={() => { onChange(op.id); setOpen(false); }}
                >
                  <span className={styles.opGlyph}>{op.glyph}</span>
                  <span className={styles.opLabel}>{label}</span>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
