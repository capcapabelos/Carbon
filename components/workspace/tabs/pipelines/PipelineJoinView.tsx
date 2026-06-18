'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  FileEdit,
  Loader2,
  Plus,
  Save,
  Search as SearchIcon,
  X,
} from 'lucide-react';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import { renderIconByName, getTypeLabel } from '../modelmanager/objecttype/IconColorPicker';
import type { JoinDatasetEntry } from './PipelineJoinPrompt';
import PipelineJoinTypeSelect, {
  type JoinType,
  JOIN_TYPE_DESC,
} from './PipelineJoinTypeSelect';
import type {
  JoinSpec,
  JoinType as WireJoinType,
} from '@/lib/pipelines/joinSpec';
import PipelineEditorExitDialog from './PipelineEditorExitDialog';
import EditableArtifactTitle from './EditableArtifactTitle';
import { UpstreamChip, type UpstreamArtifactKind } from './UpstreamChip';
import styles from './pipelineJoinView.module.css';

interface UpstreamMeta {
  kind: UpstreamArtifactKind;
  name: string;
  appliedAt: string | null;
}

interface EffectiveSchemaResponse {
  schema: SchemaColumn[] | null;
  source?: 'dataset' | 'artifact';
  upstreamArtifactKind?: UpstreamArtifactKind;
  upstreamArtifactName?: string;
  upstreamAppliedAt?: string | null;
}

