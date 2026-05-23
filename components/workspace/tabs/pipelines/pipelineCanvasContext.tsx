// components/workspace/tabs/pipelines/pipelineCanvasContext.tsx
// Read-only canvas state exposed to peripheral surfaces (rail panels,
// future inspectors). Decouples PipelineCanvas's internal node array
// from the views that just need a typed projection of it.
//
// Add a new projection here when a panel needs canvas-derived data —
// keeps the canvas component lean and the consumers strongly typed.

'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { Node as FlowNode } from 'reactflow';
import type {
  PipelineOutputKind,
  PipelineOutputNodeData,
  AddedColumn,
} from './PipelineOutputNode';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import { resolveWriteMode, type WriteMode } from '@/lib/pipelines/writeMode';
import { validateColumn } from './rightRail/columnValidation';

export type { AddedColumn };

export interface PipelineOutputSummary {
  /** ReactFlow node id — use this to focus / scroll the canvas to
   *  the output card when the user clicks one in the panel. */
  nodeId: string;
  outputId: string;
  kind: PipelineOutputKind;
  name: string;
  sourceDatasetId: string;
  status: 'pending' | 'deployed';
  /** User-applied per-column type overrides. Mirrors the field on
   *  the canvas node so detail views can render without keeping a
   *  parallel local state. */
  typeOverrides: Record<string, string>;
  /** User-excluded column names. */
  excludedColumns: string[];
  /** User-renamed columns keyed by upstream name. */
  columnNames: Record<string, string>;
  /** Manually-added columns that don't exist in the upstream. */
  addedColumns: AddedColumn[];
  /** ISO timestamp the user normalised the stack at, or `null`
   *  when no normalisation is currently in effect. */
  normalizedAt: string | null;
  /** Pre-computed issue flags. Derived once in the provider from
   *  the same inputs every consumer would otherwise re-derive
   *  themselves — guarantees the deploy panel, the output node's
   *  red border, the bottom-panel error collector and any future
   *  surface all agree on whether THIS output has problems.
   *
   *  `hasError`   → mismatch / unmatched-added — blocks deploy.
   *  `hasWarning` → dropped columns / unsupported types — deploy
   *                 proceeds but the user is warned.
   *
   *  Both are `false` while the upstream schema is still loading
   *  (false negatives are preferred over a flicker of false red);
   *  the values flip the moment the cache lands.
   *  Normalised outputs always report both as `false`. */
  hasError: boolean;
  hasWarning: boolean;
  /** Dataset row id this output produced on its last successful
   *  deploy. `null` until first deploy lands. Used by surfaces that
   *  link out to the produced dataset (e.g. the "Open dataset"
   *  affordance on a deployed output, deployment history rows).
   *  Set only when `kind === 'dataset'`. */
  producedDatasetId: string | null;
  /** Object-type id this output produced. Same lifecycle as
   *  `producedDatasetId` but for `kind === 'object_type'` outputs. */
  producedObjectTypeId: string | null;
  /** User-picked icon + colour for `kind === 'object_type'` outputs
   *  (set via the IconColorPicker in the detail view). `null` for
   *  dataset outputs and for object_type outputs the user hasn't
   *  customised — callers fall back to the kind's default. */
  iconName: string | null;
  iconColor: string | null;
  /** Plural-form name for `kind === 'object_type'` outputs. `null`
   *  when the user hasn't customised; default is `${name}s`. */
  pluralName: string | null;
  /** ISO timestamp of the last successful deploy for this output.
   *  Drives the "Deployed and built" footer + the green tick badge
   *  the deploy panel's tree row shows next to deployed outputs. */
  deployedAt: string | null;
  /** Transient — `'running'` while the worker is actively building
   *  THIS output (set by the deploy panel's SSE handler), `null`
   *  otherwise. Drives the artifact's "Deploying…" footer + spinner. */
  buildState: 'running' | null;
  /** Write mode the deploy worker will use to commit this output's
   *  rows. Resolved through `resolveWriteMode` so legacy / unknown
   *  stored values land here as `'default'`. */
  writeMode: WriteMode;
  /** Upstream column names picked as the primary key for write modes
   *  that need one. Empty array when none chosen yet (or when the
   *  mode doesn't require PKs). */
  writeModePrimaryKeys: string[];
}

/** Fields a detail view may update on an output node. PK / kind /
 *  sourceDatasetId are NOT patchable — those are decided by the
 *  canvas wiring, not the editor. The deploy-lifecycle fields
 *  (`status` / `producedDatasetId` / `deployedAt`) are patched by
 *  the deploy panel as SSE events arrive so the canvas flips to
 *  "Deployed and built" live, without a page reload. */
