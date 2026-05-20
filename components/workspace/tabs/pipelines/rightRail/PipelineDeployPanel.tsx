// components/workspace/tabs/pipelines/rightRail/PipelineDeployPanel.tsx
// Deploy panel — top-level rail surface for shipping the pipeline.
// Mirrors Foundry's deploy sidebar: header summary, tab strip
// (Deploy settings / Errors), compute profile picker, build-target
// tree (one row per output node on the canvas), advanced settings
// collapsible, View changes + Deploy buttons.
//
// Reads the live outputs from `usePipelineOutputs()` — the same
// canvas-wide cache the other panels use, so the build tree mirrors
// the canvas exactly without a parallel fetch.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useUser } from '@clerk/nextjs';
import { ChevronDown, ChevronRight, Loader2, Check } from 'lucide-react';
import { renderIconByName } from '../../modelmanager/objecttype/IconColorPicker';
import Tooltip from '@/components/ui/Tooltip';
import ProjectLocationPicker, {
  type LocationSelection,
} from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import {
  useFlushPendingSave,
  useOutputDataUpdater,
  usePipelineId,
  usePipelineOutputs,
  type PipelineOutputSummary,
} from '../pipelineCanvasContext';
import type { PipelineOutputKind } from '../PipelineOutputNode';
import type { RailPanelProps } from './panels';
import styles from './pipelineDeployPanel.module.css';

type TabId = 'settings' | 'errors';

interface DeployTask {
  id: string;
  label: string;
  state: 'pending' | 'running' | 'done' | 'failed';
  /** When set, this row represents one output being built — the
   *  panel renders the matching kind icon next to its name. Absent
   *  on the leading `logic` row. Shape is shared between worker,
   *  DB, and SSE so the snapshot is consumed verbatim here. */
  outputKind?: PipelineOutputKind;
  /** Worker stamps this on the output row once materialise commits;
   *  the panel reads it from the SSE snapshot and patches the canvas
   *  node live so the artifact flips to "Deployed and built" without
   *  a reload. */
  producedDatasetId?: string;
}

interface LastDeployment {
  id: string;
  status: 'pending' | 'running' | 'success' | 'failed' | 'cancelled';
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  errorMessage: string | null;
}

interface DeployConfig {
  outputFolderId: string | null;
  outputFolderPath: string | null;
  chosen: boolean;
}

type FolderMode = 'unset' | 'sameAsSource' | 'custom';

interface ResolvedFolder {
  id: string;
  name: string;
  parentPath: string;
}

type DeployState =
  | { status: 'idle' }
  | { status: 'running'; startedAt: number; tasks: DeployTask[] }
  | { status: 'cancelled'; startedAt: number; finishedAt: number; tasks: DeployTask[] }
  | { status: 'done';      startedAt: number; finishedAt: number; tasks: DeployTask[] };

interface KindGlyph { icon: string; color: string; }

const KIND_GLYPH: Record<PipelineOutputKind, KindGlyph> = {
  dataset:     { icon: 'th-add',              color: '#2D8659' },
  object_type: { icon: 'cube-add',            color: '#E07B39' },
  time_series: { icon: 'timeline-line-chart', color: '#dc2626' },
};