function extractUpstream(eff: EffectiveSchemaResponse): UpstreamMeta | null {
  if (eff?.source !== 'artifact' || !eff.upstreamArtifactKind || !eff.upstreamArtifactName) {
    return null;
  }
  return {
    kind: eff.upstreamArtifactKind,
    name: eff.upstreamArtifactName,
    appliedAt: eff.upstreamAppliedAt ?? null,
  };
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

interface Props {
  left: JoinDatasetEntry;
  right: JoinDatasetEntry;
  /** Pipeline this join lives in — needed to lazy-create the
   *  transform_path artifact on the first Apply. */
  pipelineId: string;
  /** When set, the join builder re-opens an EXISTING transform_path
   *  artifact: the saved JoinSpec is fetched and used to prepopulate
   *  every control, and Apply reuses this id (no create-POST).
   *  Canvas-side wiring (double-click on a join node → pass the id)
   *  is a follow-up; the prop is here so the component is ready. */
  existingTransformPathId?: string;
  /** Notified every time the join's `transform_paths` row may have
   *  changed server-side (lazy-create POST, apply success, apply
   *  error). The canvas uses this to refresh its node store so the
   *  join artifact appears on the DAG and its row/column counts stay
   *  in sync — mirrors how the transformations Apply path keeps
   *  `transformPathSync` honest. */
  onTransformPathChanged?: (transformPathId: string) => void;
  onClose: () => void;
}

/** Raw shape of `transform_paths` rows from `/api/transform-paths/<id>`.
 *  Only the fields we consume in re-hydration are typed. */
interface TransformPathRow {
  id: string;
  name: string;
  widget_snapshot: unknown;
  status: 'pending' | 'running' | 'success' | 'error';
  output_dataset_id: string | null;
  column_count: number | null;
  row_count: number | null;
  error_message: string | null;
}

type ApplyState = 'idle' | 'running' | 'success' | 'error';

interface ApplyResult {
  transformPathId: string;
  outputDatasetId: string;
  rowCount: number;
  columnCount: number;
}

interface ColumnPickerState {
  conditionId: string;
  side: 'left' | 'right';
}

/** Subset of `pipeline_run_problems` we render in the errors tab. Same
 *  shape as the rows returned by `/api/pipelines/<id>/problems` — the
 *  endpoint already excludes `context` from the default `select`. */
interface ProblemRowShape {
  id: string;
  severity: 'error' | 'warning' | 'info';
  dimension: string;
  code: string;
  message: string;
  actionable: string | null;
  created_at: string;
}

// UI labels → wire spec values. The Cross join's matchMode is ignored
// by the compiler but we send a valid enum value anyway so the spec
// always round-trips cleanly.
const WIRE_JOIN_TYPE: Record<JoinType, WireJoinType> = {
  'Inner join': 'inner',
  'Left join':  'left',
  'Outer join': 'outer',
  'Anti join':  'anti',
  'Semi join':  'semi',
  'Cross join': 'cross',
};

interface MatchCondition {
  id: string;
  leftCol: string;
  rightCol: string;
}

type Mode = 'Basic' | 'Advanced';
type BottomTab = 'left' | 'right' | 'joined' | 'errors';

const newConditionId = () => `c_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

const WIRE_TO_UI_JOIN_TYPE: Record<WireJoinType, JoinType> = {
  inner: 'Inner join',
  left:  'Left join',
  outer: 'Outer join',
  anti:  'Anti join',
  semi:  'Semi join',
  cross: 'Cross join',
};

export default function PipelineJoinView({
  left: initialLeft,
  right: initialRight,
  pipelineId,
  existingTransformPathId,
  onTransformPathChanged,
  onClose,
}: Props) {
  const [left, setLeft] = useState<JoinDatasetEntry>(initialLeft);
  const [right, setRight] = useState<JoinDatasetEntry>(initialRight);
  const [leftDataset, setLeftDataset] = useState<DatasetRecord | null>(null);
  const [rightDataset, setRightDataset] = useState<DatasetRecord | null>(null);
  const [leftUpstream, setLeftUpstream] = useState<UpstreamMeta | null>(null);
  const [rightUpstream, setRightUpstream] = useState<UpstreamMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [joinType, setJoinType] = useState<JoinType>('Left join');
  const [matchMode, setMatchMode] = useState<'all conditions' | 'any condition'>('all conditions');
  const [conditions, setConditions] = useState<MatchCondition[]>([
    { id: newConditionId(), leftCol: '', rightCol: '' },
  ]);
  const [mode, setMode] = useState<Mode>('Basic');

  const [leftAuto, setLeftAuto] = useState(true);
  const [rightAuto, setRightAuto] = useState(true);
  const [leftSelected, setLeftSelected] = useState<Set<string>>(new Set());
  const [rightSelected, setRightSelected] = useState<Set<string>>(new Set());
  const [leftSearch, setLeftSearch] = useState('');
  const [rightSearch, setRightSearch] = useState('');
  const [prefixRight, setPrefixRight] = useState('');
  const [bottomTab, setBottomTab] = useState<BottomTab>('joined');
  const [bottomOpen, setBottomOpen] = useState(false);

  // Apply lifecycle. The transform_path is created lazily on the
  // first successful Apply and cached for subsequent re-Applies (so
  // the user can edit + re-apply without orphan artifacts).
  const [applyState, setApplyState] = useState<ApplyState>('idle');
  const [applyError, setApplyError] = useState<string | null>(null);
  const [applyResult, setApplyResult] = useState<ApplyResult | null>(null);
  const transformPathIdRef = useRef<string | null>(existingTransformPathId ?? null);
  /** Whether we're currently fetching + hydrating from a saved
   *  transform_path. The body is shown but Apply is blocked until
   *  state is fully loaded so the user doesn't fire against
   *  half-populated fields. */
  const [hydrating, setHydrating] = useState<boolean>(!!existingTransformPathId);
  // Editable artifact title — sourced from the persisted row's name.
  // Empty until hydration or first Apply lands a row server-side.
  // State (not just a ref) so a rename re-renders the chip with the
  // canonical (possibly auto-disambiguated) name.
  const [artifactName, setArtifactName] = useState<string>('');
  /** Tracks whether the user has made any spec-affecting edit since
   *  the last Apply attempt (or since open if none yet). Drives both
   *  the close confirmation dialog and the Apply button mode.
   *  Explicitly managed: each interactive handler calls `markDirty()`,
   *  Apply success/error calls `setDirty(false)`, and hydration
   *  closes the loop with a clean slate. No useEffect-based detection
   *  (that approach was fragile to render ordering). */
  const [dirty, setDirty] = useState(false);
  const markDirty = useCallback(() => setDirty(true), []);

  // Pre-Apply problems persisted by prior runs of this join. Fetched
  // lazily when the user opens the `errors` tab — keeps the listing
  // endpoint untouched on mount. Filtered by widgetId='__join__' +
  // pipelineId; this surfaces problems from sibling joins in the same
  // pipeline too (transform_path-level filtering needs a follow-up
  // endpoint). Declared AFTER applyState so the fetch useEffect can
  // depend on it without a temporal-dead-zone error.
  const [problems, setProblems] = useState<ProblemRowShape[] | null>(null);
  const [problemsLoading, setProblemsLoading] = useState(false);
  const [problemsError, setProblemsError] = useState<string | null>(null);

  const fetchProblems = async () => {
    setProblemsLoading(true);
    setProblemsError(null);
    try {
      const r = await fetch(
        `/api/pipelines/${pipelineId}/problems?widgetId=__join__&limit=50`,
        { cache: 'no-store' },
      );
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const { problems: rows } = (await r.json()) as { problems: ProblemRowShape[] };
      setProblems(rows);
    } catch (e) {
      setProblemsError(e instanceof Error ? e.message : String(e));
    } finally {
      setProblemsLoading(false);
    }
  };

  // Auto-fetch problems whenever the errors tab is opened, or after
  // an apply error so the user lands on fresh state.
  useEffect(() => {
    if (bottomOpen && bottomTab === 'errors') fetchProblems();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bottomOpen, bottomTab, applyState]);

  // Column picker popover for match conditions. `null` means closed.
  const [columnPicker, setColumnPicker] = useState<ColumnPickerState | null>(null);
  const pickerRef = useRef<HTMLDivElement>(null);

  // Exit dialog — shown when the user tries to close with unsaved
  // changes. Mirrors the transform editor's pattern (same component).
  const [showExitDialog, setShowExitDialog] = useState(false);

  // Hydrate from an existing transform_path when `existingTransformPathId`
  // is provided. Runs once on mount; the `widget_snapshot` JSONB carries
  // the saved JoinSpec which we map back into local UI state.
  useEffect(() => {
    if (!existingTransformPathId) return;
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(`/api/transform-paths/${existingTransformPathId}`, { cache: 'no-store' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const { transformPath } = (await r.json()) as { transformPath: TransformPathRow };
        if (cancelled || !transformPath) return;

        if (typeof transformPath.name === 'string' && transformPath.name) {
          setArtifactName(transformPath.name);
        }

        const snap = transformPath.widget_snapshot;
        if (
          snap
          && typeof snap === 'object'
          && !Array.isArray(snap)
          && (snap as { kind?: string }).kind === 'join'
        ) {
          const spec = snap as JoinSpec;
          setJoinType(WIRE_TO_UI_JOIN_TYPE[spec.joinType]);
          setMatchMode(spec.matchMode === 'all' ? 'all conditions' : 'any condition');
          setConditions(
            spec.conditions.length > 0
              ? spec.conditions.map((c) => ({
                  id: newConditionId(),
                  leftCol: c.leftCol,
                  rightCol: c.rightCol,
                }))
              : [{ id: newConditionId(), leftCol: '', rightCol: '' }],
          );
          setLeftSelected(new Set(spec.leftColumns));
          setRightSelected(new Set(spec.rightColumns));
          setPrefixRight(spec.rightPrefix ?? '');
          // Auto-select toggles reflect whether the spec covers every
          // schema column on each side; if the user previously trimmed
          // any column the toggle should not be on.
          // (The datasets fetch hasn't necessarily resolved yet; this
          // is a best-effort initial state — the auto-select switch is
          // a UX cue, not a constraint.)
          setLeftAuto(false);
          setRightAuto(false);
        }

        // Restore the post-Apply UI to whatever the server last
        // committed for this row — success OR error. Both count as
        // "applied" from the button's perspective: the current
        // widget_snapshot is what was attempted, so Apply stays
        // disabled until the user modifies something.
        if (
          transformPath.status === 'success'
          && transformPath.output_dataset_id
          && transformPath.row_count !== null
          && transformPath.column_count !== null
        ) {
          setApplyResult({
            transformPathId: transformPath.id,
            outputDatasetId: transformPath.output_dataset_id,
            rowCount: transformPath.row_count,
            columnCount: transformPath.column_count,
          });
          setApplyState('success');
          setDirty(false);
        } else if (transformPath.status === 'error') {
          // Error path: surface the persisted message so the banner
          // matches what the canvas node's "Schema error" chip
          // already shows.
          setApplyError(transformPath.error_message ?? 'Last apply failed.');
          setApplyState('error');
          setDirty(false);
        }
      } catch (e) {
        if (!cancelled) {
          setApplyError(`Could not load saved join: ${e instanceof Error ? e.message : String(e)}`);
          setApplyState('error');
        }
      } finally {
        if (!cancelled) setHydrating(false);
      }
    })();
    return () => { cancelled = true; };
  }, [existingTransformPathId]);

  useEffect(() => {
    if (!columnPicker) return;
    const onDocClick = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setColumnPicker(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setColumnPicker(null);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [columnPicker]);

  // Fetch both dataset records in parallel; when both land, default
  // every column to selected on each side (matches the "Auto-select
  // all" toggle being on by default).
  //
  // Each side gets BOTH a `/api/datasets?datasetId=` fetch (metadata)
  // and a `/api/datasets/<id>/effective-schema` fetch (the canonical
  // schema for chained inputs). When either side is the output of an
  // upstream artifact (transform_path / join / split), the
  // effective-schema endpoint returns the upstream's
  // `transform_paths.output_schema` — preventing the "phantom primary
  // columns" bug where joining off an applied transform showed the
  // pre-transform columns of the source dataset.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const [lr, rr, leffr, reffr] = await Promise.all([
          fetch(`/api/datasets?datasetId=${left.id}`,  { cache: 'no-store' }),
          fetch(`/api/datasets?datasetId=${right.id}`, { cache: 'no-store' }),
          fetch(`/api/datasets/${left.id}/effective-schema`,  { cache: 'no-store' }),
          fetch(`/api/datasets/${right.id}/effective-schema`, { cache: 'no-store' }),
        ]);
        if (!lr.ok) throw new Error(`Left dataset HTTP ${lr.status}`);
        if (!rr.ok) throw new Error(`Right dataset HTTP ${rr.status}`);
        const [ld, rd] = await Promise.all([lr.json(), rr.json()]);
        if (cancelled) return;
        const leftRec: DatasetRecord | null = ld?.dataset ?? null;
        const rightRec: DatasetRecord | null = rd?.dataset ?? null;
        // Overlay effective schemas when the endpoint responded — a
        // soft-fail (404 / 500) leaves the dataset row's own schema
        // in place so the editor still renders, even if it falls
        // back to the legacy behaviour.
        let leftUp: UpstreamMeta | null = null;
        let rightUp: UpstreamMeta | null = null;
        if (leffr.ok && leftRec) {
          const eff = await leffr.json() as EffectiveSchemaResponse;
          if (Array.isArray(eff?.schema)) {
            leftRec.schema = eff.schema;
            leftRec.column_count = eff.schema.length;
          }
          leftUp = extractUpstream(eff);
        }
        if (reffr.ok && rightRec) {
          const eff = await reffr.json() as EffectiveSchemaResponse;
          if (Array.isArray(eff?.schema)) {
            rightRec.schema = eff.schema;
            rightRec.column_count = eff.schema.length;
          }
          rightUp = extractUpstream(eff);
        }
        if (cancelled) return;
        setLeftDataset(leftRec);
        setRightDataset(rightRec);
        setLeftUpstream(leftUp);
        setRightUpstream(rightUp);
        setLeftSelected(new Set((leftRec?.schema ?? []).map((c) => c.name)));
        setRightSelected(new Set((rightRec?.schema ?? []).map((c) => c.name)));
      } catch (e: any) {
        if (!cancelled) setError(e?.message ?? 'Failed to load datasets');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [left.id, right.id]);

  const cycleMatchMode = () => {
    setMatchMode((m) => (m === 'all conditions' ? 'any condition' : 'all conditions'));
    markDirty();
  };

  const addCondition = () => {
    setConditions((prev) => [
      ...prev,
      { id: newConditionId(), leftCol: '', rightCol: '' },
    ]);
    markDirty();
  };

  const swapTables = () => {
    setLeft(right);
    setRight(left);
    setLeftDataset(rightDataset);
    setRightDataset(leftDataset);
    setLeftUpstream(rightUpstream);
    setRightUpstream(leftUpstream);
    const sl = leftSelected;
    setLeftSelected(rightSelected);
    setRightSelected(sl);
    setLeftSearch(rightSearch);
    setRightSearch(leftSearch);
    setLeftAuto(rightAuto);
    setRightAuto(leftAuto);
    // Flip every condition so `leftCol` / `rightCol` stay aligned with
    // their new sides — without this, swapping silently corrupts the
    // predicate.
    setConditions((prev) =>
      prev.map((c) => ({ ...c, leftCol: c.rightCol, rightCol: c.leftCol })),
    );
    markDirty();
  };

  const pickConditionColumn = (
    conditionId: string,
    side: 'left' | 'right',
    columnName: string,
  ) => {
    setConditions((prev) =>
      prev.map((c) =>
        c.id !== conditionId
          ? c
          : side === 'left'
            ? { ...c, leftCol: columnName }
            : { ...c, rightCol: columnName },
      ),
    );
    setColumnPicker(null);
    markDirty();
  };

  const removeCondition = (conditionId: string) => {
    setConditions((prev) =>
      prev.length === 1
        ? prev.map((c) => ({ ...c, leftCol: '', rightCol: '' }))
        : prev.filter((c) => c.id !== conditionId),
    );
    markDirty();
  };

  // Build the wire-shape JoinSpec from local UI state. Conditions with
  // either side empty are dropped — the server validator would reject
  // them anyway, and dropping them client-side gives a cleaner error
  // surface (the user sees "needs at least one condition" instead of
  // "column '' not found").
  const buildSpec = (): JoinSpec => ({
    kind: 'join',
    joinType: WIRE_JOIN_TYPE[joinType],
    matchMode: matchMode === 'all conditions' ? 'all' : 'any',
    conditions: conditions
      .filter((c) => c.leftCol && c.rightCol)
      .map((c) => ({ leftCol: c.leftCol, rightCol: c.rightCol, op: 'eq' as const })),
    leftColumns: Array.from(leftSelected),
    rightColumns: Array.from(rightSelected),
    rightPrefix: prefixRight.trim() || undefined,
  });

  // Client-side reason why Apply is not actionable yet. Cheap checks
  // that avoid a server round-trip when the state is obviously
  // incomplete. The server validator (`validateJoinSpec`) is still
  // the source of truth for semantic correctness — this is purely a
  // UX hint surfaced on the Apply button's tooltip + disabled state.
  const applyBlockReason = useMemo<string | null>(() => {
    if (loading)   return 'Loading datasets…';
    if (error)     return 'Datasets failed to load.';
    if (hydrating) return 'Loading saved join…';

    const wire = WIRE_JOIN_TYPE[joinType];
    const filledConditions = conditions.filter((c) => c.leftCol && c.rightCol);
    if (wire !== 'cross' && filledConditions.length === 0) {
      return 'Add at least one match condition (or switch to Cross join).';
    }

    const projectsRight = wire !== 'anti' && wire !== 'semi';
    const totalProjected = leftSelected.size + (projectsRight ? rightSelected.size : 0);
    if (totalProjected === 0) {
      return projectsRight
        ? 'Select at least one column from either side to include in the output.'
        : 'Select at least one column from the left input to include in the output.';
    }

    return null;
  }, [
    loading, error, hydrating, joinType, conditions,
    leftSelected, rightSelected,
  ]);

  // Apply flow with optimistic dual-state: the button flips to
  // "Applied" the moment the user clicks, no loading state ever
  // shown. The actual fetch happens in the background.
  //
  // Behavior contract:
  //  - Click commits the current spec (applyState='success', dirty=
  //    false) BEFORE the network round-trip. Button disables itself
  //    as "Applied" via the dual-state model, so the user can't
  //    double-fire the same spec — they have to modify first.
  //  - On fetch failure, applyState moves to 'error' but `dirty`
  //    stays false (per the contract: an attempted apply counts as
  //    applied). The banner + canvas chip carry the error signal;
  //    the button stays in Applied mode until a modification.
  //  - On success, the canonical applyResult arrives and the metrics
  //    pill renders.
  //
  // Returns true if the round-trip succeeded, false otherwise — kept
  // for the "Apply and close" exit dialog path which still wants to
  // know whether to dismiss after.
  const handleApply = async (): Promise<boolean> => {
    const spec = buildSpec();

    // Optimistic commit — button flips to Applied immediately. No
    // intermediate "running" visual. Clear any prior error banner so
    // the user doesn't see stale red while a new attempt is in
    // flight.
    setApplyError(null);
    setApplyState('success');
    setDirty(false);

    try {
      let tpId = transformPathIdRef.current;

      if (!tpId) {
        const createRes = await fetch(`/api/pipelines/${pipelineId}/transform-paths`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sourceDatasetId: left.id,
            rightDatasetId:  right.id,
          }),
        });
        if (!createRes.ok) {
          const body = await createRes.json().catch(() => ({}));
          throw new Error(body?.message || body?.error || `Create failed (HTTP ${createRes.status})`);
        }
        const { transformPath } = (await createRes.json()) as { transformPath: { id: string } };
        tpId = transformPath.id;
        transformPathIdRef.current = tpId;
        // Push the freshly-created (pending) artifact into the canvas
        // store right away so the join node appears immediately — the
        // user sees something happening even before the materialise
        // step finishes.
        onTransformPathChanged?.(tpId);
      }

      const applyRes = await fetch(`/api/transform-paths/${tpId}/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ spec }),
      });
      const body = await applyRes.json().catch(() => null);
      if (!applyRes.ok) {
        throw new Error(
          (body && typeof body === 'object' && typeof body.message === 'string'
            ? body.message
            : null) ?? `Apply failed (HTTP ${applyRes.status}).`,
        );
      }
      // Unified contract (same as Split): HTTP 200 with body.status='error'
      // means authoring failure — pair / row persisted, surface the
      // message inline without reverting the button. The canvas refresh
      // below picks up the 'error' status from the persisted row.
      if (body && typeof body === 'object' && body.status === 'error') {
        setApplyError(
          typeof body.errorMessage === 'string'
            ? body.errorMessage
            : 'Apply completed with errors.',
        );
      } else if (body && typeof body === 'object') {
        setApplyResult(body as ApplyResult);
      }
      onTransformPathChanged?.(tpId);
      return true;
    } catch (err) {
      setApplyError(err instanceof Error ? err.message : String(err));
      // Mirrors Split / Transform: the button stays "Applied" even on
      // server rejection; error surfaces via the red tooltip. Don't
      // revert applyState so a transient retry doesn't flap the UI.
      if (transformPathIdRef.current) {
        onTransformPathChanged?.(transformPathIdRef.current);
      }
      return false;
    }
  };


  // Close intent: skip the dialog when the state is already clean
  // (successfully applied AND not modified since). Otherwise the
  // user gets a 3-way choice mirroring the transform editor — Apply &
  // close, close without applying, or cancel.
  const requestClose = () => {
    // Apply in flight: close immediately. The server tx continues on
    // its own and the canvas picks up the final status via the next
    // `transform_paths` hydrate (the join node is already on the
    // canvas in 'running' state thanks to onTransformPathChanged).
    if (applyState === 'running') {
      onClose();
      return;
    }
    // Already attempted (success or error) and no edits since: close
    // without prompting. The error case is still "committed work" —
    // the user has acted, the only way to retry is to edit first.
    const attempted = applyState === 'success' || applyState === 'error';
    if (attempted && !dirty) {
      onClose();
      return;
    }
    // Otherwise the user has unsaved work — confirm.
    setShowExitDialog(true);
  };

  const handleApplyAndClose = () => {
    // Fire-and-forget: the optimistic state transition in
    // `handleApply` runs synchronously (button flips to Applied,
    // dirty=false), so by the time we close the modal the canvas
    // node already shows the new state. The fetch continues in the
    // background — if it errors, the runtime persists status='error'
    // and `onTransformPathChanged` refreshes the canvas chip so the
    // user sees it on the node, even though they've left the editor.
    // Mirrors how the transformations Apply path handles closing
    // during apply.
    void handleApply();
    setShowExitDialog(false);
    onClose();
  };

  const leftColumns = leftDataset?.schema ?? [];
  const rightColumns = rightDataset?.schema ?? [];

  const filteredLeftColumns = useMemo(() => {
    const q = leftSearch.trim().toLowerCase();
    return q ? leftColumns.filter((c) => c.name.toLowerCase().includes(q)) : leftColumns;
  }, [leftColumns, leftSearch]);

  const filteredRightColumns = useMemo(() => {
    const q = rightSearch.trim().toLowerCase();
    return q ? rightColumns.filter((c) => c.name.toLowerCase().includes(q)) : rightColumns;
  }, [rightColumns, rightSearch]);

  const toggleLeftCol = (n: string) => {
    setLeftSelected((prev) => {
      const next = new Set(prev);
      if (next.has(n)) next.delete(n); else next.add(n);
      return next;
    });
    markDirty();
  };
  const toggleRightCol = (n: string) => {
    setRightSelected((prev) => {
      const next = new Set(prev);
      if (next.has(n)) next.delete(n); else next.add(n);
      return next;
    });
    markDirty();
  };

  return (
    <div className={styles.root}>
      <header className={styles.actionRow}>
        <div className={styles.actionRowLeft}>
          {transformPathIdRef.current ? (
            <EditableArtifactTitle
              className={styles.titleChip}
              value={artifactName || 'Join'}
              transformPathId={transformPathIdRef.current}
              icon={<span className={styles.titleChipIcon}>{renderIconByName('join-table', 13, '#5cb87f')}</span>}
              onCommit={(canonical) => {
                setArtifactName(canonical);
                if (transformPathIdRef.current) {
                  onTransformPathChanged?.(transformPathIdRef.current);
                }
              }}
            />
          ) : (
            <span className={styles.titleChip}>
              <span className={styles.titleChipIcon}>{renderIconByName('join-table', 13, '#5cb87f')}</span>
              <span>Join</span>
            </span>
          )}
          <button type="button" className={styles.descBtn}>
            <FileEdit size={13} />
            <span>Description</span>
          </button>
        </div>
        <div className={styles.actionRowRight}>
          {applyState === 'success' && applyResult && (
            <span
              className={styles.statusOk}
              title={`Output dataset ${applyResult.outputDatasetId}`}
            >
              <CheckCircle2 size={12} />
              <span>{applyResult.rowCount.toLocaleString()} rows · {applyResult.columnCount} columns</span>
            </span>
          )}
          {(() => {
            // Two-state button (Apply / Applied) crossed with a
            // schema-health colour: blue when the spec passes the
            // client-side validity checks (`applyBlockReason` null),
            // amber when there are missing-required-stuff issues.
            // Applied keeps whichever colour was active, just muted
            // via the disabled-opacity rule.
            const attempted = applyState === 'success' || applyState === 'error';
            const isApplied = attempted && !dirty;
            const schemaOk = applyBlockReason === null;
            return (
              <button
                type="button"
                className={schemaOk ? styles.btnApplyOk : styles.btnApply}
                onClick={handleApply}
                disabled={loading || hydrating || !!error || isApplied}
                title={
                  isApplied
                    ? 'Already applied. Modify something to re-apply.'
                    : applyBlockReason ?? undefined
                }
              >
                <Save size={13} />
                <span>{isApplied ? 'Applied' : 'Apply'}</span>
              </button>
            );
          })()}
          <button
            type="button"
            className={styles.btnClose}
            onClick={requestClose}
          >
            <X size={14} />
            <span>Close</span>
          </button>
        </div>
      </header>

      {showExitDialog && (
        <PipelineEditorExitDialog
          applying={applyState === 'running'}
          onApplyAndClose={handleApplyAndClose}
          onCloseWithoutApplying={() => {
            setShowExitDialog(false);
            onClose();
          }}
          onCancel={() => setShowExitDialog(false)}
        />
      )}

      {applyState === 'error' && applyError && (
        <div className={styles.errorBanner} role="alert">
          <AlertCircle size={14} className={styles.errorBannerIcon} />
          <div className={styles.errorBannerBody}>
            <strong>Apply failed.</strong> {applyError}
          </div>
          <button
            type="button"
            className={styles.errorBannerDismiss}
            onClick={() => { setApplyState('idle'); setApplyError(null); }}
            aria-label="Dismiss"
          >
            <X size={12} />
          </button>
        </div>
      )}

      {loading ? (
        <div className={styles.fullState}>
          <Loader2 size={28} className={styles.loadingSpinner} />
        </div>
      ) : error ? (
        <div className={styles.fullState}>
          <span>Couldn’t load datasets.</span>
          <span className={styles.errorMsg}>{error}</span>
        </div>
      ) : (
        <>
          <div className={styles.body}>
            {/* Join type */}
            <div className={styles.row}>
              <span className={styles.rowLabel}>Join type</span>
              <PipelineJoinTypeSelect
                value={joinType}
                onChange={(t) => { setJoinType(t); markDirty(); }}
              />
              <span className={styles.rowDesc}>{JOIN_TYPE_DESC[joinType]}</span>
            </div>

            {/* Input tables */}
            <div className={styles.row}>
              <span className={styles.rowLabel}>Input tables</span>
              <span className={styles.tableChip} title={left.display}>
                <span className={styles.tableChipIcon}>{renderDatasetIcon(13)}</span>
                <span className={styles.tableChipName}>{left.display}</span>
              </span>
              {leftUpstream && (
                <UpstreamChip
                  kind={leftUpstream.kind}
                  name={leftUpstream.name}
                  appliedAt={leftUpstream.appliedAt}
                />
              )}
              <button type="button" className={styles.swapBtn} onClick={swapTables}>
                <ArrowLeftRight size={13} />
                <span>Swap</span>
              </button>
              <span className={styles.tableChip} title={right.display}>
                <span className={styles.tableChipIcon}>{renderDatasetIcon(13)}</span>
                <span className={styles.tableChipName}>{right.display}</span>
              </span>
              {rightUpstream && (
                <UpstreamChip
                  kind={rightUpstream.kind}
                  name={rightUpstream.name}
                  appliedAt={rightUpstream.appliedAt}
                />
              )}
            </div>

            {/* Match condition. Cross join hides this section — by
                definition it has no predicate (cartesian product). */}
            {joinType !== 'Cross join' && (
            <section className={styles.matchSection}>
              <div className={styles.matchHeader}>
                <span className={styles.rowLabel}>Match condition</span>
                <div className={styles.matchHeaderRight}>
                  <div className={styles.modeToggle}>
                    <button
                      type="button"
                      className={`${styles.modeBtn} ${mode === 'Basic' ? styles.modeBtnActive : ''}`}
                      onClick={() => setMode('Basic')}
                    >
                      Basic
                    </button>
                    <button
                      type="button"
                      className={`${styles.modeBtn} ${mode === 'Advanced' ? styles.modeBtnActive : ''}`}
                      onClick={() => setMode('Advanced')}
                    >
                      Advanced
                    </button>
                  </div>
                </div>
              </div>

              <div className={styles.matchModeRow}>
                <span className={styles.matchPill}>rows</span>
                <span>that match</span>
                <button type="button" className={styles.matchSelect} onClick={cycleMatchMode}>
                  <span>{matchMode}</span>
                  <ChevronDown size={11} />
                </button>
              </div>

              <div className={styles.conditionList}>
                {conditions.map((c) => (
                  <div key={c.id} className={styles.conditionRow}>
                    <ConditionField
                      value={c.leftCol}
                      open={columnPicker?.conditionId === c.id && columnPicker.side === 'left'}
                      onToggle={() => setColumnPicker(
                        columnPicker?.conditionId === c.id && columnPicker.side === 'left'
                          ? null
                          : { conditionId: c.id, side: 'left' },
                      )}
                      pickerRef={
                        columnPicker?.conditionId === c.id && columnPicker.side === 'left'
                          ? pickerRef
                          : null
                      }
                      columns={leftColumns}
                      onPick={(name) => pickConditionColumn(c.id, 'left', name)}
                    />
                    <span className={styles.opLabel}>is equal to</span>
                    <ConditionField
                      value={c.rightCol}
                      open={columnPicker?.conditionId === c.id && columnPicker.side === 'right'}
                      onToggle={() => setColumnPicker(
                        columnPicker?.conditionId === c.id && columnPicker.side === 'right'
                          ? null
                          : { conditionId: c.id, side: 'right' },
                      )}
                      pickerRef={
                        columnPicker?.conditionId === c.id && columnPicker.side === 'right'
                          ? pickerRef
                          : null
                      }
                      columns={rightColumns}
                      onPick={(name) => pickConditionColumn(c.id, 'right', name)}
                    />
                    <button
                      type="button"
                      className={styles.conditionRemove}
                      onClick={() => removeCondition(c.id)}
                      aria-label="Remove condition"
                      title="Remove condition"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>

              <button type="button" className={styles.addBtn} onClick={addCondition}>
                <span className={styles.addBtnIcon}><Plus size={12} /></span>
                <span>Add match condition</span>
              </button>
            </section>
            )}

            {/* Select columns */}
            <section className={styles.colsSection}>
              <h3 className={styles.colsHeader}>Select columns</h3>

              <div className={styles.colsLabels}>
                <div className={styles.colsLabelSide}>
                  <span>Left:</span>
                  <span className={styles.tableChip} title={left.display}>
                    <span className={styles.tableChipIcon}>{renderDatasetIcon(13)}</span>
                    <span className={styles.tableChipName}>{left.display}</span>
                  </span>
                </div>
                <div className={styles.colsLabelSide}>
                  <span>Right:</span>
                  <span className={styles.tableChip} title={right.display}>
                    <span className={styles.tableChipIcon}>{renderDatasetIcon(13)}</span>
                    <span className={styles.tableChipName}>{right.display}</span>
                  </span>
                </div>
              </div>

              <div className={styles.colsPanes}>
                <ColumnPane
                  side="left"
                  columns={filteredLeftColumns}
                  totalCount={leftColumns.length}
                  selected={leftSelected}
                  onToggle={toggleLeftCol}
                  search={leftSearch}
                  onSearchChange={setLeftSearch}
                  auto={leftAuto}
                  onAutoChange={(v) => { setLeftAuto(v); markDirty(); }}
                  onSelectAll={() => { setLeftSelected(new Set(leftColumns.map((c) => c.name))); markDirty(); }}
                  onDeselectAll={() => { setLeftSelected(new Set()); markDirty(); }}
                />
                <ColumnPane
                  side="right"
                  columns={filteredRightColumns}
                  totalCount={rightColumns.length}
                  selected={rightSelected}
                  onToggle={toggleRightCol}
                  search={rightSearch}
                  onSearchChange={setRightSearch}
                  auto={rightAuto}
                  onAutoChange={(v) => { setRightAuto(v); markDirty(); }}
                  onSelectAll={() => { setRightSelected(new Set(rightColumns.map((c) => c.name))); markDirty(); }}
                  onDeselectAll={() => { setRightSelected(new Set()); markDirty(); }}
                  prefix={prefixRight}
                  onPrefixChange={(v) => { setPrefixRight(v); markDirty(); }}
                />
              </div>
            </section>
          </div>

          {bottomOpen && (
            <div className={styles.bottomPanel}>
              {bottomTab === 'errors' ? (
                <ProblemsPanel
                  loading={problemsLoading}
                  error={problemsError}
                  problems={problems}
                  onRetry={fetchProblems}
                />
              ) : bottomTab === 'joined' ? (
                <PlaceholderPanel
                  title="Joined table preview"
                  message={applyResult
                    ? `Output dataset ${applyResult.outputDatasetId} · ${applyResult.rowCount.toLocaleString()} rows · ${applyResult.columnCount} columns. Inline preview lands in Fase 2.`
                    : 'Apply this join to materialise an output dataset. Inline preview lands in Fase 2.'}
                />
              ) : (
                <PlaceholderPanel
                  title={`${bottomTab === 'left' ? 'Left' : 'Right'} input table preview`}
                  message="Inline preview of input data lands in Fase 2. Open the source dataset in the Files tab to inspect rows."
                />
              )}
            </div>
          )}

          <footer className={styles.bottomTabs}>
            <BottomTabBtn
              active={bottomTab === 'left' && bottomOpen}
              onClick={() => { setBottomTab('left'); setBottomOpen(true); }}
            >Left input table</BottomTabBtn>
            <BottomTabBtn
              active={bottomTab === 'right' && bottomOpen}
              onClick={() => { setBottomTab('right'); setBottomOpen(true); }}
            >Right input table</BottomTabBtn>
            <BottomTabBtn
              active={bottomTab === 'joined' && bottomOpen}
              onClick={() => { setBottomTab('joined'); setBottomOpen(true); }}
            >Joined table</BottomTabBtn>
            <BottomTabBtn
              active={bottomTab === 'errors' && bottomOpen}
              onClick={() => { setBottomTab('errors'); setBottomOpen(true); }}
            >
              Errors
              {problems && problems.length > 0 && (
                <span className={styles.bottomTabBadge}>{problems.length}</span>
              )}
            </BottomTabBtn>
            <span className={styles.bottomSpacer} />
            <button
              type="button"
              className={styles.bottomCollapse}
              aria-label={bottomOpen ? 'Collapse' : 'Expand'}
              onClick={() => setBottomOpen((o) => !o)}
            >
              {bottomOpen ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
            </button>
          </footer>
        </>
      )}
    </div>
  );
}

function BottomTabBtn({
  active, onClick, children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className={`${styles.bottomTab} ${active ? styles.bottomTabActive : ''}`}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

interface ColumnPaneProps {
  side: 'left' | 'right';
  columns: SchemaColumn[];
  totalCount: number;
  selected: Set<string>;
  onToggle: (name: string) => void;
  search: string;
  onSearchChange: (v: string) => void;
  auto: boolean;
  onAutoChange: (v: boolean) => void;
  onSelectAll: () => void;
  onDeselectAll: () => void;
  prefix?: string;
  onPrefixChange?: (v: string) => void;
}

function ColumnPane({
  side, columns, totalCount, selected, onToggle, search, onSearchChange,
  auto, onAutoChange, onSelectAll, onDeselectAll, prefix, onPrefixChange,
}: ColumnPaneProps) {
  const selectedCount = columns.reduce((acc, c) => acc + (selected.has(c.name) ? 1 : 0), 0);
  return (
    <div className={styles.colPane}>
      {side === 'right' && onPrefixChange && (
        <input
          type="text"
          value={prefix ?? ''}
          onChange={(e) => onPrefixChange(e.target.value)}
          placeholder="Prefix right columns"
          className={styles.prefixInput}
        />
      )}

      <label className={styles.autoLabel}>
        <input
          type="checkbox"
          checked={auto}
          onChange={(e) => onAutoChange(e.target.checked)}
        />
        <span>Auto-select all {side} columns</span>
      </label>

      <div className={styles.colSearchRow}>
        <div className={styles.colSearchWrap}>
          <SearchIcon size={12} className={styles.colSearchIcon} />
          <input
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search for columns…"
            className={styles.colSearchInput}
          />
        </div>
        <button type="button" className={styles.selectTypesBtn}>
          <span>Select types</span>
          <ChevronDown size={11} />
        </button>
      </div>

      <div className={styles.colListHeader}>
        <span className={styles.colCount}>
          {selectedCount} of {totalCount} columns selected
        </span>
        <span className={styles.colFilters}>
          <button type="button" className={styles.colFilterBtn}>Selected</button>
          <button type="button" className={styles.colFilterBtn}>Not selected</button>
        </span>
        <span className={styles.colSelectActions}>
          <button
            type="button"
            className={styles.colSelectBtn}
            onClick={onSelectAll}
            disabled={selectedCount === totalCount}
          >
            Select all
          </button>
          <button
            type="button"
            className={styles.colSelectBtn}
            onClick={onDeselectAll}
            disabled={selectedCount === 0}
          >
            Deselect all
          </button>
        </span>
      </div>

      <div className={styles.colList}>
        {columns.map((c) => {
          const isSelected = selected.has(c.name);
          return (
            <div
              key={c.name}
              className={`${styles.colRow} ${isSelected ? styles.colRowSelected : ''}`}
              onClick={() => onToggle(c.name)}
            >
              <span className={styles.colName}>{c.name}</span>
              <span className={styles.colMeta}>
                <span className={styles.colType}>{getTypeLabel(c.type)}</span>
                {isSelected && <Check size={13} className={styles.colCheck} />}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface ConditionFieldProps {
  value: string;
  open: boolean;
  onToggle: () => void;
  /** Ref the parent attaches to the open popover so click-outside
   *  detection has a target. Null when this field's popover is not
   *  currently open. */
  pickerRef: React.RefObject<HTMLDivElement | null> | null;
  columns: SchemaColumn[];
  onPick: (name: string) => void;
}

function ConditionField({ value, open, onToggle, pickerRef, columns, onPick }: ConditionFieldProps) {
  return (
    <div className={styles.conditionFieldWrap}>
      <button
        type="button"
        className={styles.field}
        onClick={onToggle}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        {value ? (
          <span className={styles.fieldValue}>{value}</span>
        ) : (
          <span className={styles.fieldPlaceholder}>Select a column</span>
        )}
        <span className={styles.fieldCaret}><ChevronDown size={12} /></span>
      </button>
      {open && (
        <div ref={pickerRef ?? undefined} className={styles.colPopover} role="listbox">
          {columns.length === 0 ? (
            <div className={styles.colPopoverEmpty}>No columns available.</div>
          ) : (
            columns.map((c) => {
              const selected = c.name === value;
              return (
                <button
                  key={c.name}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className={`${styles.colPopoverRow} ${selected ? styles.colPopoverRowSelected : ''}`}
                  onClick={() => onPick(c.name)}
                >
                  <span className={styles.colPopoverName}>{c.name}</span>
                  <span className={styles.colPopoverType}>{getTypeLabel(c.type)}</span>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────── Bottom panel pieces

function PlaceholderPanel({ title, message }: { title: string; message: string }) {
  return (
    <div className={styles.placeholderPanel}>
      <h4 className={styles.placeholderTitle}>{title}</h4>
      <p className={styles.placeholderBody}>{message}</p>
    </div>
  );
}

interface ProblemsPanelProps {
  loading: boolean;
  error: string | null;
  problems: ProblemRowShape[] | null;
  onRetry: () => void;
}

function ProblemsPanel({ loading, error, problems, onRetry }: ProblemsPanelProps) {
  if (loading && problems === null) {
    return (
      <div className={styles.placeholderPanel}>
        <Loader2 size={14} className={styles.spinner} />
        <p className={styles.placeholderBody}>Loading problems…</p>
      </div>
    );
  }
  if (error) {
    return (
      <div className={styles.placeholderPanel}>
        <h4 className={styles.placeholderTitle}>Couldn’t load problems</h4>
        <p className={styles.placeholderBody}>{error}</p>
        <button type="button" className={styles.retryBtn} onClick={onRetry}>Retry</button>
      </div>
    );
  }
  if (!problems || problems.length === 0) {
    return (
      <div className={styles.placeholderPanel}>
        <h4 className={styles.placeholderTitle}>No problems recorded</h4>
        <p className={styles.placeholderBody}>
          Join compile and apply have run cleanly so far for this pipeline.
        </p>
      </div>
    );
  }
  return (
    <ul className={styles.problemsList}>
      {problems.map((p) => (
        <li key={p.id} className={`${styles.problemRow} ${styles[`severity_${p.severity}`] ?? ''}`}>
          <span className={`${styles.problemSeverity} ${styles[`severityBadge_${p.severity}`] ?? ''}`}>
            {p.severity}
          </span>
          <div className={styles.problemBody}>
            <div className={styles.problemHead}>
              <code className={styles.problemCode}>{p.code}</code>
              <span className={styles.problemDimension}>{p.dimension}</span>
              <span className={styles.problemTime}>{relativeTime(p.created_at)}</span>
            </div>
            <div className={styles.problemMessage}>{p.message}</div>
            {p.actionable && (
              <div className={styles.problemActionable}>{p.actionable}</div>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return iso;
  const diffMs = Date.now() - then;
  const diffSec = Math.round(diffMs / 1000);
  if (diffSec < 60)    return `${diffSec}s ago`;
  if (diffSec < 3600)  return `${Math.round(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.round(diffSec / 3600)}h ago`;
  return `${Math.round(diffSec / 86400)}d ago`;
}