export type OutputDataPatch = Partial<
  Pick<
    PipelineOutputNodeData,
    | 'name'
    | 'pluralName'
    | 'iconName'
    | 'iconColor'
    | 'typeOverrides'
    | 'excludedColumns'
    | 'columnNames'
    | 'addedColumns'
    | 'normalizedAt'
    | 'status'
    | 'producedDatasetId'
    | 'producedObjectTypeId'
    | 'deployedAt'
    | 'buildState'
    | 'writeMode'
    | 'writeModePrimaryKeys'
  >
>;

interface CanvasContextValue {
  pipelineId: string;
  outputs: PipelineOutputSummary[];
  /** When non-null, the Outputs panel renders the detail view for
   *  this output instead of the list. Owned by PipelineCanvas so
   *  Edit-pill clicks on the canvas can navigate the panel without
   *  the canvas reaching inside the panel. */
  selectedOutputId: string | null;
  setSelectedOutputId: (id: string | null) => void;
  /** Apply a partial patch to an output node's data. The canvas
   *  auto-save (spec.nodes) picks it up on the next debounce tick;
   *  the user's edits survive reloads and back/forward without a
   *  dedicated endpoint. */
  updateOutputData: (outputId: string, patch: OutputDataPatch) => void;
  /** Effective upstream schemas keyed by `sourceDatasetId`. Loaded
   *  in bulk by the canvas at mount + whenever new outputs land.
   *  Consumers read `.get(id)` — `undefined` means "still loading".
   *  Used by the output node (to compute the red error border) and
   *  by the bottom-panel error collector (to detect mismatch /
   *  unsupported columns without each surface re-fetching). */
  upstreamSchemas: Map<string, SchemaColumn[]>;
  /** Force the canvas's debounced spec auto-save to fire NOW + await
   *  its completion. Used by the deploy panel before POST /deploy so
   *  the worker reads a spec that matches what's currently on screen
   *  — without it, output ids added within the 400ms debounce window
   *  can be missing from BD when the worker validates the request. */
  flushPendingSave: () => Promise<void>;
}

const PipelineCanvasContext = createContext<CanvasContextValue | null>(null);

export function PipelineCanvasProvider({
  pipelineId,
  nodes,
  selectedOutputId,
  setSelectedOutputId,
  updateOutputData,
  upstreamSchemas,
  flushPendingSave,
  children,
}: {
  pipelineId: string;
  nodes: FlowNode[];
  selectedOutputId: string | null;
  setSelectedOutputId: (id: string | null) => void;
  updateOutputData: (outputId: string, patch: OutputDataPatch) => void;
  upstreamSchemas: Map<string, SchemaColumn[]>;
  flushPendingSave: () => Promise<void>;
  children: ReactNode;
}) {
  const outputs = useMemo<PipelineOutputSummary[]>(() => {
    const out: PipelineOutputSummary[] = [];
    for (const n of nodes) {
      if (n.type !== 'pipeline_output') continue;
      const d = n.data as PipelineOutputNodeData | undefined;
      if (!d) continue;

      const typeOverrides = d.typeOverrides ?? {};
      const excludedColumns = d.excludedColumns ?? [];
      const addedColumns = d.addedColumns ?? [];
      const normalizedAt = d.normalizedAt ?? null;

      // Single-pass issue detection — every other surface reads from
      // these flags so the panel + bottom-panel + node never diverge.
      let hasError = false;
      let hasWarning = false;
      if (!normalizedAt) {
        if (addedColumns.length > 0) hasError = true;
        if (excludedColumns.length > 0) hasWarning = true;
        const upstream = d.sourceDatasetId
          ? upstreamSchemas.get(d.sourceDatasetId)
          : undefined;
        if (upstream) {
          const dropped = new Set(excludedColumns);
          const validationKind = d.kind === 'object_type' ? 'object_type' : 'dataset';
          for (const col of upstream) {
            if (dropped.has(col.name)) continue;
            const eff = typeOverrides[col.name] ?? col.type;
            const st = validateColumn(validationKind, col, eff, { excluded: false });
            if (st.kind === 'mismatch') hasError = true;
            else if (st.kind === 'unsupported') hasWarning = true;
          }
        }
      }

      out.push({
        nodeId: n.id,
        outputId: d.outputId,
        kind: d.kind,
        name: d.name,
        sourceDatasetId: d.sourceDatasetId,
        status: d.status ?? 'pending',
        typeOverrides,
        excludedColumns,
        columnNames: d.columnNames ?? {},
        addedColumns,
        normalizedAt,
        hasError,
        hasWarning,
        producedDatasetId: d.producedDatasetId ?? null,
        producedObjectTypeId: d.producedObjectTypeId ?? null,
        iconName: d.iconName ?? null,
        iconColor: d.iconColor ?? null,
        pluralName: d.pluralName ?? null,
        deployedAt: d.deployedAt ?? null,
        buildState: d.buildState ?? null,
        // Pass `d.kind` so legacy / mid-migration specs that stored
        // a dataset-only mode (e.g. `append_always`) on an object_type
        // output get downgraded to `default` here instead of leaking
        // into the popover's draft + the worker's strategy dispatch.
        writeMode: resolveWriteMode(d.writeMode, d.kind),
        writeModePrimaryKeys: d.writeModePrimaryKeys ?? [],
      });
    }
    return out;
  }, [nodes, upstreamSchemas]);

  const value = useMemo<CanvasContextValue>(
    () => ({
      pipelineId, outputs, selectedOutputId, setSelectedOutputId, updateOutputData, upstreamSchemas, flushPendingSave,
    }),
    [pipelineId, outputs, selectedOutputId, setSelectedOutputId, updateOutputData, upstreamSchemas, flushPendingSave],
  );

  return (
    <PipelineCanvasContext.Provider value={value}>
      {children}
    </PipelineCanvasContext.Provider>
  );
}