export function PipelineDeployPanel(_props: RailPanelProps) {
  const outputs = usePipelineOutputs();
  const [activeTab, setActiveTab] = useState<TabId>('settings');
  const [advancedOpen, setAdvancedOpen] = useState(false);

  // Rule, one line: any output with a hard error blocks the whole
  // deploy. Warnings (dropped / unsupported) let it ship. Everything
  // else — button colour, banner, tab badge — derives from these
  // two booleans + the counts. `outputs[i].hasError / hasWarning`
  // come pre-computed from the provider, same flags the canvas
  // node + bottom panel read.
  const errorCount = outputs.reduce((n, o) => n + (o.hasError ? 1 : 0), 0);
  const warningCount = outputs.reduce((n, o) => n + (!o.hasError && o.hasWarning ? 1 : 0), 0);
  const posture: 'clean' | 'warn' | 'error' =
    errorCount > 0 ? 'error' : warningCount > 0 ? 'warn' : 'clean';

  // Selection state. Errored rows render disabled so the user can't
  // toggle them, but the underlying Set just tracks user intent —
  // checks at submit time filter errored ones out.
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(outputs.map((o) => o.outputId)),
  );

  const selectableIds = useMemo(
    () => outputs.filter((o) => !o.hasError).map((o) => o.outputId),
    [outputs],
  );
  const selectedCount = selectableIds.filter((id) => selected.has(id)).length;
  const allChecked = selectableIds.length > 0 && selectedCount === selectableIds.length;
  const someChecked = selectedCount > 0 && selectedCount < selectableIds.length;

  const toggleAll = () => {
    if (allChecked) setSelected(new Set());
    else setSelected(new Set(selectableIds));
  };
  const toggleOne = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // ── Real deploy state machine ──────────────────────────────────
  // Flow: POST /deploy → receive deploymentId → open EventSource
  // → server pushes a `progress` event with the full snapshot every
  // time the worker transitions a task. The DeployingView reads from
  // `deployState` and re-renders.
  const pipelineId = usePipelineId();
  const { user } = useUser();
  const userId = user?.id ?? '';
  const updateOutputData = useOutputDataUpdater();
  const flushPendingSave = useFlushPendingSave();
  const [deployState, setDeployState] = useState<DeployState>({ status: 'idle' });
  const [deploymentId, setDeploymentId] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(Date.now());
  const [lastDeployment, setLastDeployment] = useState<LastDeployment | null>(null);
  const [deployConfig, setDeployConfig] = useState<DeployConfig>({
    outputFolderId: null,
    outputFolderPath: null,
    chosen: false,
  });
  const [resolvedFolder, setResolvedFolder] = useState<ResolvedFolder | null>(null);
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  // Confirm step — shown between the user clicking "Deploy pipeline"
  // and the deploy actually starting. Lets them confirm / change the
  // output folder one last time, matching the data-connection wizard
  // pattern where the output location is a deliberate step, not a
  // background setting. Save and deploy stays disabled until the
  // user has explicitly assigned a mode (no silent defaulting).
  const [deployConfirmOpen, setDeployConfirmOpen] = useState(false);
  const [pendingMode, setPendingMode] = useState<FolderMode>('unset');
  const [pendingFolderId, setPendingFolderId] = useState<string | null>(null);
  const [pendingFolderPath, setPendingFolderPath] = useState<string | null>(null);
  // Track which outputIds we've already patched onto the canvas so the
  // SSE handler is idempotent — repeated `done` snapshots for the same
  // output don't re-fire the patch (cheap correctness guard).
  const patchedOutputsRef = useRef<Set<string>>(new Set());

  // Live duration tick — only while running.
  useEffect(() => {
    if (deployState.status !== 'running') return;
    const id = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [deployState.status]);

  // "Last deployment" chip fetcher. Polls on mount + after each
  // deploy reaches a terminal state — surfaces the most recent
  // success / failed / cancelled status above the tabs.
  const refreshLastDeployment = useCallback(async () => {
    if (!pipelineId) return;
    try {
      const r = await fetch(`/api/pipelines/${pipelineId}/last-deployment`, {
        cache: 'no-store',
      });
      if (!r.ok) return;
      const j = (await r.json()) as { deployment: LastDeployment | null };
      setLastDeployment(j.deployment);
    } catch {
      // Best-effort — leave the chip with whatever it had.
    }
  }, [pipelineId]);

  useEffect(() => { void refreshLastDeployment(); }, [refreshLastDeployment]);

  // Deploy-config fetcher — loads the persisted output folder choice
  // + the freshest resolved path. Re-runs whenever the panel mounts
  // so a folder rename / move shows up immediately.
  const refreshDeployConfig = useCallback(async () => {
    if (!pipelineId) return;
    try {
      const r = await fetch(`/api/pipelines/${pipelineId}/deploy-config`, {
        cache: 'no-store',
      });
      if (!r.ok) return;
      const j = (await r.json()) as {
        config: DeployConfig;
        resolvedFolder: ResolvedFolder | null;
      };
      setDeployConfig({
        outputFolderId: j.config?.outputFolderId ?? null,
        outputFolderPath: j.config?.outputFolderPath ?? null,
        chosen: j.config?.chosen === true,
      });
      setResolvedFolder(j.resolvedFolder ?? null);
    } catch { /* best-effort — chip falls back to default text */ }
  }, [pipelineId]);

  useEffect(() => { void refreshDeployConfig(); }, [refreshDeployConfig]);

  const persistDeployConfig = useCallback(
    async (next: DeployConfig) => {
      if (!pipelineId) return;
      // Optimistic local update so the chip swaps instantly; the PATCH
      // round-trips in the background and refreshDeployConfig reconciles
      // resolvedFolder afterwards.
      setDeployConfig(next);
      try {
        const r = await fetch(`/api/pipelines/${pipelineId}/deploy-config`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            outputFolderId: next.outputFolderId,
            outputFolderPath: next.outputFolderPath,
            chosen: next.chosen,
          }),
        });
        if (!r.ok) return;
        await refreshDeployConfig();
      } catch { /* leave optimistic state; user can retry */ }
    },
    [pipelineId, refreshDeployConfig],
  );

  // While the confirm step is open the picker writes to local pending
  // state — nothing is persisted until the user clicks "Save and
  // deploy", so closing the confirm view discards their picks.
  const handleFolderSelected = useCallback(
    (loc: LocationSelection) => {
      setFolderPickerOpen(false);
      setPendingMode('custom');
      setPendingFolderId(loc.folderId);
      setPendingFolderPath(loc.folderPath);
    },
    [],
  );

  const openDeployConfirm = useCallback(() => {
    if (deployState.status === 'running' || !pipelineId) return;
    // Seed pending state from the persisted choice. If user previously
    // assigned a mode, pre-select it; otherwise leave "unset" so Save
    // and deploy stays disabled until the user makes a deliberate pick.
    if (deployConfig.chosen) {
      if (deployConfig.outputFolderId) {
        setPendingMode('custom');
        setPendingFolderId(deployConfig.outputFolderId);
        setPendingFolderPath(
          resolvedFolder
            ? joinPath(resolvedFolder.parentPath, resolvedFolder.name)
            : deployConfig.outputFolderPath,
        );
      } else {
        setPendingMode('sameAsSource');
        setPendingFolderId(null);
        setPendingFolderPath(null);
      }
    } else {
      setPendingMode('unset');
      setPendingFolderId(null);
      setPendingFolderPath(null);
    }
    setDeployConfirmOpen(true);
  }, [deployState.status, pipelineId, deployConfig, resolvedFolder]);

  const closeDeployConfirm = useCallback(() => {
    setDeployConfirmOpen(false);
    setPendingMode('unset');
    setPendingFolderId(null);
    setPendingFolderPath(null);
  }, []);

  const handleSelectSameAsSource = useCallback(() => {
    setPendingMode('sameAsSource');
    setPendingFolderId(null);
    setPendingFolderPath(null);
  }, []);

  // SSE subscription. Opens once a deploymentId is set; closes when
  // either the server sends a terminal status (it closes its side)
  // or the user dismisses the panel back to idle.
  useEffect(() => {
    if (!pipelineId || !deploymentId) return;
    const es = new EventSource(
      `/api/pipelines/${pipelineId}/deployments/${deploymentId}/stream`,
    );
    es.addEventListener('progress', (ev: MessageEvent) => {
      try {
        const payload = JSON.parse(ev.data) as {
          status: 'pending' | 'running' | 'success' | 'failed' | 'cancelled';
          tasks: DeployTask[];
          startedAt: string | null;
          finishedAt: string | null;
          errorMessage: string | null;
        };
        const startedAt = payload.startedAt ? new Date(payload.startedAt).getTime() : Date.now();

        // Live-patch every output task's state onto the matching
        // canvas node. The flow per output:
        //   pending → no patch (default footer)
        //   running → buildState='running' → footer shows blue
        //             "Deploying…" + spinner
        //   done    → buildState=null + status='deployed' →
        //             footer shows green "Deployed and built"
        //   failed  → buildState=null (issue-state already covers
        //             the visual via hasError / hasWarning)
        // patchedOutputsRef tracks completed outputs so repeated
        // `done` snapshots don't re-fire the heavier patch.
        for (const t of payload.tasks) {
          if (!t.id.startsWith('output:')) continue;
          const outputId = t.id.slice('output:'.length);
          if (t.state === 'running') {
            updateOutputData(outputId, { buildState: 'running' });
          } else if (t.state === 'done') {
            if (patchedOutputsRef.current.has(outputId)) continue;
            patchedOutputsRef.current.add(outputId);
            updateOutputData(outputId, {
              buildState: null,
              status: 'deployed',
              producedDatasetId: t.producedDatasetId ?? null,
              deployedAt: payload.finishedAt ?? new Date().toISOString(),
            });
          } else if (t.state === 'failed') {
            updateOutputData(outputId, { buildState: null });
          }
        }

        if (payload.status === 'running' || payload.status === 'pending') {
          setDeployState({ status: 'running', startedAt, tasks: payload.tasks });
        } else {
          // Terminal status — flush any lingering optimistic
          // `buildState: 'running'` for outputs that never reached
          // `done` in this run (cancel before turn, worker crash,
          // SSE missed snapshot). Without this the canvas would
          // show "Deploying…" forever on outputs the worker never
          // built.
          for (const t of payload.tasks) {
            if (!t.id.startsWith('output:')) continue;
            const outputId = t.id.slice('output:'.length);
            if (patchedOutputsRef.current.has(outputId)) continue;
            if (t.state !== 'done') {
              updateOutputData(outputId, { buildState: null });
            }
          }
          if (payload.status === 'success') {
            setDeployState({
              status: 'done',
              startedAt,
              finishedAt: payload.finishedAt ? new Date(payload.finishedAt).getTime() : Date.now(),
              tasks: payload.tasks,
            });
          } else {
            setDeployState({
              status: 'cancelled',
              startedAt,
              finishedAt: payload.finishedAt ? new Date(payload.finishedAt).getTime() : Date.now(),
              tasks: payload.tasks,
            });
          }
          void refreshLastDeployment();
          // Broadcast so any open ProjectDetailView (the Files tab)
          // re-fetches its current folder — without this signal the
          // tab keeps showing the pre-deploy file list and the user
          // can't see the freshly-built dataset until they navigate
          // away and back. `failed` / `cancelled` deploys may still
          // have produced rows for the outputs that completed before
          // the failure (per-output transactions), so we fire on
          // every terminal status; receivers just re-fetch and
          // discover whatever exists. Same pattern as the
          // `node:source-files-changed` event used by source-file
          // mutations elsewhere in ProjectDetailView.
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('pipeline:outputs-deployed'));
          }
        }
      } catch { /* ignore malformed */ }
    });
    es.addEventListener('error', () => {
      // Browser auto-reconnects unless we close — the SSE endpoint
      // closes its own side on terminal status, after which `error`
      // fires here. Close to stop the reconnect loop.
      es.close();
    });
    return () => { es.close(); };
  }, [pipelineId, deploymentId, updateOutputData, refreshLastDeployment]);

  const confirmDeployAndStart = useCallback(async () => {
    if (!pipelineId || pendingMode === 'unset') return;
    setDeployConfirmOpen(false);

    // Persist the (possibly-changed) folder choice BEFORE enqueueing
    // the deploy — the POST /deploy route reads `deploy_config` to
    // decide where outputs land, so the write must commit first.
    const nextFolderId = pendingMode === 'custom' ? pendingFolderId : null;
    const nextFolderPath = pendingMode === 'custom' ? pendingFolderPath : null;
    const changed =
      nextFolderId !== deployConfig.outputFolderId
      || nextFolderPath !== deployConfig.outputFolderPath
      || !deployConfig.chosen;
    if (changed) {
      await persistDeployConfig({
        outputFolderId: nextFolderId,
        outputFolderPath: nextFolderPath,
        chosen: true,
      });
    }
    setPendingMode('unset');
    setPendingFolderId(null);
    setPendingFolderPath(null);
    await runDeploy();
  }, [pipelineId, pendingMode, pendingFolderId, pendingFolderPath, deployConfig, persistDeployConfig]);

  const runDeploy = async () => {
    if (deployState.status === 'running' || !pipelineId) return;
    // Optimistic switch to running so the UI flips immediately —
    // the first SSE snapshot replaces these tasks with the server-
    // authoritative ones (which share the exact same id/label/kind
    // shape, so the rows hot-swap without a visual jump).
    const outputsToShip = outputs.filter(
      (o) => !o.hasError && selected.has(o.outputId),
    );
    // Fresh deploy → reset the idempotency guard for live patches.
    patchedOutputsRef.current = new Set();
    // Optimistic canvas update — every targeted output flips to
    // "Deploying…" the instant the user clicks. Without this, an
    // output's footer stays "Not yet deployed" until its specific
    // task transitions to `running` server-side, which can be many
    // seconds in (logic step + earlier outputs still building).
    // The SSE handler later transitions each one to "Deployed and
    // built" individually as the worker finishes them; the terminal-
    // status branch clears any lingering `running` flags for outputs
    // that never reached `done` (cancel / failure).
    for (const o of outputsToShip) {
      updateOutputData(o.outputId, { buildState: 'running' });
    }
    const startedAt = Date.now();
    setDeployState({
      status: 'running',
      startedAt,
      tasks: [
        { id: 'logic', label: 'Deploy pipeline logic', state: 'running' },
        ...outputsToShip.map<DeployTask>((o) => ({
          id: `output:${o.outputId}`,
          label: o.name,
          state: 'pending',
          outputKind: o.kind,
        })),
      ],
    });

    try {
      // Race prevention — flush the canvas's debounced spec save
      // BEFORE the POST so the worker reads a spec that matches
      // what's currently on screen. Without this, output ids added
      // within the 400ms autosave window are missing from BD and
      // the deploy endpoint rejects with `unknown_outputs`.
      await flushPendingSave();

      const idsToShip = outputsToShip.map((o) => o.outputId);
      const r = await fetch(`/api/pipelines/${pipelineId}/deploy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ selectedOutputIds: idsToShip }),
      });
      if (!r.ok) {
        const body = await r.text().catch(() => '');
        throw new Error(formatDeployStartError(r.status, body));
      }
      const j = (await r.json()) as { deploymentId: string };
      setDeploymentId(j.deploymentId);
    } catch (err: any) {
      // POST /deploy failed before the SSE could open, so the
      // server-driven "terminal status" branch never fires. Clear
      // every artifact we optimistically flipped to `buildState:
      // 'running'` above — otherwise their canvas footers stay
      // stuck on "Deploying…" forever even though the build never
      // started.
      for (const o of outputsToShip) {
        updateOutputData(o.outputId, { buildState: null });
      }
      setDeployState({
        status: 'cancelled',
        startedAt,
        finishedAt: Date.now(),
        tasks: [{
          id: 'logic',
          label: err?.message ?? 'Failed to start deploy',
          state: 'failed',
        }],
      });
    }
  };

  const cancelDeploy = async () => {
    if (!pipelineId || !deploymentId) return;
    // Optimistic flip — give the user immediate feedback. Without
    // this the button felt unresponsive while the SSE round-trip
    // landed (Redis publish + network + parse + state update was
    // sometimes 1-2s). The server-pushed snapshot still arrives and
    // will overwrite this if it carries newer info; the shape we
    // write here matches what the cancel route writes to the row.
    setDeployState((prev) => {
      if (prev.status !== 'running') return prev;
      return {
        status: 'cancelled',
        startedAt: prev.startedAt,
        finishedAt: Date.now(),
        tasks: prev.tasks.map((t) =>
          t.state === 'pending' || t.state === 'running'
            ? { ...t, state: 'failed' as const }
            : t,
        ),
      };
    });
    try {
      await fetch(
        `/api/pipelines/${pipelineId}/deployments/${deploymentId}/cancel`,
        { method: 'POST' },
      );
      void refreshLastDeployment();
    } catch {
      // Best-effort — the server's cancel is the source of truth.
      // The optimistic flip stays; user can click Close to dismiss.
    }
  };

  // Early return — running / cancelled / done show a single
  // "deployment status" view; idle shows the settings.
  if (deployState.status !== 'idle') {
    return (
      <DeployingView
        state={deployState}
        nowTick={nowTick}
        onCancel={cancelDeploy}
        onClose={() => {
          setDeployState({ status: 'idle' });
          setDeploymentId(null);
        }}
      />
    );
  }

  // Confirm step — between the user clicking "Deploy pipeline" and
  // the build actually starting. Lets them confirm / change the
  // output folder. The actual deploy fires from "Save and deploy"
  // inside this view, not from the settings view's button.
  if (deployConfirmOpen) {
    return (
      <>
        <DeployConfirmView
          targetCount={selectedCount}
          mode={pendingMode}
          folderPath={pendingFolderPath}
          onPickSameAsSource={handleSelectSameAsSource}
          onPickCustom={() => setFolderPickerOpen(true)}
          onConfirm={confirmDeployAndStart}
          onCancel={closeDeployConfirm}
        />
        {/* Picker is portalled to document.body so it escapes the
            rail panel's transformed envelope (which converts
            `position: fixed` into "fixed-to-ancestor"). At document
            level it overlays the whole canvas the way the rest of
            the workspace modals do. */}
        {folderPickerOpen && userId && typeof document !== 'undefined' && createPortal(
          <ProjectLocationPicker
            userId={userId}
            title="Select output folder"
            onSelect={handleFolderSelected}
            onClose={() => setFolderPickerOpen(false)}
          />,
          document.body,
        )}
      </>
    );
  }

  return (
    <>
    <aside className={styles.panel} aria-label="Deploy pipeline">
      <header className={styles.header}>
        <h2 className={styles.title}>Deploy this pipeline</h2>
        <p className={styles.subtitle}>
          Update pipeline logic and build target outputs.
        </p>
      </header>

      <div className={styles.lastDeploymentRow}>
        <span className={styles.lastDeploymentLabel}>Last deployment</span>
        <LastDeploymentChip deployment={lastDeployment} />
      </div>

      <div className={styles.tabBar}>
        <button
          type="button"
          className={`${styles.tab} ${activeTab === 'settings' ? styles.tabActive : ''}`}
          onClick={() => setActiveTab('settings')}
        >
          Deploy settings
        </button>
        <button
          type="button"
          className={`${styles.tab} ${activeTab === 'errors' ? styles.tabActive : ''} ${
            posture === 'error' ? styles.tabError : posture === 'warn' ? styles.tabWarn : ''
          }`}
          onClick={() => setActiveTab('errors')}
        >
          {posture === 'error' ? (
            <>
              {renderIconByName('error', 12, '#c23030')}
              <span>Errors</span>
              <span className={`${styles.tabBadge} ${styles.tabBadgeError}`}>{errorCount}</span>
            </>
          ) : posture === 'warn' ? (
            <>
              {renderIconByName('warning-sign', 12, '#b45309')}
              <span>Warnings</span>
              <span className={`${styles.tabBadge} ${styles.tabBadgeWarn}`}>{warningCount}</span>
            </>
          ) : (
            <>
              <span>Errors</span>
              <span className={styles.tabBadge}>0</span>
            </>
          )}
        </button>
      </div>

      <div className={styles.body}>
        {activeTab === 'settings' ? (
          <>
            <section className={styles.section}>
              <div className={styles.sectionHeader}>
                <span className={styles.sectionLabel}>Compute profile</span>
                <button type="button" className={styles.linkBtn}>Configure</button>
              </div>
              <div className={styles.profileCard}>
                <span className={styles.profileName}>Default</span>
                <span className={styles.profileChip}>Extra small</span>
              </div>
            </section>

            <section className={styles.section}>
              <span className={styles.sectionLabel}>Select outputs to build</span>
              <p className={styles.sectionHelper}>
                Deploying the pipeline will update logic for all outputs,
                but only the selected outputs will be built.
              </p>

              <div className={styles.tree}>
                {outputs.length === 0 ? (
                  <div className={styles.treeEmpty}>
                    No outputs on the canvas yet.
                  </div>
                ) : (
                  <>
                    <TreeRow
                      level={0}
                      hasChildren
                      label="All"
                      checked={allChecked}
                      indeterminate={someChecked}
                      onToggle={toggleAll}
                    />
                    <TreeRow
                      level={1}
                      hasChildren
                      label="Single jobs"
                      checked={allChecked}
                      indeterminate={someChecked}
                      onToggle={toggleAll}
                    />
                    {outputs.map((o) => (
                      <OutputLeaf
                        key={o.outputId}
                        output={o}
                        checked={!o.hasError && selected.has(o.outputId)}
                        disabled={o.hasError}
                        onToggle={() => toggleOne(o.outputId)}
                      />
                    ))}
                  </>
                )}
              </div>
            </section>
          </>
        ) : (
          <section className={styles.errorsTab}>
            {posture === 'clean' ? (
              <p className={styles.errorsEmpty}>
                No pipeline errors. The Pipeline errors tab in the
                bottom panel surfaces them as they appear.
              </p>
            ) : (
              <div className={styles.errorsList}>
                {posture === 'error' && (
                  <div className={styles.errorsCountRow}>
                    {renderIconByName('error', 14, '#c23030')}
                    <span>
                      <strong>{errorCount}</strong>{' '}
                      {errorCount === 1 ? 'error blocks' : 'errors block'} deploy
                    </span>
                  </div>
                )}
                {warningCount > 0 && (
                  <div className={styles.warningsCountRow}>
                    {renderIconByName('warning-sign', 14, '#b45309')}
                    <span>
                      <strong>{warningCount}</strong>{' '}
                      {warningCount === 1 ? 'warning' : 'warnings'} —
                      deploy will proceed, surfaces will reflect the change
                    </span>
                  </div>
                )}
                <p className={styles.errorsHint}>
                  Per-column details live in the Pipeline errors tab
                  of the bottom panel.
                </p>
              </div>
            )}
          </section>
        )}
      </div>

      <footer className={styles.footer}>
        <button
          type="button"
          className={styles.advancedToggle}
          onClick={() => setAdvancedOpen((v) => !v)}
          aria-expanded={advancedOpen}
        >
          <span>Advanced settings</span>
          {advancedOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
        {advancedOpen && (
          <div className={styles.advancedBody}>
            <span className={styles.placeholder}>Coming soon</span>
          </div>
        )}

        {/* Error banner stays persistent — it's a hard block, the
            user must resolve before deploying. The previous warn
            banner became a tooltip on the warn-flavoured Deploy
            button (see below) — non-blocking context shouldn't take
            permanent screen real estate. */}
        {posture === 'error' && (
          <div className={styles.errorBanner}>
            <span>
              Resolve the schema errors before deploying.{' '}
            </span>
            <button
              type="button"
              className={styles.errorBannerLink}
              onClick={() => setActiveTab('errors')}
            >
              View errors.
            </button>
          </div>
        )}

        <div className={styles.actionsRow}>
          <button type="button" className={styles.viewChangesBtn}>
            {renderIconByName('comparison', 13, '#374151')}
            <span>View changes</span>
          </button>
          {posture === 'error' ? (
            // Schema errors block deploy. Same label as the clean
            // state but visually muted — the user reads "this is
            // the deploy button, but it's locked" instantly.
            <button type="button" className={styles.deployBtnDisabled} disabled>
              {renderIconByName('build', 13, '#9ca3af')}
              <span>Deploy pipeline</span>
            </button>
          ) : posture === 'warn' ? (
            // Warn deploy — Foundry parity. Tooltip replaces the old
            // persistent banner: still surfaces "there are warnings"
            // context but only on hover, so the layout stays clean
            // and the button itself is the call-to-action.
            <Tooltip
              content="There are warnings associated with the deployment of this pipeline. Review them in the Errors tab."
              placement="top"
              maxWidth={280}
            >
              <button type="button" className={styles.deployBtnWarn} onClick={openDeployConfirm}>
                {renderIconByName('warning-sign', 13, '#fff')}
                <span>Save and deploy</span>
              </button>
            </Tooltip>
          ) : (
            <button type="button" className={styles.deployBtn} onClick={openDeployConfirm}>
              {renderIconByName('build', 13, '#fff')}
              <span>Deploy pipeline</span>
            </button>
          )}
        </div>
      </footer>
    </aside>
    </>
  );
}

interface TreeRowProps {
  level: number;
  hasChildren: boolean;
  label: string;
  checked: boolean;
  indeterminate?: boolean;
  onToggle: () => void;
}

function TreeRow({ level, hasChildren, label, checked, indeterminate, onToggle }: TreeRowProps) {
  return (
    <div className={styles.treeRow} style={{ paddingLeft: 6 + level * 16 }}>
      {hasChildren ? (
        <ChevronDown size={11} className={styles.treeChevron} />
      ) : (
        <span className={styles.treeChevronPlaceholder} />
      )}
      <input
        type="checkbox"
        className={styles.treeCheckbox}
        checked={checked}
        ref={(el) => { if (el) el.indeterminate = !!indeterminate && !checked; }}
        onChange={onToggle}
        aria-label={label}
      />
      <span className={styles.treeLabel}>{label}</span>
    </div>
  );
}

function OutputLeaf({
  output, checked, onToggle, disabled,
}: {
  output: PipelineOutputSummary;
  checked: boolean;
  onToggle: () => void;
  disabled?: boolean;
}) {
  const glyph = KIND_GLYPH[output.kind];
  // Deployed outputs render a green tick-circle ahead of the kind
  // icon — same visual the canvas node + DeployingView use, so the
  // "this is built" signal is consistent across surfaces.
  const isDeployed = output.status === 'deployed' || !!output.deployedAt;
  return (
    <div
      className={`${styles.treeRow} ${disabled ? styles.treeRowDisabled : ''}`}
      style={{ paddingLeft: 6 + 2 * 16 }}
      title={
        disabled
          ? 'This output has errors that block deploy. Fix or normalise it first.'
          : isDeployed
            ? `Built ${formatRelative(output.deployedAt)}`
            : undefined
      }
    >
      <span className={styles.treeChevronPlaceholder} />
      <input
        type="checkbox"
        className={styles.treeCheckbox}
        checked={checked}
        disabled={disabled}
        onChange={onToggle}
        aria-label={output.name}
      />
      <input
        type="radio"
        className={styles.treeRadio}
        checked={false}
        disabled={disabled}
        onChange={() => { /* informational — primary-build picker is forthcoming */ }}
        aria-label={`Promote ${output.name} to primary build`}
      />
      {isDeployed && (
        <Tooltip content="Deployed and built" placement="top">
          <span className={styles.leafDeployedBadge} aria-label="Deployed">
            {renderIconByName('tick-circle', 12, '#2D8659')}
          </span>
        </Tooltip>
      )}
      <span className={styles.leafIcon}>
        {renderIconByName(glyph.icon, 13, glyph.color)}
      </span>
      <span className={styles.treeLabel} title={output.name}>
        {output.name}
      </span>
    </div>
  );
}

// ── Last deployment chip ──────────────────────────────────────────
// Replaces the hardcoded "None" pill. Colour + label derive from the
// most-recent deployed_pipelines row for this pipeline; absent rows
// stay neutral ("None"), terminal rows pick up status-tinted styling
// so the eye finds the deploy state at a glance.

function LastDeploymentChip({ deployment }: { deployment: LastDeployment | null }) {
  if (!deployment) {
    return <span className={styles.lastDeploymentChip}>None</span>;
  }
  const when = deployment.finishedAt ?? deployment.createdAt;
  const label = formatDeployTimestamp(when);
  switch (deployment.status) {
    case 'success':
      return (
        <span className={styles.lastDeploymentRowChips}>
          <span className={`${styles.lastDeploymentChip} ${styles.lastDeploymentChipSuccess}`}>
            Succeeded
          </span>
          <span className={styles.lastDeploymentWhen}>{label}</span>
        </span>
      );
    case 'failed':
      return (
        <span className={styles.lastDeploymentRowChips}>
          <span className={`${styles.lastDeploymentChip} ${styles.lastDeploymentChipFailed}`}>
            Failed
          </span>
          <span className={styles.lastDeploymentWhen}>{label}</span>
        </span>
      );
    case 'cancelled':
      return (
        <span className={styles.lastDeploymentRowChips}>
          <span className={`${styles.lastDeploymentChip} ${styles.lastDeploymentChipCancelled}`}>
            Cancelled
          </span>
          <span className={styles.lastDeploymentWhen}>{label}</span>
        </span>
      );
    case 'running':
    case 'pending':
    default:
      return (
        <span className={styles.lastDeploymentRowChips}>
          <span className={`${styles.lastDeploymentChip} ${styles.lastDeploymentChipRunning}`}>
            {deployment.status === 'running' ? 'Running' : 'Queued'}
          </span>
          <span className={styles.lastDeploymentWhen}>{label}</span>
        </span>
      );
  }
}

function formatDeployTimestamp(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit', hour12: true,
  });
}

