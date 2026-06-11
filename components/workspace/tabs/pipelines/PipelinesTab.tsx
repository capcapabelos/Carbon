'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import PipelinesHome from './PipelinesHome';
import CreatePipelineView from './CreatePipelineView';
import PipelineCanvas from './PipelineCanvas';
import { createAnalysisNotebook } from './analyzeInJupyter';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { PIPELINE_COLOR } from '@/lib/icons/pipeline';

export type PipelineRow = {
  id: string;
  workspace_id: string;
  project_id: string;
  file_id: string;
  name: string;
  description: string | null;
  kind: 'batch' | 'streaming';
  compute: 'standard' | 'faster' | 'external';
  state: 'active' | 'archived';
  spec: Record<string, unknown>;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  /** First-class artifacts shipped inline by the list endpoint so the
   *  canvas can render them on first paint. The canvas treats this as
   *  the initial hydration seed — same paradigm as `spec.nodes` for
   *  dataset/source. Future artifact types (ml_model, dashboard_panel)
   *  would arrive alongside as sibling fields. */
  transformPaths?: Record<string, unknown>[];
};

export interface CreatePipelineInput {
  projectId: string;
  parentId: string | null;
  name: string;
  kind: PipelineRow['kind'];
  compute: PipelineRow['compute'];
  description?: string;
}

// A spec node to seed into a freshly-created pipeline — used by the canvas
// "Create new pipeline" dataset action so the new pipeline opens with that
// dataset already placed as its first artifact.
export interface PipelineSeedNode {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: Record<string, unknown>;
}

type View = 'home' | 'create' | 'editor';

const NAV_KEY = 'pipelines_tab_nav';

interface NavState { view: View; pipelineId?: string }

function saveNav(s: NavState) { try { sessionStorage.setItem(NAV_KEY, JSON.stringify(s)); } catch {} }
function restoreNav(): NavState | null {
  try { const r = sessionStorage.getItem(NAV_KEY); if (!r) return null; const p = JSON.parse(r); return p?.view ? p : null; } catch { return null; }
}

function findRow(rows: PipelineRow[], id: string | null): PipelineRow | null {
  if (!id) return null;
  return rows.find((r) => r.id === id) ?? null;
}

interface Props { deepState?: Record<string, any> }

