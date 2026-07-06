// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/lineage/LineageTab.tsx — v4 (scratch-first)
//
// Lineage (data-lineage) entry, reworked to the Map pattern:
//   • No home/landing. Entering the app always opens an EMPTY scratch
//     canvas (just like the Map app's empty globe).
//   • The scratch is ephemeral: it lives only in memory (LineageEditor's
//     autosave is suppressed via `ephemeral`), so leaving the app — which
//     unmounts this tab — discards it. Re-entering starts blank.
//   • "Save new…" (LineageEditor's top-bar button) creates the real `lineage`
//     project_files artifact and adopts the canvas IN PLACE (no remount).
//   • Reopening that artifact from Project & Files loads the exact instance.
//
// Deep-links (open a saved graph, a schedule's canvas, a link-builder temp
// canvas, a schedule seed, or +New) are preserved untouched — those open a
// specific canvas instead of the blank scratch.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useUser } from '@clerk/nextjs';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { toast } from 'sonner';
import styles from './node.module.css';
import LineageEditor from './graph/LineageEditor';
import type { SaveResult } from './graph/SaveToProjectModal';
import AppTopBar from '@/components/workspace/shared/AppTopBar';
import LineageIcon from '@/components/workspace/shared/LineageIcon';

interface NodeGraph {
  id: string; user_id: string; name: string; description: string;
  graph_data: Record<string, any>; is_template: boolean;
  is_favorite: boolean; is_promoted: boolean;
  created_at: string; updated_at: string;
}

const emptyGraphData = () => ({ nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } });
const newScratchId = () => `temp-scratch-${Date.now()}`;