// ── Output folder chip ────────────────────────────────────────────
// Reads cleanly in three states:
//   • Default (no override)   → "Same folder as source datasets"
//   • Override valid          → "/My Project/Pipeline outputs" + reset btn
//   • Override but missing    → amber "Folder not found — outputs land
//                                in project root" + reset btn
function OutputFolderChip({
  folderId, folderPath, missing, onReset,
}: {
  folderId: string | null;
  folderPath: string | null;
  missing: boolean;
  onReset: () => void;
}) {
  if (!folderId) {
    return (
      <div className={styles.outputFolderRow}>
        <span className={styles.outputFolderIcon}>
          {renderIconByName('folder-close', 13, '#5c7080')}
        </span>
        <span className={styles.outputFolderLabel}>Same folder as source datasets</span>
      </div>
    );
  }
  if (missing) {
    return (
      <div className={`${styles.outputFolderRow} ${styles.outputFolderRowMissing}`}>
        <span className={styles.outputFolderIcon}>
          {renderIconByName('warning-sign', 13, '#b45309')}
        </span>
        <Tooltip
          content="The picked folder no longer exists. Outputs will land at the project root."
          placement="top"
          maxWidth={260}
        >
          <span className={styles.outputFolderLabel}>
            Folder not found — falling back to project root
          </span>
        </Tooltip>
        <button type="button" className={styles.outputFolderReset} onClick={onReset}>
          Reset
        </button>
      </div>
    );
  }
  return (
    <div className={styles.outputFolderRow}>
      <span className={styles.outputFolderIcon}>
        {renderIconByName('folder-close', 13, '#5c7080')}
      </span>
      <span className={styles.outputFolderLabel} title={folderPath ?? undefined}>
        {folderPath ?? '/'}
      </span>
      <button type="button" className={styles.outputFolderReset} onClick={onReset}>
        Reset
      </button>
    </div>
  );
}