export function usePipelineId(): string | null {
  const ctx = useContext(PipelineCanvasContext);
  return ctx?.pipelineId ?? null;
}

export function usePipelineOutputs(): PipelineOutputSummary[] {
  const ctx = useContext(PipelineCanvasContext);
  // Falling back to an empty list keeps panels render-safe when used
  // outside the provider (e.g. unit tests, Storybook).
  return ctx?.outputs ?? [];
}

/** Returns the effective upstream schema for an output (or any
 *  dataset). `undefined` means still loading; `[]` means the
 *  upstream resolved to an empty schema. Lets nodes + collectors
 *  reuse the canvas-wide cache instead of fetching themselves. */
export function useUpstreamSchema(
  sourceDatasetId: string | null | undefined,
): SchemaColumn[] | undefined {
  const ctx = useContext(PipelineCanvasContext);
  if (!ctx || !sourceDatasetId) return undefined;
  return ctx.upstreamSchemas.get(sourceDatasetId);
}

/** Returns the entire upstream schema cache. Used by surfaces that
 *  need to iterate over multiple outputs (deploy panel error
 *  counter, bulk validators) where calling `useUpstreamSchema` in
 *  a loop would break hook rules. */
export function useUpstreamSchemasMap(): Map<string, SchemaColumn[]> {
  const ctx = useContext(PipelineCanvasContext);
  return ctx?.upstreamSchemas ?? new Map();
}

/** Returns the patch function for a specific output. Detail views
 *  call `update({ typeOverrides: ... })` etc. without having to
 *  thread the outputId through every handler. */
export function useUpdateOutputData(outputId: string): (patch: OutputDataPatch) => void {
  const ctx = useContext(PipelineCanvasContext);
  const update = ctx?.updateOutputData;
  return useMemo(
    () => (patch: OutputDataPatch) => update?.(outputId, patch),
    [update, outputId],
  );
}

/** Unbound version of `useUpdateOutputData` — used by surfaces that
 *  patch MANY outputs in sequence (e.g. the deploy panel iterating
 *  per-output SSE snapshots). The caller passes the outputId on each
 *  invocation instead of binding it once at hook creation. */
export function useOutputDataUpdater(): (outputId: string, patch: OutputDataPatch) => void {
  const ctx = useContext(PipelineCanvasContext);
  const update = ctx?.updateOutputData;
  return update ?? (() => { /* no-op outside the provider */ });
}

/** Imperative flush of the canvas spec autosave. Returns a promise
 *  that resolves once the PATCH lands (or immediately if no save was
 *  pending). Throws if the PATCH fails so the caller can abort the
 *  flow that needed durable state. */
export function useFlushPendingSave(): () => Promise<void> {
  const ctx = useContext(PipelineCanvasContext);
  const flush = ctx?.flushPendingSave;
  return flush ?? (async () => { /* no-op outside the provider */ });
}

export function useSelectedOutput(): {
  selected: PipelineOutputSummary | null;
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
} {
  const ctx = useContext(PipelineCanvasContext);
  if (!ctx) {
    return { selected: null, selectedId: null, setSelectedId: () => {} };
  }
  const selected = ctx.selectedOutputId
    ? ctx.outputs.find((o) => o.outputId === ctx.selectedOutputId) ?? null
    : null;
  return {
    selected,
    selectedId: ctx.selectedOutputId,
    setSelectedId: ctx.setSelectedOutputId,
  };
}
