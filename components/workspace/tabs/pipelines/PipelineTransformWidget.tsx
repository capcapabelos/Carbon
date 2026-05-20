'use client';

// ═══════════════════════════════════════════════════════════════════
// PipelineTransformWidget — CONTRACT (do not regress without consensus)
// ═══════════════════════════════════════════════════════════════════
//
// The `applied` flag on a WidgetState is a SIMPLE STICKY BOOLEAN.
// It is NOT a quality signal, NOT a "preview succeeded" indicator,
// and NOT coupled to the canvas chip's red/green state. The whole
// editor's UX hinges on these invariants being preserved:
//
//   C1. The ONLY way `applied` goes false → true is `handleApply`
//       (per-widget) or `handleApplyAllClick` (toolbar). No effect,
//       no auto-flip, no server response handler may set it true.
//
//   C2. The ONLY way `applied` goes true → false is `handleParamChange`
//       (user touched a field) or the AI Generate panel
//       (`handleGenerateSubmit`, which rewrites params wholesale).
//       Re-Apply does NOT re-cycle the flag. Preview/commit FAILURES
//       must NOT unset it — the user fixes a broken Apply by editing,
//       which itself triggers C2.
//
//   C3. Fields stay EDITABLE when `applied=true`. Do NOT pass
//       `disabled={applied}` to FieldRenderer or any input. Otherwise
//       the user has no way to trigger C2. (`disabled` on the Apply
//       button itself is correct — a no-op click should be blocked.)
//
//   C4. NO green "applied" visual treatment: no border colour, no
//       badge, no chip. The only visual signal of `applied=true` is
//       the per-widget button label ("Applied", disabled) and the
//       widget being collapsed. Red (`.widgetErrored`) is the only
//       quality state worth painting — errors are real signals,
//       "ran successfully" is not.
//
//   C5. Per-widget Apply button: `disabled={applied || previewing}`.
//       Toolbar Apply-all button:
//         disabled = !widgets.length || running || !trimmedOutput || allApplied
//         className = applyAllHasIssues ? Warn(amber) : ApplyAll(blue)
//         where `applyAllHasIssues = chainCompileErrors.size > 0 ||
//                                    stackHasFieldErrors`.
//       Label flips: "Running…" → "Applied" (allApplied) → "Apply all".
//
//   C6. Apply-all seeds each widget's `errorMessage` from the same
//       sources individual Apply uses (chain compile + field
//       validation) so the warn icon lights up identically. It also
//       sets `applied:true` + `collapsed:true` on every widget.
//
//   C7. Optimistic UI: `handleApply` sets `applied:true` +
//       `collapsed:true` synchronously BEFORE the network round-trip.
//       The server commit is the eventual source of truth; the
//       optimistic flip is what makes the click feel instant.
//
//   C8. Persistence: `commitTransformPath` (in PipelineCanvas)
//       pre-claims its snapshot as "saved" before POST /apply so the
//       debounced auto-saver cannot race a stale PATCH against the
//       Apply. After the refetch, it re-syncs from the server's
//       actual `widget_snapshot` to recover from network failures.
//       DO NOT remove either guard — they prevent applied:true from
//       being silently reverted by an out-of-order PATCH.
//
// Inline anchors marked `@contract: Cn` flag the load-bearing
// implementation lines. If you change one, audit the rest.
// ═══════════════════════════════════════════════════════════════════

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ChevronsDown,
  Code2,
  Copy,
  Edit3,
  Lightbulb,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  Save,
  Search as SearchIcon,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import Tooltip from '@/components/ui/Tooltip';
import {
  AGGREGATION_FUNCTIONS,
  coerceAggregations,
  defaultParams,
  getColumnGroup,
  getFieldErrors,
  getTransformSpec,
  isParamsValid,
  parseColumnOrLiteral,
  type AggregationItem,
  type ColumnOrLiteralValue,
  type FieldSpec,
  type FieldValue,
  type WidgetState,
} from '@/lib/pipelines/transformSpecs';
import { validateChainSchema } from '@/lib/pipelines/sqlCompiler';
import TransformPickerBody from './TransformPickerBody';
import EditableArtifactTitle from './EditableArtifactTitle';
import { UpstreamChip, type UpstreamArtifactKind } from './UpstreamChip';
import styles from './pipelineTransformWidget.module.css';

interface EffectiveSchemaResponse {
  schema: SchemaColumn[] | null;
  source?: 'dataset' | 'artifact';
  upstreamArtifactKind?: UpstreamArtifactKind;
  upstreamArtifactName?: string;
  upstreamAppliedAt?: string | null;
}

interface UpstreamMeta {
  kind: UpstreamArtifactKind;
  name: string;
  appliedAt: string | null;
}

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

interface PreviewResult {
  rows: Record<string, unknown>[];
  schema: { name: string; type: string; nullable: boolean }[];
  rowCount: number;
  /** T1.2 — per-widget runtime fallback counts (renamed from
   *  castErrors in C.4; same shape, broader scope). Keyed by
   *  widgetId; each value maps a column name to the number of
   *  source rows that exercised the fallback (NULL or default).
   *  Populated for any transform that registers `runtimeFallbacks`
   *  on its compiled step — currently Cast (lenient/default modes),
   *  Map values (Set to NULL/default), Parse JSON string. */
  fallbackCounts?: Record<string, Record<string, number>>;
}

interface Props {
  datasetId: string;
  /** Persisted widget stack for this dataset. Source of truth lives
   *  in the parent (Phase B) — every mutation flows back through
   *  `onWidgetsChange`. */
  widgets: WidgetState[];
  onWidgetsChange: (widgets: WidgetState[]) => void;
  /** Commit the explicit widgets stack as the transform_path artifact.
   *  Called by:
   *    • per-widget Apply (after preview success) with the stack
   *      including the just-applied widget
   *    • the toolbar "Apply all" with every applied widget
   *  The parent spawns/updates the artifact on the canvas. Editor
   *  stays open — re-Apply updates the same TP in-place. */
  onCommitStack: (widgets: WidgetState[]) => Promise<void>;
  /** Phase H.1 — initial value for the editable output name chip. */
  defaultOutputName: string;
  /** Read-only preview of an arbitrary slice of the stack. Phase G —
   *  the Widget's Apply button calls this to render rows inside its
   *  own body before committing the apply. */
  onPreviewStack: (widgetsSlice: WidgetState[]) => Promise<PreviewResult>;
  /** Phase H.3 — Claude Haiku params generator. Each widget exposes
   *  a Generate button that calls this with the input dataset's
   *  schema + a free-text prompt and merges the result into params. */
  onGenerateParams: (
    transformType: string,
    schema: { name: string; type: string }[],
    prompt: string,
  ) => Promise<Record<string, unknown>>;
  onClose: () => void;
  /** Phase 5 — runtime DB capabilities. Forwarded to the inline
   *  WidgetInsertionSearch so the picker dims missing-dependency
   *  transforms in the same way as the empty-stack landing view. */
  capabilities?: import('@/lib/pipelines/capabilities').RuntimeCapabilities;
  /** The transform_paths row id this editor is bound to. Null for a
   *  fresh session that hasn't been applied yet — the title chip
   *  stays read-only in that case (no row to PATCH against). */
  transformPathId: string | null;
  /** Current persisted name, sourced from the canvas node's data.
   *  Drives the editable title chip. Falls back to "Transform path"
   *  when empty / before first apply. */
  artifactName: string;
  /** Fires after the server confirms a rename. The parent re-fetches
   *  the row + upserts onto the canvas; this prop is the hook for
   *  that refresh. */
  onRenameCommit: () => void;
}