function joinPath(parent: string, name: string): string {
  if (!parent || parent === '/') return `/${name}`;
  return `${parent}/${name}`;
}

// ── Error message formatting ──────────────────────────────────────
// /deploy returns JSON like `{ error: 'unknown_outputs', missing: [..] }`
// — surfacing the raw body in the DeployingView's failed-task label
// gives the user an unparseable wall of JSON. This converts the
// known error codes into a single human sentence + falls back to
// the raw body otherwise.
function formatDeployStartError(status: number, body: string): string {
  let parsed: { error?: string; missing?: string[]; message?: string } | null = null;
  try { parsed = JSON.parse(body); } catch { /* not JSON */ }
  if (!parsed) return body || `HTTP ${status}`;
  switch (parsed.error) {
    case 'unknown_outputs': {
      const n = parsed.missing?.length ?? 0;
      return `Pipeline canvas is ahead of the saved spec (${n} output${n === 1 ? '' : 's'} not yet persisted). Wait a moment and try again.`;
    }
    case 'no_outputs_selected':
      return 'Pick at least one output to build.';
    case 'not_in_workspace':
    case 'not_found':
      return 'Pipeline is no longer accessible. Refresh the page.';
    case 'enqueue_failed':
      return parsed.message
        ? `Couldn't queue the deploy: ${parsed.message}`
        : `Couldn't queue the deploy. Retry in a moment.`;
    default:
      return parsed.message ?? parsed.error ?? body ?? `HTTP ${status}`;
  }
}

