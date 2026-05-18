'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import PipelinesHome from './PipelinesHome';
import CreatePipelineView from './CreatePipelineView';
import PipelineCanvas from './PipelineCanvas';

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

export default function PipelinesTab(_props: Props) {
  const [view, setView] = useState<View>('home');
  const [rows, setRows] = useState<PipelineRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [activePipelineId, setActivePipelineId] = useState<string | null>(null);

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

  useEffect(() => {
    saveNav({ view, pipelineId: activePipelineId ?? undefined });
  }, [view, activePipelineId]);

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

  if (view === 'create') {
    return (
      <CreatePipelineView
        onBack={() => setView('home')}
        onCreate={handleCreate}
        creating={creating}
      />
    );
  }

  const activeRow = view === 'editor' ? findRow(rows, activePipelineId) : null;
  if (view === 'editor' && activeRow) {
    return (
      <PipelineCanvas
        pipeline={activeRow}
        onBack={() => { setView('home'); setActivePipelineId(null); }}
      />
    );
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