export default function LineageTab() {
  const { user } = useUser();
  const userId = user?.id || '';
  const ws = useWorkspace();
  const { currentView } = ws;

  const ds0 = (currentView as any)?.deepState;
  // A deep-link to a SPECIFIC canvas (saved graph / schedule canvas / link-builder
  // temp / schedule seed). Absent → fresh empty scratch.
  const hasDeepGraph = !!(ds0?.graphId || ds0?.graphFileId || ds0?.graphData || ds0?.scheduleForArtifact || ds0?.reconstructSchedule);

  // Opened saved graph (deep-link) + its project_files mirror id.
  const [activeGraph, setActiveGraph] = useState<NodeGraph | null>(null);
  const [savedFileId, setSavedFileId] = useState<string | null>(null);
  // Link-builder transient canvas — keeps its existing autosave-on-promote
  // behavior (distinct from the ephemeral scratch).
  const [tempGraph, setTempGraph] = useState<{ id: string; name: string; graph_data: any; linkBuilderMode?: boolean; linkBuilderSourceNode?: any } | null>(null);
  const [openScheduleId, setOpenScheduleId] = useState<string | null>(null);
  const [deepLinkBuilder, setDeepLinkBuilder] = useState<{ mode: boolean; sourceNode: any } | null>(null);
  // Ephemeral SEEDED scratch: a blank in-memory canvas pre-populated with content
  // + which Schedules UI to open. Two producers: "New schedule" (seed the export
  // node + open the New-schedule form) and a schedule card's shortcut (reconstruct
  // the schedule's canvas from its resource refs + open its read-only overview).
  // Stays ephemeral — saved to Project & Files only if the user hits "Save new".
  const [scratchSeed, setScratchSeed] = useState<{ graphData: any; name: string; scheduleSeedArtifactId?: string; scheduleSeedListOnly?: boolean; openScheduleId?: string } | null>(null);

  // Ephemeral scratch identity. A fresh id remounts GraphEditor to a blank
  // canvas (Back / New / +New). Saving keeps the SAME id so adopt-on-save is
  // seamless (GraphEditor self-manages the real id internally).
  const [scratchId, setScratchId] = useState<string>(newScratchId);
  // +New from Project & Files: seed the Save-new modal's destination folder.
  const [createSeed, setCreateSeed] = useState<{ projectId: string; folderId: string | null; folderName: string | null } | null>(null);
  // Spinner while a deep-linked saved graph is fetched (avoids a scratch flash).
  const [booting, setBooting] = useState(hasDeepGraph);

  // v3.3 race fix: capture deepState before Clerk userId is ready.
  const pendingDeepState = useRef<Record<string, any> | null>(null);
  const deepNavConsumed = useRef<string | null>(null);
  const createDeepNavConsumed = useRef<string | null>(null);

  useEffect(() => {
    const ds = (currentView as any)?.deepState as Record<string, any> | undefined;
    if (ds && (ds.graphId || ds.graphData || ds.scheduleForArtifact || ds.graphFileId || ds.reconstructSchedule)) {
      pendingDeepState.current = ds;
    }
  }, [currentView]);

  // ── Deep nav: open a specific canvas. Each navigateTo mints a fresh
  //    currentView.id, so the key includes it (re-clicking the same recent
  //    must redirect even to an already-open graph). ──
  useEffect(() => {
    const ds = (currentView as any)?.deepState as Record<string, any> | undefined || pendingDeepState.current;
    if (!ds) return;
    const deepNavKey = ds.graphId ? `gid-${ds.graphId}-${currentView.id}`
      : ds.graphFileId ? `gfile-${ds.graphFileId}-${currentView.id}`
      : ds.graphData ? `gdata-${currentView.id}`
      : ds.scheduleForArtifact ? `sched-${currentView.id}`
      : ds.reconstructSchedule ? `recon-${currentView.id}` : null;
    if (!deepNavKey || deepNavConsumed.current === deepNavKey) return;
    if (!userId) return; // deepState is preserved in pendingDeepState until userId is ready
    deepNavConsumed.current = deepNavKey;
    pendingDeepState.current = null;

    // ── Case A: graphId — open existing graph from API ──
    if (ds.graphId) {
      setBooting(true);
      (async () => {
        try {
          const res = await fetch(`/api/node/graphs?id=${ds.graphId}`);
          if (!res.ok) throw new Error('Graph not found');
          const data = await res.json();
          const graph = data.graph || data.graphs?.[0];
          if (!graph) throw new Error('Graph data missing');
          setActiveGraph(graph); setTempGraph(null); setSavedFileId(null); setOpenScheduleId(null);
          if (ds.linkBuilderMode) setDeepLinkBuilder({ mode: true, sourceNode: ds.linkBuilderSourceNode || null });
        } catch (err: any) {
          console.error('[LineageTab] Deep nav graphId failed:', err);
          toast.error(`Failed to open graph: ${err.message}`);
        } finally { setBooting(false); }
      })();
      return;
    }

    // ── Case A2: graphFileId (+ optional openScheduleId) — open the canvas a
    //    schedule lives in, then its Schedules-sidebar overview. ──
    if (ds.graphFileId) {
      const wantScheduleId = ds.openScheduleId || null;
      setBooting(true);
      (async () => {
        try {
          const fres = await fetch(`/api/projects?scope=files_by_ids&ids=${encodeURIComponent(ds.graphFileId)}`);
          const fdata = fres.ok ? await fres.json() : { files: [] };
          const sourceId = fdata.files?.[0]?.source_id;
          if (!sourceId) throw new Error('Lineage not found for this schedule');
          const res = await fetch(`/api/node/graphs?id=${sourceId}`);
          if (!res.ok) throw new Error('Graph not found');
          const data = await res.json();
          const graph = data.graph || data.graphs?.[0];
          if (!graph) throw new Error('Graph data missing');
          setActiveGraph(graph); setTempGraph(null); setSavedFileId(ds.graphFileId); setOpenScheduleId(wantScheduleId);
        } catch (err: any) {
          console.error('[LineageTab] Deep nav graphFileId failed:', err);
          toast.error(`Failed to open schedule's canvas: ${err.message}`);
        } finally { setBooting(false); }
      })();
      return;
    }

    // ── Case B: graphData — link-builder temp canvas ──
    if (ds.graphData) {
      const gd = ds.graphData;
      setTempGraph({
        id: `temp-${Date.now()}`,
        name: gd.name || 'Temporary Graph',
        graph_data: { nodes: gd.nodes || [], edges: gd.edges || [], viewport: gd.viewport || { x: 0, y: 0, zoom: 1 } },
        linkBuilderMode: ds.linkBuilderMode || false,
        linkBuilderSourceNode: ds.linkBuilderSourceNode || null,
      });
      setActiveGraph(null); setSavedFileId(null); setBooting(false);
      return;
    }

    // ── Case C: scheduleForArtifact — "New schedule": an EPHEMERAL canvas seeded
    //    with the target artifact + the New-schedule form. Unsaved (in memory)
    //    until the user hits "Save new". ──
    if (ds.scheduleForArtifact) {
      const a = ds.scheduleForArtifact;
      setScratchSeed({
        name: a.name ? `Schedule — ${a.name}` : 'New schedule',
        graphData: { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, lineageState: { nodes: [{ id: `la-${a.id}`, type: a.type, name: a.name, metadata: { _sourceItemId: a.id }, depth: 0, x: 600, y: 400 }], edges: [] } },
        scheduleSeedArtifactId: a.id,
        scheduleSeedListOnly: !!a.listOnly,
      });
      setActiveGraph(null); setTempGraph(null); setSavedFileId(null); setOpenScheduleId(null); setDeepLinkBuilder(null);
      setScratchId(newScratchId()); setBooting(false);
      return;
    }

    // ── Case D: reconstructSchedule — a schedule card's shortcut. Rebuild an
    //    EPHEMERAL canvas from the schedule's own resource refs (targets ∪
    //    triggers ∪ excluded ∪ inputs) and open its read-only overview. No saved
    //    canvas required — the schedule itself is the source of truth. ──
    if (ds.reconstructSchedule) {
      const sch = ds.reconstructSchedule;
      const refs = [...(sch.targets || []), ...(sch.triggers || []), ...(sch.excluded || []), ...((sch.config?.inputs) || [])];
      const seen = new Set<string>(); const lin: any[] = []; let i = 0;
      for (const r of refs) {
        if (!r?.id || seen.has(r.id)) continue;
        seen.add(r.id);
        lin.push({ id: `la-${r.id}`, type: r.type, name: r.name, metadata: { _sourceItemId: r.id }, depth: 0, x: 360 + (i % 3) * 320, y: 280 + Math.floor(i / 3) * 200 });
        i++;
      }
      setScratchSeed({
        name: sch.name || 'Schedule',
        graphData: { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, lineageState: { nodes: lin, edges: [] } },
        openScheduleId: sch.id,
      });
      setActiveGraph(null); setTempGraph(null); setSavedFileId(null); setOpenScheduleId(null); setDeepLinkBuilder(null);
      setScratchId(newScratchId()); setBooting(false);
      return;
    }
  }, [currentView, userId]);

  // ── +New from Project & Files: drop onto a fresh blank scratch with the
  //    Save-new default seeded to the clicked folder (saving stays disabled
  //    until artifacts are added). Keyed on the seed so a fresh +New re-seeds. ──
  useEffect(() => {
    const ds = (currentView as any)?.deepState as Record<string, any> | undefined;
    if (!ds || ds.create !== 'lineage') return;
    const key = `${ds.locationProjectId}:${ds.locationFolderId ?? ''}`;
    if (createDeepNavConsumed.current === key) return;
    createDeepNavConsumed.current = key;
    setActiveGraph(null); setTempGraph(null); setSavedFileId(null);
    setCreateSeed({ projectId: ds.locationProjectId, folderId: ds.locationFolderId ?? null, folderName: ds.locationFolderName ?? null });
    setScratchId(newScratchId());
    setBooting(false);
  }, [currentView]);

  // Resolve a deep-opened graph's project_files mirror (type 'lineage', whose
  // source_id == node_graphs.id) so the breadcrumb shows the real path.
  useEffect(() => {
    if (!activeGraph?.id || savedFileId || tempGraph || !userId) return;
    const graphId = activeGraph.id;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/projects?scope=file_by_source&sourceId=${encodeURIComponent(graphId)}&type=lineage`);
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (!cancelled && data?.file?.id) setSavedFileId(data.file.id);
      } catch { /* leave null → breadcrumb falls back to "Lineage" */ }
    })();
    return () => { cancelled = true; };
  }, [activeGraph?.id, savedFileId, tempGraph, userId]);

  // ── Back / New → fresh empty scratch (home is suppressed) ──
  const resetToScratch = useCallback(() => {
    setActiveGraph(null); setTempGraph(null); setSavedFileId(null);
    setDeepLinkBuilder(null); setOpenScheduleId(null);
    setCreateSeed(null); setScratchSeed(null);
    setScratchId(newScratchId());
    setBooting(false);
  }, []);

  // A link-builder / schedule temp canvas promoted to a real node_graphs row
  // (its first autosave). Swap it in as the active graph so the editor leaves
  // link-builder/schedule mode — exactly as before. The React key is unchanged,
  // so the editor stays mounted (no canvas reset).
  const handleGraphSaved = useCallback((updated: any) => {
    if (tempGraph && updated?.id && !String(updated.id).startsWith('temp-')) {
      setActiveGraph(updated);
      setTempGraph(null);
    }
  }, [tempGraph]);

  // Scratch adopted into a real artifact → surface it in recents. GraphEditor
  // self-manages the live id/fileId, so we DON'T touch the editor's graph here
  // (keeps the save seamless — no remount).
  const handleSavedAsArtifact = useCallback((result: SaveResult) => {
    setCreateSeed(null);
    ws.trackRecent({
      key: `graph:${result.graphId}`,
      iconType: 'lineage',
      label: result.name,
      path: `Lineage > ${result.name}`,
      color: '#C9A227',
      nav: { viewType: 'graph', viewLabel: result.name, deepState: { graphId: result.graphId, graphName: result.name } },
    });
  }, [ws]);

  const NerveCenterTopNav = () => (
    <AppTopBar iconNode={<LineageIcon />} iconColor="#C9A227" iconBg="rgba(255,196,0,0.12)" title="Lineage" />
  );

  // editorGraph: opened saved graph → link/schedule temp → ephemeral scratch.
  // The blank scratch is stable per scratchId so saving doesn't churn the prop.
  const ephemeral = !activeGraph && !tempGraph;
  const editorGraph = useMemo(() => (
    activeGraph
      ? { id: activeGraph.id, name: activeGraph.name, graph_data: (activeGraph.graph_data as any) || emptyGraphData() }
      : tempGraph
        ? tempGraph
        : { id: scratchId, name: scratchSeed?.name || 'Untitled canvas', graph_data: scratchSeed?.graphData || emptyGraphData() }
  ), [activeGraph, tempGraph, scratchId, scratchSeed]);

  if (booting) {
    return (
      <div className={styles.container}>
        <NerveCenterTopNav />
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flex: 1, gap: 12 }}>
          <div className={styles.spinner} />
          <span style={{ fontSize: 13, color: '#8b949e' }}>Loading canvas…</span>
        </div>
      </div>
    );
  }

  return (
    <LineageEditor
      // Remount only on a genuinely new instance: a fresh scratch (Back / New /
      // +New bumps scratchId) or a different deep-link navigation (each mints a
      // new currentView.id). Save-new and temp→real promotion DON'T change this
      // key, so the editor stays mounted — seamless adopt-in-place.
      key={ephemeral ? scratchId : currentView.id}
      graph={editorGraph}
      userId={userId}
      ephemeral={ephemeral}
      onBack={resetToScratch}
      onSave={handleGraphSaved}
      onSavedAsArtifact={handleSavedAsArtifact}
      onMaterialize={(data) => { ws.navigateTo({ type: 'model', label: 'Ontology Manager', deepState: { materialize: data } }); }}
      linkBuilderMode={tempGraph?.linkBuilderMode || deepLinkBuilder?.mode}
      linkBuilderSourceNode={tempGraph?.linkBuilderSourceNode || deepLinkBuilder?.sourceNode}
      scheduleSeed={scratchSeed?.scheduleSeedArtifactId ? { artifactId: scratchSeed.scheduleSeedArtifactId, listOnly: scratchSeed.scheduleSeedListOnly } : undefined}
      openScheduleId={scratchSeed?.openScheduleId ?? openScheduleId}
      fileId={savedFileId}
      createSeed={ephemeral ? createSeed : null}
      onOpenInFiles={(projectId, folderId) => ws.navigateTo({ id: 'files', type: 'files', label: 'Files', deepState: folderId ? { projectId, folderId } : { projectId } })}
    />
  );
}