function formatRelative(iso: string | null): string {
  if (!iso) return 'just now';
  const diff = Date.now() - new Date(iso).getTime();
  const s = Math.max(0, Math.floor(diff / 1000));
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return formatDeployTimestamp(iso);
}

// ── Deploying view ────────────────────────────────────────────────
// Single-screen replacement for the settings form when a deploy is
// in flight (or just finished). Title flips per task being worked,
// Duration ticks live, tasks render with checkmark / spinner / dot.

interface DeployingViewProps {
  state: Exclude<DeployState, { status: 'idle' }>;
  nowTick: number;
  onCancel: () => void;
  onClose: () => void;
}

function DeployingView({ state, nowTick, onCancel, onClose }: DeployingViewProps) {
  const isRunning = state.status === 'running';
  const isDone = state.status === 'done';
  const isCancelled = state.status === 'cancelled';

  const totalTasks = state.tasks.length;
  const runningIndex = state.tasks.findIndex((t) => t.state === 'running');
  // Header label: "Running task 1/2" while in flight, "Deployment
  // complete" / "Deployment cancelled" once settled.
  const headerLabel = isRunning && runningIndex >= 0
    ? `Running task ${runningIndex + 1}/${totalTasks}`
    : isDone
      ? 'Deployment complete'
      : 'Deployment cancelled';

  // Duration: live while running, frozen at finishedAt otherwise.
  const elapsed = (isRunning ? nowTick : (state as { finishedAt: number }).finishedAt) - state.startedAt;
  const durationLabel = formatDuration(elapsed);

  return (
    <aside className={styles.panel} aria-label="Deploying pipeline">
      <header className={styles.deployingHeader}>
        {isRunning ? (
          <Loader2 size={15} className={styles.deployingSpinner} />
        ) : isDone ? (
          <Check size={15} className={styles.deployingDone} />
        ) : (
          renderIconByName('error', 15, '#c23030')
        )}
        <span>{headerLabel}</span>
      </header>

      <div className={styles.deployingMeta}>
        <div className={styles.deployingMetaRow}>
          <span className={styles.deployingMetaLabel}>Start time</span>
          <span className={styles.deployingMetaValue}>
            {formatStartTime(state.startedAt)}
          </span>
        </div>
        <div className={styles.deployingMetaRow}>
          <span className={styles.deployingMetaLabel}>Duration</span>
          <span className={styles.deployingMetaValue}>{durationLabel}</span>
        </div>
      </div>

      <section className={styles.deployingTasks}>
        <h3 className={styles.deployingTasksTitle}>Deployment tasks</h3>
        <ul className={styles.deployingTaskList}>
          {state.tasks.map((t) => {
            const glyph = t.outputKind ? KIND_GLYPH[t.outputKind] : null;
            const isOutput = !!t.outputKind;
            return (
              <li key={t.id} className={styles.deployingTaskRow}>
                <TaskBullet state={t.state} isOutput={isOutput} />
                {glyph && (
                  <span className={styles.deployingTaskKindIcon}>
                    {renderIconByName(glyph.icon, 12, glyph.color)}
                  </span>
                )}
                <span className={styles.deployingTaskLabel}>{t.label}</span>
              </li>
            );
          })}
        </ul>
      </section>

      <div className={styles.deployingActions}>
        {isRunning ? (
          <button type="button" className={styles.cancelDeployBtn} onClick={onCancel}>
            Cancel deployment
          </button>
        ) : (
          <button type="button" className={styles.cancelDeployBtn} onClick={onClose}>
            Close
          </button>
        )}
        <button type="button" className={styles.historyBtn}>
          View deployment history
        </button>
      </div>
    </aside>
  );
}