export default function PipelineTransformWidget({
  datasetId, widgets, onWidgetsChange, onCommitStack, defaultOutputName,
  onPreviewStack, onGenerateParams, onClose, capabilities,
  transformPathId, artifactName, onRenameCommit,
}: Props) {
  const [dataset, setDataset] = useState<DatasetRecord | null>(null);
  const [upstream, setUpstream] = useState<UpstreamMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Apply-all state — `running` blocks duplicate clicks + paints the
  // overlay; `runError` surfaces the backend message inline.
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);

  // Phase H.1 — editable output name. Initialized with the canvas's
  // auto-derived default; persists for the lifetime of this view.
  const [outputName, setOutputName] = useState(defaultOutputName);

  const trimmedOutput = outputName.trim();
  // Apply all runs the WHOLE stack: every widget gets flipped to
  // applied:true (collapsed) and the stack is then committed. The
  // button itself follows the same applied-as-sticky-flag model as
  // per-widget Apply: once every widget in the stack is applied,
  // the toolbar button shows "Applied" + disabled. Editing any
  // field on any widget flips that widget's applied:false (via
  // handleParamChange) and re-enables the toolbar.
  const allApplied = widgets.length > 0 && widgets.every((w) => w.applied);
  const canApplyAll =
    widgets.length > 0 && !running && trimmedOutput.length > 0 && !allApplied;

  const handleApplyAllClick = async () => {
    // @contract: C1 + C6 — Apply All is the bulk equivalent of
    // per-widget Apply. Every widget gets applied:true + collapsed:true,
    // and errorMessage is seeded from the SAME signals individual
    // Apply uses (chain compile + field validation) so each widget's
    // warn icon lights up identically. Do NOT special-case "skip
    // widgets that already applied" — re-applying a clean widget is
    // a no-op server-side and keeps the contract symmetric.
    if (!canApplyAll) return;
    setRunning(true);
    setRunError(null);
    try {
      const next = widgets.map((w) => {
        const wSpec = getTransformSpec(w.type);
        const compileErr = chainCompileErrors.get(w.id) ?? null;
        let errMsg: string | null = compileErr;
        if (!errMsg && wSpec) {
          const fieldErrs = getFieldErrors(wSpec, w.params, columns);
          const count = Object.keys(fieldErrs).length;
          if (count > 0) {
            errMsg = `${count} field error${count === 1 ? '' : 's'}`;
          }
        }
        return { ...w, applied: true, collapsed: true, errorMessage: errMsg };
      });
      onWidgetsChange(next);
      await onCommitStack(next);
    } catch (e: any) {
      setRunError(e?.message ?? 'Transform run failed');
    } finally {
      setRunning(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDataset(null);
    (async () => {
      try {
        // Two parallel fetches:
        //   1. /api/datasets?datasetId=X → row metadata (name, display
        //      name, row_count). Cheap, doesn't change with the upstream
        //      chain.
        //   2. /api/datasets/<X>/effective-schema → the schema this
        //      editor should display. Resolves to the upstream
        //      artifact's `transform_paths.output_schema` when the
        //      dataset is an artifact output (post-Apply), falling
        //      back to `datasets.schema` for raw datasets. Prevents
        //      the "phantom primary columns" bug where a chained
        //      editor read the seed schema of an unapplied upstream.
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
          const eff = await schemaRes.json() as EffectiveSchemaResponse;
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

  const display = dataset?.display_name || dataset?.name || '';
  const columns: SchemaColumn[] = dataset?.schema ?? [];
  const columnCount = columns.length || dataset?.column_count || 0;

  // Pre-flight schema-drift / compile-error detection for every widget
  // in the stack. Cheap (text-only compile, no DB roundtrip) and runs
  // on every widget/schema change so the UI can light up the error
  // indicators without waiting for Apply.
  const chainCompileErrors = useMemo(() => {
    if (columns.length === 0) return new Map<string, string>();
    return validateChainSchema(widgets, columns);
  }, [widgets, columns]);

  // Aggregate per-widget field validation across the stack. Drives
  // the toolbar Apply-all button colour: blue when every widget has
  // its required params filled with type-compatible values; amber
  // otherwise. `chainCompileErrors` only catches drift / type issues
  // that surface at compile, so a widget with an empty required
  // field but no chain-level error would slip through if we relied
  // on it alone.
  const stackHasFieldErrors = useMemo(() => {
    for (const w of widgets) {
      const sp = getTransformSpec(w.type);
      if (!sp) continue;
      if (Object.keys(getFieldErrors(sp, w.params, columns)).length > 0) return true;
    }
    return false;
  }, [widgets, columns]);

  const applyAllHasIssues = chainCompileErrors.size > 0 || stackHasFieldErrors;

  const removeWidget = (id: string) => {
    const next = widgets.filter((w) => w.id !== id);
    onWidgetsChange(next);
    // Closing the last widget exits the whole view — matches the
    // intuition that an empty stack has no work to apply.
    if (next.length === 0) onClose();
  };

  const updateWidget = (id: string, next: WidgetState) => {
    onWidgetsChange(widgets.map((w) => (w.id === id ? next : w)));
  };

  /** Insert a fresh widget at a specific position. `position` is the
   *  index AFTER which the new widget should land. Use -1 to insert at
   *  the very beginning (before the first widget). */
  const insertWidgetAt = (transformName: string, position: number) => {
    const spec = getTransformSpec(transformName);
    if (!spec) return;
    const fresh: WidgetState = {
      id: `w_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      type: transformName,
      params: defaultParams(spec),
      applied: false,
    };
    const insertIndex = position + 1;
    const next = [...widgets.slice(0, insertIndex), fresh, ...widgets.slice(insertIndex)];
    onWidgetsChange(next);
  };

  return (
    <div className={styles.root}>
      <header className={styles.topBar}>
        <div className={styles.topBarLeft}>
          {transformPathId ? (
            <EditableArtifactTitle
              className={styles.titleChip}
              value={artifactName || 'Transform path'}
              transformPathId={transformPathId}
              icon={
                <span className={styles.titleChipIcon}>
                  {renderIconByName('path', 13, '#7C3AED')}
                </span>
              }
              onCommit={onRenameCommit}
            />
          ) : (
            <span className={styles.titleChip}>
              <span className={styles.titleChipIcon}>
                {renderIconByName('path', 13, '#7C3AED')}
              </span>
              <span>Transform path</span>
            </span>
          )}
          <button type="button" className={styles.iconBtn} title="Edit"><Edit3 size={14} /></button>
          <button type="button" className={styles.iconBtn} title="Find"><SearchIcon size={14} /></button>
          <button type="button" className={styles.iconBtn} title="Code"><Code2 size={14} /></button>
          <button type="button" className={styles.iconBtn} title="Refresh"><RefreshCw size={14} /></button>
          <button type="button" className={styles.iconBtn} title="Add transform"><Plus size={14} /></button>
          <span className={styles.topBarSep} />
          <button type="button" className={styles.iconBtn} title="Delete"><Trash2 size={14} /></button>
          <button type="button" className={styles.iconBtn} title="Hint"><Lightbulb size={14} /></button>
          <button type="button" className={styles.iconBtn} title="Expand"><ChevronsDown size={14} /></button>
          <button type="button" className={styles.iconBtn} title="Remove"><X size={14} /></button>
          <button type="button" className={styles.iconBtn} title="Collapse"><Minus size={14} /></button>
        </div>
        <div className={styles.topBarRight}>
          <label className={styles.outputNameChip} title="Output dataset name">
            <span className={styles.outputNameLabel}>Output</span>
            <input
              type="text"
              className={styles.outputNameInput}
              value={outputName}
              onChange={(e) => setOutputName(e.target.value)}
              disabled={running}
              spellCheck={false}
              size={Math.max(12, Math.min(40, outputName.length + 1))}
            />
          </label>
          <button type="button" className={styles.btnExpandAll}>
            <ChevronsDown size={12} />
            <span>Expand all</span>
          </button>
          <button
            type="button"
            // Schema-aware variant: blue when the stack compiles
            // cleanly, amber when chainCompileErrors carries
            // missing-param / drift / type problems. Mirrors the
            // Join builder's Apply button colour semantics.
            className={applyAllHasIssues ? styles.btnApplyAllWarn : styles.btnApplyAll}
            onClick={handleApplyAllClick}
            disabled={!canApplyAll}
            title={
              widgets.length === 0
                ? 'Add at least one widget'
                : trimmedOutput.length === 0
                ? 'Output name is required'
                : allApplied
                ? 'All widgets already applied — edit a field to re-enable'
                : applyAllHasIssues
                ? 'One or more widgets have missing or invalid parameters — apply may fail'
                : `Apply ${widgets.length} widget${widgets.length === 1 ? '' : 's'} → ${trimmedOutput}`
            }
          >
            {running ? <Loader2 size={12} className={styles.spinner} /> : <Save size={12} />}
            <span>{running ? 'Running…' : allApplied ? 'Applied' : 'Apply all'}</span>
          </button>
          <button type="button" className={styles.btnClose} onClick={onClose}>
            <X size={14} />
            <span>Close</span>
          </button>
        </div>
      </header>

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

          {runError && (
            <div className={styles.runError}>
              <strong>Apply all failed.</strong> {runError}
            </div>
          )}

          <div className={styles.stack}>
            {widgets.map((w, idx) => (
              <Widget
                key={w.id}
                instance={w}
                columns={columns}
                compileError={chainCompileErrors.get(w.id) ?? null}
                onChange={(next) => updateWidget(w.id, next)}
                onRemove={() => removeWidget(w.id)}
                onPreview={async (snapshot) => {
                  // Build the chain up to (and including) THIS widget,
                  // substituting the in-progress snapshot at this index
                  // so unsaved edits make it into the preview.
                  const slice = widgets.slice(0, idx + 1).map((wi) =>
                    wi.id === snapshot.id ? snapshot : wi,
                  );
                  return onPreviewStack(slice);
                }}
                onApply={async (snapshot) => {
                  // Per-widget Apply commit: replace this widget with
                  // the applied snapshot, persist the full stack to
                  // the parent, then commit the FULL stack (including
                  // unapplied/errored widgets) to the artifact. The
                  // server materialises only `applied=true` widgets
                  // but stores the full array as widget_snapshot, so
                  // work-in-progress survives a re-open.
                  const next = widgets.map((wi) => (wi.id === snapshot.id ? snapshot : wi));
                  onWidgetsChange(next);
                  await onCommitStack(next);
                }}
                onGenerate={(prompt) =>
                  onGenerateParams(
                    w.type,
                    columns.map((c) => ({ name: c.name, type: c.type })),
                    prompt,
                  )
                }
              />
            ))}
            {/* Single insertion search at the bottom — picks always
                append a fresh widget at the end of the stack. */}
            <WidgetInsertionSearch
              onAdd={(name) => insertWidgetAt(name, widgets.length - 1)}
              capabilities={capabilities}
            />
          </div>
        </main>
      )}

      {running && (
        <div className={styles.runOverlay} role="status" aria-live="polite">
          <Loader2 size={28} className={styles.spinner} />
          <div className={styles.runOverlayTitle}>Running transform path…</div>
          <div className={styles.runOverlayHint}>
            Materializing {widgets.length} step{widgets.length === 1 ? '' : 's'} into a new dataset
          </div>
        </div>
      )}
    </div>
  );
}

// ───────────────────────────────────────────────────── WIDGET CARD

interface WidgetProps {
  instance: WidgetState;
  columns: SchemaColumn[];
  /** Pre-flight compile error attributed to this widget by
   *  `validateChainSchema` — covers schema-drift (column dropped
   *  upstream), missing compiler, malformed expressions, etc. Null
   *  when the chain compiles cleanly through this widget. */
  compileError: string | null;
  onChange: (next: WidgetState) => void;
  onRemove: () => void;
  /** Phase G — runs a read-only preview of the chain up through this
   *  widget. Receives the in-progress snapshot so unsaved edits show
   *  up in the result. */
  onPreview: (snapshot: WidgetState) => Promise<PreviewResult>;
  /** Commit trigger — called after a successful preview with the
   *  applied snapshot. The parent merges the snapshot into its widgets
   *  array AND triggers the artifact commit (POST /apply on the canvas
   *  side). Throws if the commit fails so the widget surfaces the
   *  error in its own preview-error UI. */
  onApply: (snapshot: WidgetState) => Promise<void>;
  /** Phase H.3 — generate params via Claude Haiku from a free-text
   *  prompt. Resolves with a partial map of `fieldId → value` that
   *  the widget merges into its current params. */
  onGenerate: (prompt: string) => Promise<Record<string, unknown>>;
}

function Widget({ instance, columns, compileError, onChange, onRemove, onPreview, onApply, onGenerate }: WidgetProps) {
  const spec = getTransformSpec(instance.type);

  // Local handlers just compute the next snapshot and propagate up to
  // the parent's `editingWidgets` — BD is the source of truth.
  // Q.Aggregate Phase D — Aggregate widgets persisted before the merge
  // store legacy `{fn, column[, columns], output}` keys instead of
  // `aggregations`. Show them as a coerced list so the user sees what
  // the compiler will compile; first edit will persist the new shape.
  const params = useMemo(() => {
    if (instance.type !== 'Aggregate') return instance.params;
    const list = instance.params.aggregations;
    const hasNewShape = Array.isArray(list) && list.length > 0;
    if (hasNewShape) return instance.params;
    const hasLegacy = instance.params.fn != null
      && (instance.params.column != null || Array.isArray(instance.params.columns));
    if (!hasLegacy) return instance.params;
    return { ...instance.params, aggregations: coerceAggregations(instance.params) };
  }, [instance.type, instance.params]);
  const applied = instance.applied;
  // Phase C.5 — pass columns into validation so the Apply gate +
  // inline error helpers can detect type-incompatible column picks
  // (e.g. casting a Boolean to Integer).
  const valid = spec ? isParamsValid(spec, params, columns) : false;

  // Live preview state — strictly ephemeral (no persistence value).
  // Survives within a single editor session; resets on re-mount.
  const [previewing, setPreviewing] = useState(false);
  const [previewResult, setPreviewResult] = useState<PreviewResult | null>(null);

  // Phase H.2 — per-field "touched" tracking so we don't paint red
  // borders on fields the user hasn't engaged with yet. A failed
  // Apply attempt also flips every required field to touched so the
  // user sees what's missing at a glance.
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [localShowAllErrors, setLocalShowAllErrors] = useState(false);
  // Derived: once a widget is applied, ALL its errors light up
  // unconditionally. Reason: `applied=true` is the signal that the
  // user has already taken their best shot at this widget, so quiet
  // required-empty errors should surface immediately on re-open
  // (otherwise the persisted error_message from the server would have
  // no visual partner in the field list). Local flag still covers the
  // pre-Apply path (per-widget Apply click sets it true synchronously).
  const showAllErrors = localShowAllErrors || instance.applied;

  // Persisted UI state — collapse / error message live on the widget
  // itself so they survive a re-open via widget_snapshot. Source of
  // truth is `instance`; mutations flow through `onChange`.
  const collapsed = instance.collapsed ?? false;
  const previewError = instance.errorMessage ?? null;

  const allFieldErrors = spec ? getFieldErrors(spec, params, columns) : {};

  // Aggregated error list for the WidgetErrorIndicator. Three signals
  // all surface here once Apply has been attempted:
  //   • allFieldErrors  — required-empty / type-mismatch params
  //   • compileError    — schema drift / chain compile failure
  //   • previewError    — preview or canvas-commit failure
  // Stays empty before the first Apply attempt (per the post-Apply
  // rule). Once the user clicks Apply, anything that goes wrong lights
  // up the header icon.
  const aggregatedErrors = useMemo(() => {
    if (!spec) return [] as string[];
    if (!showAllErrors && !previewError) return [];
    const lines: string[] = [];
    for (const [fieldId, msg] of Object.entries(allFieldErrors)) {
      lines.push(`${fieldId}: ${msg}`);
    }
    if (compileError) lines.push(`compile: ${compileError}`);
    if (previewError) lines.push(`apply: ${previewError}`);
    return lines;
  }, [spec, allFieldErrors, showAllErrors, compileError, previewError]);

  // Phase H.3 — Generate AI inline panel state.
  const [generateOpen, setGenerateOpen]       = useState(false);
  const [generatePrompt, setGeneratePrompt]   = useState('');
  const [generating, setGenerating]           = useState(false);
  const [generateError, setGenerateError]     = useState<string | null>(null);

  const handleGenerateSubmit = async () => {
    const trimmed = generatePrompt.trim();
    if (!trimmed || generating) return;
    setGenerating(true);
    setGenerateError(null);
    try {
      const aiParams = await onGenerate(trimmed);
      // Merge over current params, only honouring known field ids
      // (the endpoint already filters but defence in depth).
      const knownIds = new Set((spec?.fields ?? []).map((f) => f.id));
      const next: typeof params = { ...params };
      for (const [k, v] of Object.entries(aiParams)) {
        if (knownIds.has(k)) next[k] = v as FieldValue;
      }
      onChange({ ...instance, params: next, applied: false });
      // Mark every field as touched so any remaining errors surface
      // (helps the user see what Claude couldn't fill).
      setTouched(Object.fromEntries((spec?.fields ?? []).map((f) => [f.id, true])));
      setGenerateOpen(false);
      setGeneratePrompt('');
    } catch (e: any) {
      setGenerateError(e?.message ?? 'Generate failed');
    } finally {
      setGenerating(false);
    }
  };

  const handleParamChange = (id: string, value: FieldValue) => {
    // @contract: C2 — the ONLY non-AI path that flips applied:true → false.
    // Touching any param is what flips the widget back to "not
    // applied". Stale preview rows + errors also clear so the user
    // isn't looking at output that doesn't match the edited config.
    onChange({
      ...instance,
      params: { ...params, [id]: value },
      applied: false,
      errorMessage: null,
    });
    if (!touched[id]) setTouched((prev) => ({ ...prev, [id]: true }));
    if (previewResult) setPreviewResult(null);
  };

  const handleApply = async () => {
    // @contract: C1 + C7 — Apply is a one-way transition (false → true).
    // The user takes it back to false only via C2. The button is
    // disabled when `applied` is already true, so these guards are
    // belt-and-braces against rapid double-clicks.
    if (applied || previewing) return;
    setLocalShowAllErrors(true);
    setPreviewing(true);

    // @contract: C1 + C7 — the optimistic flip. Source of truth for
    // local UI state; the server commit below mirrors it to
    // widget_snapshot. Compile/materialise errors do NOT unset
    // applied (C1 invariant); they surface via the canvas node's
    // status chip and the per-widget errorMessage.
    const snapshot: WidgetState = {
      ...instance,
      applied: true,
      collapsed: true,
      errorMessage: null,
    };
    onChange(snapshot);

    let errorMsg: string | null = null;
    try {
      const result = await onPreview(snapshot);
      setPreviewResult(result);
    } catch (e: any) {
      errorMsg = e?.message ?? 'Preview failed';
    }

    try {
      await onApply(snapshot);
    } catch (e: any) {
      if (!errorMsg) errorMsg = e?.message ?? 'Save failed';
    }

    if (errorMsg) onChange({ ...snapshot, errorMessage: errorMsg });
    setPreviewing(false);
  };

  if (!spec) {
    return (
      <article className={styles.widget}>
        <header className={styles.widgetHeader}>
          <span className={styles.widgetTitle}>{instance.type}</span>
          <span className={styles.widgetSpacer} />
          <div className={styles.widgetTools}>
            <button type="button" className={styles.widgetToolBtn} onClick={onRemove}>
              <Trash2 size={12} />
            </button>
          </div>
        </header>
        <div className={styles.widgetBody}>
          <div className={styles.placeholder}>
            <div>Unknown transform type: <strong>{instance.type}</strong></div>
            <div className={styles.placeholderHint}>Not in the catalog.</div>
          </div>
        </div>
      </article>
    );
  }

  return (
    // @contract: C4 — only `.widgetErrored` (red) is a real signal.
    // Do NOT add a `.widgetApplied` green class here or anywhere else.
    <article className={`${styles.widget} ${previewError ? styles.widgetErrored : ''}`}>
      <header className={styles.widgetHeader}>
        <span className={styles.widgetTitleIcon}>
          {renderIconByName('function', 12, 'currentColor')}
        </span>
        <span className={styles.widgetTitle}>{spec.name}</span>
        <span className={styles.widgetSpacer} />
        {aggregatedErrors.length > 0 && (
          <Tooltip
            placement="top"
            maxWidth={320}
            content={
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                {aggregatedErrors.map((line, i) => (
                  <div key={i}>{line}</div>
                ))}
              </div>
            }
          >
            <button
              type="button"
              className={styles.widgetErrorIndicator}
              onClick={() => {
                // Click expands the widget (so the user can see inline
                // errors next to each field) and flips showAllErrors so
                // any quiet required-empty errors light up too.
                onChange({ ...instance, collapsed: false });
                setLocalShowAllErrors(true);
              }}
              aria-label={`${aggregatedErrors.length} error${aggregatedErrors.length === 1 ? '' : 's'}`}
            >
              {renderIconByName('error', 14, '#dc2626')}
            </button>
          </Tooltip>
        )}
        <div className={styles.widgetTools}>
          <button type="button" className={styles.widgetToolBtn} onClick={onRemove}>
            <X size={12} />
            <span>Cancel</span>
          </button>
          <button type="button" className={styles.widgetToolBtn} disabled>
            <Plus size={12} />
            <span>Preview</span>
          </button>
          <button
            type="button"
            className={`${styles.widgetToolBtn} ${generateOpen ? styles.widgetToolBtnActive : ''}`}
            onClick={() => setGenerateOpen((v) => !v)}
            title="Generate with AI"
          >
            <Sparkles size={12} />
            <span>Generate</span>
          </button>
          <button type="button" className={styles.widgetToolBtn} aria-label="Duplicate" title="Duplicate">
            <Copy size={12} />
          </button>
          <button
            type="button"
            className={styles.widgetToolBtn}
            aria-label="Delete"
            title="Delete"
            onClick={onRemove}
          >
            <Trash2 size={12} />
          </button>
          <button
            type="button"
            className={styles.widgetToolBtn}
            aria-label={collapsed ? 'Expand widget' : 'Collapse widget'}
            title={collapsed ? 'Expand' : 'Collapse'}
            onClick={() => onChange({ ...instance, collapsed: !collapsed })}
          >
            {collapsed ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
          </button>
        </div>
      </header>

      {!collapsed && (
      <div className={styles.widgetBody}>
        {generateOpen && (
          <div className={styles.generatePanel}>
            <div className={styles.generatePanelHeader}>
              <Sparkles size={12} />
              <span>Describe what you want — Claude fills in the fields.</span>
            </div>
            <div className={styles.generatePanelRow}>
              <input
                type="text"
                className={styles.generateInput}
                value={generatePrompt}
                onChange={(e) => setGeneratePrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleGenerateSubmit();
                  }
                }}
                placeholder={`e.g. ${spec.name === 'Filter rows' ? 'rows where age is at least 18' : 'group by country, average spend'}`}
                disabled={generating}
                autoFocus
              />
              <button
                type="button"
                className={styles.btnGenerateGo}
                onClick={handleGenerateSubmit}
                disabled={generating || generatePrompt.trim().length === 0}
              >
                {generating ? <Loader2 size={11} className={styles.spinner} /> : <Sparkles size={11} />}
                <span>{generating ? 'Thinking…' : 'Generate'}</span>
              </button>
              <button
                type="button"
                className={styles.btnGenerateCancel}
                onClick={() => { setGenerateOpen(false); setGenerateError(null); }}
                disabled={generating}
              >
                <X size={12} />
              </button>
            </div>
            {generateError && (
              <div className={styles.generatePanelError}>{generateError}</div>
            )}
          </div>
        )}

        <div className={styles.fieldList}>
          {spec.fields.map((field) => {
            const errMsg = allFieldErrors[field.id];
            // Phase H.2 + C.5 — required-empty errors stay quiet
            // until the user touches the field or clicks Apply.
            // Errors on already-filled fields (mostly C.5 type
            // incompatibilities surfaced from persisted state) show
            // immediately so the user sees data drift before Apply.
            const v = params[field.id];
            const isFilled = Array.isArray(v) ? v.length > 0 : v != null && v !== '';
            const showError = !!errMsg && (showAllErrors || touched[field.id] || isFilled);
            return (
              <div
                key={field.id}
                className={`${styles.fieldRow} ${showError ? styles.fieldRowError : ''}`}
              >
                <label className={styles.fieldLabel}>
                  {field.label}
                  {field.required && <span className={styles.fieldRequired}> *</span>}
                </label>
                <div className={styles.fieldControl}>
                  {/* @contract: C3 — DO NOT pass `disabled={applied}` here.
                      Fields must remain editable when applied=true,
                      otherwise the user has no way to trigger C2 and
                      the flag becomes permanently locked. */}
                  <FieldRenderer
                    field={field}
                    value={params[field.id] ?? null}
                    onChange={(v) => handleParamChange(field.id, v)}
                    columns={columns}
                    invalid={showError}
                  />
                  {showError ? (
                    <div className={styles.fieldErrorMsg}>{errMsg}</div>
                  ) : field.helperText ? (
                    <div className={styles.fieldHelper}>{field.helperText}</div>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>

        {previewError && (
          <div className={styles.previewError}>
            <strong>Preview failed.</strong> {previewError}
          </div>
        )}

        {previewResult && (() => {
          const myFallbacks = previewResult.fallbackCounts?.[instance.id];
          if (!myFallbacks) return null;
          const entries = Object.entries(myFallbacks).filter(([, n]) => n > 0);
          if (entries.length === 0) return null;
          const total = entries.reduce((acc, [, n]) => acc + n, 0);
          return (
            <div className={styles.castErrorBadge}>
              <strong>{total.toLocaleString()} row{total === 1 ? '' : 's'}</strong>
              {' '}hit the fallback — {entries.map(([col, n]) => `${col}: ${n.toLocaleString()}`).join(', ')}
              {' '}<span className={styles.castErrorBadgeHint}>(NULL or your default value)</span>
            </div>
          );
        })()}

        {previewResult && (
          <PreviewTable result={previewResult} />
        )}
      </div>
      )}

      {!collapsed && (
      <footer className={styles.widgetFooter}>
        <button type="button" className={styles.btnWidgetCancel} onClick={onRemove}>
          Cancel
        </button>
        {/* @contract: C5 — Per-widget Apply button. `disabled={applied || previewing}`
            is the ONLY mechanism preventing a redundant re-Apply when
            the widget is already applied. Label is "Applied" (sticky)
            until the user touches a field (C2). Do NOT add success
            colour theming — see C4. */}
        <button
          type="button"
          className={styles.btnWidgetApply}
          onClick={handleApply}
          disabled={applied || previewing}
        >
          {previewing
            ? <><Loader2 size={11} className={styles.spinner} /> <span>Running…</span></>
            : applied ? 'Applied' : 'Apply'}
        </button>
      </footer>
      )}
    </article>
  );
}

// ───────────────────────────────────────────────────── PREVIEW TABLE

function PreviewTable({ result }: { result: PreviewResult }) {
  const { rows, schema, rowCount } = result;
  return (
    <div className={styles.preview}>
      <div className={styles.previewHeader}>
        Showing {rowCount} {rowCount === 1 ? 'row' : 'rows'}
        {' · '}{schema.length} {schema.length === 1 ? 'column' : 'columns'}
      </div>
      <div className={styles.previewTableWrap}>
        <table className={styles.previewTable}>
          <thead>
            <tr>
              {schema.map((col) => (
                <th key={col.name} className={styles.previewTh}>
                  <span className={styles.previewThName}>{col.name}</span>
                  <span className={styles.previewThType}>{col.type}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, ri) => (
              <tr key={ri} className={ri % 2 === 1 ? styles.previewTrStripe : ''}>
                {schema.map((col) => (
                  <td key={col.name} className={styles.previewTd}>
                    {renderPreviewCell(row[col.name])}
                  </td>
                ))}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td className={styles.previewEmpty} colSpan={schema.length}>
                  No rows match the current chain.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function renderPreviewCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

// ───────────────────────────────────────────────────── FIELD RENDERER

interface FieldRendererProps {
  field: FieldSpec;
  value: FieldValue;
  onChange: (value: FieldValue) => void;
  columns: SchemaColumn[];
  disabled?: boolean;
  invalid?: boolean;
}

function FieldRenderer({ field, value, onChange, columns, disabled, invalid }: FieldRendererProps) {
  switch (field.type) {
    case 'column':
      return <ColumnPicker field={field} value={value as string | null} onChange={onChange} columns={columns} disabled={disabled} invalid={invalid} />;
    case 'columns':
      return <ColumnsPicker field={field} value={(value as string[]) ?? []} onChange={onChange} columns={columns} disabled={disabled} invalid={invalid} />;
    case 'enum':
      return <EnumSelect field={field} value={value as string | null} onChange={onChange} disabled={disabled} invalid={invalid} />;
    case 'text':
      return <TextInput field={field} value={(value as string) ?? ''} onChange={onChange} disabled={disabled} invalid={invalid} />;
    case 'number':
      return <NumberInput field={field} value={value as number | null} onChange={onChange} disabled={disabled} invalid={invalid} />;
    case 'expression':
      return <ExpressionInput field={field} value={(value as string) ?? ''} onChange={onChange} disabled={disabled} invalid={invalid} />;
    case 'pattern':
      return <PatternInput field={field} value={(value as string) ?? ''} onChange={onChange} disabled={disabled} invalid={invalid} />;
    case 'aggregationList':
      return <AggregationListInput value={(value as AggregationItem[]) ?? []} onChange={onChange} columns={columns} disabled={disabled} />;
    case 'columnOrLiteral':
      return <ColumnOrLiteralInput field={field} value={value} onChange={onChange} columns={columns} disabled={disabled} invalid={invalid} />;
  }
}

// Filter columns by the field's `acceptsGroups` (when declared).
function filterColumns(columns: SchemaColumn[], field: FieldSpec): SchemaColumn[] {
  if (!field.acceptsGroups || field.acceptsGroups.length === 0) return columns;
  return columns.filter((c) => {
    const group = getColumnGroup(c.type);
    return group !== null && field.acceptsGroups!.includes(group);
  });
}

// ── ColumnPicker (single) ─────────────────────────────────────────

function ColumnPicker({
  field, value, onChange, columns, disabled, invalid,
}: {
  field: FieldSpec;
  value: string | null;
  onChange: (v: FieldValue) => void;
  columns: SchemaColumn[];
  disabled?: boolean;
  invalid?: boolean;
}) {
  const opts = useMemo(() => filterColumns(columns, field), [columns, field]);
  return (
    <select
      className={`${styles.select} ${invalid ? styles.controlInvalid : ''}`}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value || null)}
      disabled={disabled}
    >
      <option value="">{field.placeholder ?? 'Select a column…'}</option>
      {opts.map((c) => (
        <option key={c.name} value={c.name}>
          {c.name} — {c.type}
        </option>
      ))}
    </select>
  );
}

// ── ColumnsPicker (multi) ─────────────────────────────────────────

function ColumnsPicker({
  field, value, onChange, columns, disabled, invalid,
}: {
  field: FieldSpec;
  value: string[];
  onChange: (v: FieldValue) => void;
  columns: SchemaColumn[];
  disabled?: boolean;
  invalid?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const opts = useMemo(() => filterColumns(columns, field), [columns, field]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const toggle = (name: string) => {
    const next = value.includes(name)
      ? value.filter((n) => n !== name)
      : [...value, name];
    onChange(next);
  };

  const remove = (name: string) => onChange(value.filter((n) => n !== name));

  return (
    <div className={styles.colsPicker} ref={ref}>
      <div className={`${styles.colsPickerChips} ${invalid ? styles.controlInvalid : ''}`}>
        {value.map((name) => (
          <span key={name} className={styles.colChip}>
            <span>{name}</span>
            {!disabled && (
              <button
                type="button"
                className={styles.colChipRemove}
                onClick={() => remove(name)}
                aria-label={`Remove ${name}`}
              >
                <X size={10} />
              </button>
            )}
          </span>
        ))}
        {!disabled && (
          <button
            type="button"
            className={styles.colsPickerAdd}
            onClick={() => setOpen((v) => !v)}
          >
            <Plus size={11} />
            <span>{value.length === 0 ? 'Select columns' : 'Add'}</span>
            <ChevronDown size={10} />
          </button>
        )}
      </div>
      {open && (
        <div className={styles.colsDropdown}>
          {opts.length === 0 ? (
            <div className={styles.colsDropdownEmpty}>No matching columns.</div>
          ) : (
            opts.map((c) => {
              const selected = value.includes(c.name);
              return (
                <button
                  key={c.name}
                  type="button"
                  className={`${styles.colsDropdownItem} ${selected ? styles.colsDropdownItemActive : ''}`}
                  onClick={() => toggle(c.name)}
                >
                  <input type="checkbox" checked={selected} readOnly />
                  <span className={styles.colsDropdownName}>{c.name}</span>
                  <span className={styles.colsDropdownType}>{c.type}</span>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

// ── EnumSelect ────────────────────────────────────────────────────

function EnumSelect({
  field, value, onChange, disabled, invalid,
}: {
  field: FieldSpec;
  value: string | null;
  onChange: (v: FieldValue) => void;
  disabled?: boolean;
  invalid?: boolean;
}) {
  return (
    <select
      className={`${styles.select} ${invalid ? styles.controlInvalid : ''}`}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value || null)}
      disabled={disabled}
    >
      <option value="">{field.placeholder ?? 'Choose…'}</option>
      {(field.options ?? []).map((opt) => (
        <option key={opt} value={opt}>{opt}</option>
      ))}
    </select>
  );
}

// ── TextInput ─────────────────────────────────────────────────────

function TextInput({
  field, value, onChange, disabled, invalid,
}: {
  field: FieldSpec;
  value: string;
  onChange: (v: FieldValue) => void;
  disabled?: boolean;
  invalid?: boolean;
}) {
  return (
    <input
      type="text"
      className={`${styles.input} ${invalid ? styles.controlInvalid : ''}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={field.placeholder}
      disabled={disabled}
    />
  );
}

// ── NumberInput ───────────────────────────────────────────────────

function NumberInput({
  field, value, onChange, disabled, invalid,
}: {
  field: FieldSpec;
  value: number | null;
  onChange: (v: FieldValue) => void;
  disabled?: boolean;
  invalid?: boolean;
}) {
  return (
    <input
      type="number"
      className={`${styles.input} ${invalid ? styles.controlInvalid : ''}`}
      value={value ?? ''}
      onChange={(e) => {
        const v = e.target.value;
        onChange(v === '' ? null : Number(v));
      }}
      placeholder={field.placeholder}
      disabled={disabled}
    />
  );
}

// ── ExpressionInput ───────────────────────────────────────────────

function ExpressionInput({
  field, value, onChange, disabled, invalid,
}: {
  field: FieldSpec;
  value: string;
  onChange: (v: FieldValue) => void;
  disabled?: boolean;
  invalid?: boolean;
}) {
  return (
    <textarea
      className={`${styles.expression} ${invalid ? styles.controlInvalid : ''}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={field.placeholder ?? 'Enter expression…'}
      rows={2}
      disabled={disabled}
    />
  );
}

// ── PatternInput (Phase C.3) ──────────────────────────────────────
// Compound control: a presets dropdown next to a freeform text input.
// Picking a preset writes its value into the field; the dropdown
// auto-shows "Custom" when the current value matches none of the
// presets (so direct edits flip it to Custom transparently).

const PATTERN_CUSTOM = '__custom__';

function PatternInput({
  field, value, onChange, disabled, invalid,
}: {
  field: FieldSpec;
  value: string;
  onChange: (v: FieldValue) => void;
  disabled?: boolean;
  invalid?: boolean;
}) {
  const presets = field.presets ?? [];
  // Match by VALUE; if no preset matches, show "Custom".
  const matched = presets.find((p) => p.value === value);
  const selectedKey = matched ? matched.name : PATTERN_CUSTOM;

  const handlePresetChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const key = e.target.value;
    if (key === PATTERN_CUSTOM) {
      // Picking "Custom" doesn't replace the value — the user just
      // wants to keep editing what's there.
      return;
    }
    const preset = presets.find((p) => p.name === key);
    if (preset) onChange(preset.value);
  };

  return (
    <div className={styles.patternInput}>
      <select
        className={styles.patternSelect}
        value={selectedKey}
        onChange={handlePresetChange}
        disabled={disabled}
      >
        {presets.map((p) => (
          <option key={p.name} value={p.name}>{p.name}</option>
        ))}
        <option value={PATTERN_CUSTOM}>Custom</option>
      </select>
      <input
        type="text"
        className={`${styles.input} ${invalid ? styles.controlInvalid : ''}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={field.placeholder}
        disabled={disabled}
        spellCheck={false}
      />
    </div>
  );
}

// ── ColumnOrLiteralInput (Phase 6) ────────────────────────────────
// Toggle between a Column-mode dropdown and a Literal-mode text input.
// Auto-detects the literal's type from its content so the persisted
// value carries `literalType` (used by the compiler to emit a typed
// PG cast). Legacy raw-string persistence is normalised by
// `parseColumnOrLiteral` on every render.

function inferLiteralTypeForUi(value: string): ColumnOrLiteralValue['literalType'] {
  if (value === '') return 'String';
  const trimmed = value.trim();
  if (/^(true|false)$/i.test(trimmed)) return 'Boolean';
  if (/^-?\d+$/.test(trimmed)) return 'Integer';
  if (/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(trimmed)) return 'Decimal';
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(trimmed)) return 'Timestamp';
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return 'Date';
  return 'String';
}

function ColumnOrLiteralInput({
  field, value, onChange, columns, disabled, invalid,
}: {
  field: FieldSpec;
  value: FieldValue;
  onChange: (v: FieldValue) => void;
  columns: SchemaColumn[];
  disabled?: boolean;
  invalid?: boolean;
}) {
  // Normalize to the typed shape every render — handles legacy
  // raw-string persistence transparently.
  const ref = useMemo(() => parseColumnOrLiteral(value), [value]);
  const opts = useMemo(() => filterColumns(columns, field), [columns, field]);

  const setKind = (kind: 'column' | 'literal') => {
    if (kind === ref.kind) return;
    // Switching mode resets the value — column names and literals
    // rarely overlap meaningfully; an empty value lets the user
    // start fresh in the new mode.
    onChange({ kind, value: '', ...(kind === 'literal' ? { literalType: 'String' } : {}) });
  };

  const handleColumnChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    onChange({ kind: 'column', value: e.target.value });
  };

  const handleLiteralChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    onChange({ kind: 'literal', value: v, literalType: inferLiteralTypeForUi(v) });
  };

  return (
    <div className={styles.colLitInput}>
      <div className={styles.colLitToggle} role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={ref.kind === 'column'}
          className={`${styles.colLitToggleBtn} ${ref.kind === 'column' ? styles.colLitToggleBtnActive : ''}`}
          onClick={() => setKind('column')}
          disabled={disabled}
        >
          Column
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={ref.kind === 'literal'}
          className={`${styles.colLitToggleBtn} ${ref.kind === 'literal' ? styles.colLitToggleBtnActive : ''}`}
          onClick={() => setKind('literal')}
          disabled={disabled}
        >
          Literal
        </button>
      </div>
      <div className={styles.colLitValue}>
        {ref.kind === 'column' ? (
          <select
            className={`${styles.select} ${invalid ? styles.controlInvalid : ''}`}
            value={ref.value}
            onChange={handleColumnChange}
            disabled={disabled}
          >
            <option value="">{field.placeholder ?? 'Select a column…'}</option>
            {opts.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name} — {c.type}
              </option>
            ))}
          </select>
        ) : (
          <>
            <input
              type="text"
              className={`${styles.input} ${invalid ? styles.controlInvalid : ''}`}
              value={ref.value}
              onChange={handleLiteralChange}
              placeholder={field.placeholder ?? 'Enter a literal value…'}
              disabled={disabled}
              spellCheck={false}
            />
            {ref.value !== '' && (
              <span className={styles.colLitTypeBadge}>{ref.literalType ?? 'String'}</span>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ── AggregationListInput (Q.Aggregate Phase D) ────────────────────
// Multi-row editor for the merged Aggregate spec. Each row is one
// AggregationItem: fn + (column | expression) + optional percentile +
// alias. Foundry-style "Aggregations list" — add rows for parallel
// aggregations, no need for a second widget.

const PERCENTILE_PRESETS = [25, 50, 75, 90, 99];

function newAggregationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `agg_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `agg_${Math.random().toString(36).slice(2, 10)}`;
}

function AggregationListInput({
  value, onChange, columns, disabled,
}: {
  value: AggregationItem[];
  onChange: (v: FieldValue) => void;
  columns: SchemaColumn[];
  disabled?: boolean;
}) {
  const updateItem = (idx: number, patch: Partial<AggregationItem>) => {
    const next = value.map((it, i) => (i === idx ? { ...it, ...patch } : it));
    onChange(next);
  };
  const removeItem = (idx: number) => {
    onChange(value.filter((_, i) => i !== idx));
  };
  const addItem = () => {
    onChange([
      ...value,
      { id: newAggregationId(), fn: 'Sum', alias: '' },
    ]);
  };

  return (
    <div className={styles.aggList}>
      {value.length === 0 && (
        <div className={styles.aggListEmpty}>
          No aggregations yet. Add one to start.
        </div>
      )}
      {value.map((it, idx) => (
        <AggregationRow
          key={it.id || idx}
          index={idx}
          item={it}
          columns={columns}
          disabled={disabled}
          onPatch={(patch) => updateItem(idx, patch)}
          onRemove={() => removeItem(idx)}
        />
      ))}
      {!disabled && (
        <button type="button" className={styles.aggListAdd} onClick={addItem}>
          <Plus size={11} />
          <span>Add aggregation</span>
        </button>
      )}
    </div>
  );
}

function AggregationRow({
  index, item, columns, disabled, onPatch, onRemove,
}: {
  index: number;
  item: AggregationItem;
  columns: SchemaColumn[];
  disabled?: boolean;
  onPatch: (patch: Partial<AggregationItem>) => void;
  onRemove: () => void;
}) {
  const isCustom = item.fn === 'Custom expression';
  const isPercentile = item.fn === 'Percentile';

  const handleFnChange = (fn: string) => {
    // Switching fn drops fields the new fn doesn't use, to avoid
    // stale validation (e.g. Custom expression keeping a column).
    const patch: Partial<AggregationItem> = { fn };
    if (fn === 'Custom expression') {
      patch.column = undefined;
      patch.percentile = undefined;
    } else if (fn === 'Percentile') {
      patch.expression = undefined;
      // Sensible default — median when picking Percentile fresh.
      if (item.percentile == null) patch.percentile = 50;
    } else {
      patch.expression = undefined;
      patch.percentile = undefined;
    }
    onPatch(patch);
  };

  return (
    <div className={styles.aggRow}>
      <div className={styles.aggRowHeader}>
        <span className={styles.aggRowIndex}>#{index + 1}</span>
        {!disabled && (
          <button
            type="button"
            className={styles.aggRowRemove}
            onClick={onRemove}
            aria-label="Remove aggregation"
            title="Remove"
          >
            <X size={11} />
          </button>
        )}
      </div>

      <div className={styles.aggRowFields}>
        <div className={styles.aggField}>
          <label className={styles.aggFieldLabel}>Function</label>
          <select
            className={styles.select}
            value={item.fn}
            onChange={(e) => handleFnChange(e.target.value)}
            disabled={disabled}
          >
            {AGGREGATION_FUNCTIONS.map((f) => (
              <option key={f} value={f}>{f}</option>
            ))}
          </select>
        </div>

        {isCustom ? (
          <div className={`${styles.aggField} ${styles.aggFieldGrow}`}>
            <label className={styles.aggFieldLabel}>Expression</label>
            <input
              type="text"
              className={styles.input}
              value={item.expression ?? ''}
              onChange={(e) => onPatch({ expression: e.target.value })}
              placeholder="e.g. SUM(price * qty)"
              disabled={disabled}
              spellCheck={false}
              style={{ fontFamily: "'Source Code Pro', 'SF Mono', Menlo, Consolas, monospace" }}
            />
          </div>
        ) : (
          <div className={styles.aggField}>
            <label className={styles.aggFieldLabel}>Column</label>
            <select
              className={styles.select}
              value={item.column ?? ''}
              onChange={(e) => onPatch({ column: e.target.value || undefined })}
              disabled={disabled}
            >
              <option value="">Select…</option>
              {columns.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name} — {c.type}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className={styles.aggField}>
          <label className={styles.aggFieldLabel}>Alias</label>
          <input
            type="text"
            className={styles.input}
            value={item.alias}
            onChange={(e) => onPatch({ alias: e.target.value })}
            placeholder="output_name"
            disabled={disabled}
            spellCheck={false}
          />
        </div>
      </div>

      {isPercentile && (
        <div className={styles.aggPercentileRow}>
          <span className={styles.aggFieldLabel}>Percentile</span>
          <div className={styles.aggPercentileChips}>
            {PERCENTILE_PRESETS.map((p) => {
              const active = item.percentile === p;
              return (
                <button
                  key={p}
                  type="button"
                  className={`${styles.aggPercentileChip} ${active ? styles.aggPercentileChipActive : ''}`}
                  onClick={() => onPatch({ percentile: p })}
                  disabled={disabled}
                >
                  P{p}
                </button>
              );
            })}
            <input
              type="number"
              className={styles.aggPercentileCustom}
              value={item.percentile ?? ''}
              onChange={(e) => {
                const v = e.target.value;
                onPatch({ percentile: v === '' ? undefined : Number(v) });
              }}
              min={0}
              max={100}
              step={0.1}
              placeholder="custom"
              disabled={disabled}
            />
          </div>
        </div>
      )}
    </div>
  );
}

// ── WidgetInsertionSearch ─────────────────────────────────────────
// Inline picker rendered between widgets. Collapsed: a slim search
// bar. Click / focus → expands into the FULL TransformPickerBody
// (column chips + category sidebar + transform list) — same body as
// the empty-stack landing view. Picking a transform appends a fresh
// widget AFTER the widget this search sits below.
//
// Keyboard:
//   - `/` (global) focuses the topmost visible insertion search.
//   - `Escape` collapses the expanded picker.

function WidgetInsertionSearch({
  onAdd, capabilities,
}: {
  onAdd: (transformName: string) => void;
  capabilities?: import('@/lib/pipelines/capabilities').RuntimeCapabilities;
}) {
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [activeCategory, setActiveCategory] = useState('All');
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Close on outside click.
  useEffect(() => {
    if (!expanded) return;
    const onDoc = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setExpanded(false);
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [expanded]);

  // Global `/` shortcut — focus the topmost visible insertion search.
  // We guard with the `data-insertion-search` attribute so multiple
  // siblings don't fight; only the first one in DOM order wins.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/') return;
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea') return; // already typing
      const first = document.querySelector<HTMLInputElement>(
        'input[data-insertion-search="true"]',
      );
      if (first) {
        e.preventDefault();
        first.focus();
        first.select();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const handlePick = (name: string) => {
    onAdd(name);
    // Reset to a clean state so the next interaction starts fresh.
    setQuery('');
    setActiveCategory('All');
    setExpanded(false);
    inputRef.current?.blur();
  };

  return (
    <div
      className={`${styles.insertionSearch} ${expanded ? styles.insertionSearchExpanded : ''}`}
      ref={containerRef}
    >
      <div className={styles.insertionSearchBar}>
        <span className={styles.insertionSearchIcon}>
          <SearchIcon size={12} />
        </span>
        <input
          ref={inputRef}
          type="text"
          className={styles.insertionSearchInput}
          value={query}
          placeholder="Search transforms and columns…"
          data-insertion-search="true"
          onChange={(e) => { setQuery(e.target.value); setExpanded(true); }}
          onFocus={() => setExpanded(true)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setExpanded(false);
              inputRef.current?.blur();
            }
          }}
          spellCheck={false}
        />
        {expanded && (
          <button
            type="button"
            className={styles.insertionSearchClose}
            onClick={() => { setExpanded(false); setQuery(''); inputRef.current?.blur(); }}
            aria-label="Close"
          >
            <X size={11} />
          </button>
        )}
        <kbd className={styles.insertionSearchKbd}>/</kbd>
      </div>
      {expanded && (
        <div className={styles.insertionSearchBody}>
          <TransformPickerBody
            query={query}
            activeCategory={activeCategory}
            onCategoryChange={setActiveCategory}
            onPick={handlePick}
            capabilities={capabilities}
          />
        </div>
      )}
    </div>
  );
}
