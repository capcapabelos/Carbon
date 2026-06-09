'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import PipelinesHome from './PipelinesHome';
import CreatePipelineView from './CreatePipelineView';
import PipelineCanvas from './PipelineCanvas';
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
      const resp = await fetch('/api/pipelines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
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
      setView('editor');
      toast.success(`Created pipeline “${created.name}”.`);
      return true;
    } catch (e: any) {
      toast.error(e?.message || 'Failed to create pipeline');
      return false;
    } finally {
      setCreating(false);
    }
  }, []);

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
        onBack={() => setView('home')}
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
        onNew={() => { setActivePipelineId(null); setView('create'); }}
        onRename={handleRename}
        onOpenInFiles={openInFiles}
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
      onNew={() => setView('create')}
      onRetry={fetchRows}
      onOpen={(row) => { setActivePipelineId(row.id); setView('editor'); }}
    />
  );
}