// ── Confirm view ──────────────────────────────────────────────────
// Replaces the settings view between "click Deploy" and "build
// starts". Mirrors the data-connection wizard pattern: the output
// location is a deliberate step inside the deploy flow, not a
// background setting the user might forget. Cancel returns to
// settings, Save and deploy commits the folder choice + enqueues.

interface DeployConfirmViewProps {
  targetCount: number;
  mode: FolderMode;
  folderPath: string | null;
  onPickSameAsSource: () => void;
  onPickCustom: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}

function DeployConfirmView({
  targetCount, mode, folderPath,
  onPickSameAsSource, onPickCustom, onConfirm, onCancel,
}: DeployConfirmViewProps) {
  const canDeploy = mode !== 'unset';
  return (
    <aside className={styles.panel} aria-label="Confirm deploy">
      <header className={styles.header}>
        <h2 className={styles.title}>Save and deploy</h2>
        <p className={styles.subtitle}>
          Pick where the produced{' '}
          {targetCount === 1 ? 'output' : `${targetCount} outputs`} should
          land in your Files tree. The build starts as soon as you confirm.
        </p>
      </header>

      <div className={styles.body}>
        <section className={styles.section}>
          <span className={styles.sectionLabel}>Output location</span>

          <OptionCard
            selected={mode === 'sameAsSource'}
            icon={renderIconByName('folder-open', 16, '#E8A838')}
            title="Same folder as source datasets"
            description="Each output lands next to the dataset it was derived from."
            onClick={onPickSameAsSource}
          />

          <OptionCard
            selected={mode === 'custom'}
            icon={renderIconByName('folder-open', 16, '#E8A838')}
            title="Custom folder"
            description={
              mode === 'custom' && folderPath
                ? folderPath
                : 'Gather all outputs in one place. Pick from your Files tree.'
            }
            actionLabel={mode === 'custom' ? 'Change' : 'Browse…'}
            onClick={onPickCustom}
          />
        </section>
      </div>

      <footer className={styles.footer}>
        <div className={styles.actionsRow}>
          <button type="button" className={styles.viewChangesBtn} onClick={onCancel}>
            Cancel
          </button>
          {canDeploy ? (
            <button type="button" className={styles.deployBtn} onClick={onConfirm}>
              {renderIconByName('build', 13, '#fff')}
              <span>Save and deploy</span>
            </button>
          ) : (
            <Tooltip
              content="Choose an output location before deploying"
              placement="top"
            >
              <button type="button" className={styles.deployBtnDisabled} disabled>
                {renderIconByName('build', 13, '#9ca3af')}
                <span>Save and deploy</span>
              </button>
            </Tooltip>
          )}
        </div>
      </footer>
    </aside>
  );
}