export default function PipelinesTab({ deepState }: Props) {
  const [view, setView] = useState<View>('home');
  const [rows, setRows] = useState<PipelineRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [activePipelineId, setActivePipelineId] = useState<string | null>(null);
  // Dataset seeded into the next created pipeline (canvas "Create new
  // pipeline" action). Cleared once created or on a fresh File ▸ New.
  const [seedNode, setSeedNode] = useState<PipelineSeedNode | null>(null);
  const { trackRecent, navigateTo } = useWorkspace();

  // Breadcrumb deep-link → open Project & Files at the pipeline's project
  // (root) or a specific ancestor folder. FilesTab consumes this deepState.
  const openInFiles = useCallback((projectId: string, folderId?: string | null) => {
    navigateTo({
      id: 'files',
      type: 'files',
      label: 'Files',
      deepState: folderId ? { projectId, folderId } : { projectId },
    });
  }, [navigateTo]);

  // Artifact menu ▸ Open → switch to the Datasets app with this dataset
  // selected. DatasetTab consumes deepState.selectedDatasetId.
  const openDataset = useCallback((datasetId: string) => {
    navigateTo({
      id: 'datasets',
      type: 'datasets',
      label: 'Dataset',
      deepState: { selectedDatasetId: datasetId },
    });
  }, [navigateTo]);

  // Artifact menu ▸ Actions ▸ Analyze in Jupyter → create/reuse a notebook
  // seeded with this dataset and open it (shared helper owns fetch + toasts).
  const analyzeInJupyter = useCallback(async (datasetId: string, datasetName: string) => {
    const target = await createAnalysisNotebook(datasetId, datasetName);
    if (target) {
      navigateTo({
        type: 'jupyter',
        label: target.label,
        deepState: { notebookId: target.notebookId, defaultTabPath: target.defaultTabPath },
      });
    }
  }, [navigateTo]);

  // Artifact menu ▸ Actions ▸ Create new pipeline → go to the creation view
  // with this dataset stashed as the seed; handleCreate plants it as the new
  // pipeline's first node.
  const createPipelineWithDataset = useCallback((datasetNode: PipelineSeedNode) => {
    setSeedNode(datasetNode);
    setActivePipelineId(null);
    setView('create');
  }, []);

  // Artifact menu ▸ Actions ▸ Create new object type → jump to the Ontology
  // Manager (type 'model') and auto-open the create wizard with this dataset
  // pre-selected. ModelTab consumes deepState.createObjectTypeSource.
  const createObjectType = useCallback((source: {
    sourceId: string; sourceName: string; sourceIcon: string;
    sourceService: string; datasetId: string; datasetName: string;
  }) => {
    // No fixed `id` → navigateTo mints a unique view id per call, so ModelTab's
    // viewId-keyed deep-link effect re-fires every time (repeated use works).
    navigateTo({
      type: 'model',
      label: 'Ontology Manager',
      deepState: { createObjectTypeSource: source },
    });
  }, [navigateTo]);

  // Artifact menu ▸ Actions ▸ Explore in canvas → open the data-lineage canvas
  // (type 'graph') as an UNSAVED temp sheet seeded with this dataset as a node.
  // NodeTab consumes deepState.graphData → a `temp-` graph (no persisted row;
  // it stays unsaved until the user explicitly Saves to a project). The seed
  // node mirrors the graph editor's own add-item shape (GraphNode +
  // isLineageMode) so it renders as a lineage artifact card.
  const exploreInCanvas = useCallback((dataset: { datasetId: string; table: string; schema?: string; columnCount?: number }) => {
    const display = dataset.schema ? `"${dataset.schema}"."${dataset.table}"` : dataset.table;
    navigateTo({
      type: 'graph',
      label: 'Canvas',
      deepState: {
        graphData: {
          name: `Explore: ${display}`,
          nodes: [{
            id: `node-${dataset.datasetId}-${Date.now()}`,
            objectId: dataset.datasetId,
            objectTypeId: '',
            objectTypeName: display,
            color: '#2D8659',
            icon: 'th',
            label: display,
            properties: { datasetId: dataset.datasetId, table: dataset.table, schema: dataset.schema, columnCount: dataset.columnCount },
            x: 0,
            y: 0,
            isLineageMode: true,
          }],
          edges: [],
          viewport: { x: 0, y: 0, zoom: 1 },
        },
      },
    });
  }, [navigateTo]);

  // Artifact menu ▸ Actions ▸ Train in Training Studio → open the Studio's
  // normal create flow; the post-create wizard pre-selects this dataset.
  // StudioTab → MLClassicTab → MLModelWizard thread `initialTrainingDataset`.
  const trainInStudio = useCallback((dataset: {
    id: string; name: string; displayName: string; type: string;
    projectId: string; projectName: string; sourceId?: string;
    metadata?: Record<string, unknown>;
  }) => {
    navigateTo({
      type: 'studio',
      label: 'Training Studio',
      deepState: { initialTrainingDataset: dataset },
    });
  }, [navigateTo]);

  const fetchRows = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch('/api/pipelines?state=active', { cache: 'no-store' });
      if (!resp.ok) {
        const body = await resp.json().catch(() => ({}));
        throw new Error(typeof body?.message === 'string' ? body.message : `HTTP ${resp.status}`);
      }
      const data = await resp.json();
      setRows(Array.isArray(data?.pipelines) ? data.pipelines : []);
    } catch (e: any) {
      setError(e?.message || 'Failed to load pipelines');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const n = restoreNav();
    if (n?.view) setView(n.view);
    if (n?.pipelineId) setActivePipelineId(n.pipelineId);
    fetchRows();
  }, [fetchRows]);

  // Cross-tab deep-link. Cases where this fires:
  //   · MLClassic's "Create a pipeline" CTA navigates here with
  //     deepState={view:'editor', pipelineId} after the POST.
  //   · GlobalSearch/Files/etc. can deep-link to a specific pipeline
  //     editor without going through the home list first.
  // The mount effect above only runs once, so without this the tab
  // would stay on whatever view it was on (typically 'home') when
  // already mounted — exactly the bug Victor hit. Effect deps cover
  // the two fields we read, so subsequent navigateTos with new ids
  // also re-fire.
  useEffect(() => {
    const wantedView = deepState?.view;
    const wantedId = deepState?.pipelineId;
    if (wantedView === 'editor' && typeof wantedId === 'string' && wantedId) {
      setActivePipelineId(wantedId);
      setView('editor');
      // Make sure the rows list contains this pipeline. fetchRows is
      // memoised so calling it after navigateTo just no-ops if a
      // request is already in flight (or returns the cached list when
      // not).
      fetchRows();
    }
  }, [deepState?.view, deepState?.pipelineId, fetchRows]);

  useEffect(() => {
    saveNav({ view, pipelineId: activePipelineId ?? undefined });
  }, [view, activePipelineId]);

  // Pin the open pipeline to the global Recents flyout.
  useEffect(() => {
    if (view !== 'editor' || !activePipelineId) return;
    const row = findRow(rows, activePipelineId);
    if (!row) return;
    trackRecent({
      key: `pipeline:${row.id}`,
      iconType: 'pipeline',
      label: row.name,
      path: `Pipeline Builder > ${row.name}`,
      color: PIPELINE_COLOR,
      nav: { viewType: 'pipelines', viewLabel: row.name, deepState: { view: 'editor', pipelineId: row.id } },
    });
  }, [view, activePipelineId, rows, trackRecent]);

  const handleCreate = useCallback(async (input: CreatePipelineInput) => {
    setCreating(true);
    try {
      // Seed the new pipeline's spec with the dataset node when launched
      // from the canvas "Create new pipeline" action, so it opens with the
      // dataset already in place as the first artifact.
      const payload = seedNode ? { ...input, spec: { nodes: [seedNode] } } : input;
      const resp = await fetch('/api/pipelines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        const msg = data?.error === 'pipeline_name_taken'
          ? 'A pipeline with that name already exists in this workspace.'
          : data?.message || `HTTP ${resp.status}`;
        toast.error(msg);
        return false;
      }
      const created: PipelineRow = data.pipeline;
      setRows((prev) => [created, ...prev]);
      setActivePipelineId(created.id);
      setSeedNode(null);
      setView('editor');
      toast.success(`Created pipeline “${created.name}”.`);
      return true;
    } catch (e: any) {
      toast.error(e?.message || 'Failed to create pipeline');
      return false;
    } finally {
      setCreating(false);
    }
  }, [seedNode]);

  const handleRename = useCallback(async (next: string) => {
    if (!activePipelineId) return;
    const resp = await fetch(`/api/pipelines/${activePipelineId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: next }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(
        data?.error === 'pipeline_name_taken'
          ? 'A pipeline with that name already exists in this workspace.'
          : data?.message || `HTTP ${resp.status}`,
      );
    }
    const name = data?.pipeline?.name ?? next;
    setRows((prev) => prev.map((r) => (r.id === activePipelineId ? { ...r, name } : r)));
  }, [activePipelineId]);

  if (view === 'create') {
    return (
      <CreatePipelineView
        onBack={() => { setSeedNode(null); setView('home'); }}
        onCreate={handleCreate}
        creating={creating}
      />
    );
  }

  const wantsEditor = view === 'editor' && !!activePipelineId;
  const activeRow = wantsEditor ? findRow(rows, activePipelineId) : null;
  if (wantsEditor && activeRow) {
    return (
      <PipelineCanvas
        pipeline={activeRow}
        onBack={() => { setView('home'); setActivePipelineId(null); }}
        onNew={() => { setActivePipelineId(null); setSeedNode(null); setView('create'); }}
        onRename={handleRename}
        onOpenInFiles={openInFiles}
        onOpenDataset={openDataset}
        onAnalyzeInJupyter={analyzeInJupyter}
        onCreatePipelineWithDataset={createPipelineWithDataset}
        onCreateObjectType={createObjectType}
        onExploreInCanvas={exploreInCanvas}
        onTrainInStudio={trainInStudio}
      />
    );
  }

  // Cross-tab hand-off case: we just navigated here from another tab
  // (e.g. MLClassic's "Create a pipeline" flow stashes `view=editor`
  // + `pipelineId` in sessionStorage so this tab mounts straight on the
  // canvas). When that happens, ``rows`` is still empty on first paint
  // because ``fetchRows`` hasn't resolved yet. Without this guard the
  // user sees a flash of the Home grid, which the explicit request was
  // "either open the artifact or stay on Home" — definitively NOT the
  // flicker we had. Show a minimal "Opening pipeline…" frame while the
  // list resolves; once it does either render the canvas (row found)
  // or fall through to Home (row missing — e.g. pipeline was deleted).
  if (wantsEditor && loading && !error) {
    return (
      <div
        role="status"
        aria-label="Opening pipeline"
        style={{
          height: '100%',
          minHeight: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#5c7080',
          fontSize: 13,
          fontFamily: 'inherit',
        }}
      >
        Opening pipeline…
      </div>
    );
  }

  // If we wanted the editor but the row is gone after a completed
  // fetch (pipeline deleted between sessions, bad sessionStorage),
  // silently reset the nav state so the next interaction starts clean.
  if (wantsEditor && !loading && !activeRow) {
    // Schedule a reset on next tick — can't setState during render.
    queueMicrotask(() => {
      setView('home');
      setActivePipelineId(null);
    });
  }

  return (
    <PipelinesHome
      rows={rows}
      loading={loading}
      error={error}
      onNew={() => { setSeedNode(null); setView('create'); }}
      onRetry={fetchRows}
      onOpen={(row) => { setActivePipelineId(row.id); setView('editor'); }}
    />
  );
}