// ── Option card ──────────────────────────────────────────────────
// Two-line selectable row used by the confirm view. Composes a radio
// dot + icon + title/description + optional trailing action chip.
// Clicking anywhere on the card selects (or, for the custom variant,
// opens the picker). Keeps every choice visible and clickable so the
// user never has to hunt for the picker behind a chevron.

function OptionCard({
  selected, icon, title, description, actionLabel, onClick,
}: {
  selected: boolean;
  icon: React.ReactNode;
  title: string;
  description: string;
  actionLabel?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`${styles.optionCard} ${selected ? styles.optionCardSelected : ''}`}
    >
      <span className={selected ? styles.optionRadioOn : styles.optionRadioOff} aria-hidden />
      <span className={styles.optionIcon}>{icon}</span>
      <span className={styles.optionBody}>
        <span className={styles.optionTitle}>{title}</span>
        <span
          className={styles.optionDescription}
          title={description.length > 60 ? description : undefined}
        >
          {description}
        </span>
      </span>
      {actionLabel && (
        <span className={selected ? styles.optionActionSelected : styles.optionAction}>
          {actionLabel}
        </span>
      )}
    </button>
  );
}

function TaskBullet({
  state, isOutput,
}: { state: DeployTask['state']; isOutput?: boolean }) {
  if (state === 'done') {
    return <Check size={13} className={styles.taskBulletDone} />;
  }
  if (state === 'running') {
    return <Loader2 size={13} className={styles.taskBulletRunning} />;
  }
  if (state === 'failed') {
    return <span className={styles.taskBulletFailed}>{renderIconByName('error', 13, '#c23030')}</span>;
  }
  // pending — output rows already carry their kind icon next to the
  // label, so a grey dot here just adds visual noise. Render a sized
  // transparent placeholder so the bullet column stays aligned with
  // the other rows; the icon "wakes up" the moment the worker flips
  // the task to running / done / failed.
  if (isOutput) {
    return <span className={styles.taskBulletPlaceholder} aria-hidden />;
  }
  return <span className={styles.taskBulletPending} />;
}

function formatStartTime(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit', hour12: true,
  });
}

function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rs = s % 60;
  return `${m}m ${rs}s`;
}
