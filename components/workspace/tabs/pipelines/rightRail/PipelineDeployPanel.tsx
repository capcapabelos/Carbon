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
import { ChevronDown, ChevronRight, Loader2, Check, Wrench, ShieldAlert, AlertTriangle } from 'lucide-react';
import { renderIconByName } from '../../modelmanager/objecttype/IconColorPicker';
import Tooltip from '@/components/ui/Tooltip';
import {
  useFlushPendingSave,
  useOutputDataUpdater,
  usePipelineId,
  usePipelineOutputs,
  useSelectedOutput,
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
  /** Worker stamps one of these on the output row once materialise
   *  commits — `producedDatasetId` for `outputKind='dataset'`,
   *  `producedObjectTypeId` for `outputKind='object_type'`. The
   *  panel reads whichever is present from each SSE snapshot and
   *  patches the canvas node live so the artifact flips to
   *  "Deployed and built" without a reload. */
  producedDatasetId?: string;
  producedObjectTypeId?: string;
  /** Row counts the write strategy produced. Set on `done` tasks
   *  only — the panel renders these as compact chips so the user
   *  can read the row breakdown ("written · skipped · preserved")
   *  without diving into worker logs. */
  writeResult?: {
    rowsWritten: number;
    rowsSkipped: number;
    rowsPreserved: number;
  };
  /** Mode the strategy actually ran. Captured for the panel to
   *  label the chips ("23 skipped — append_new dropped PK
   *  collisions") and for telemetry parity with the structured
   *  worker log line. */
  writeMode?: string;
  /** Machine-readable `WriteModeConfigError` code (e.g.
   *  `'missing_primary_keys'`, `'pk_column_not_in_projection'`,
   *  `'primary_key_column_changed'`). When present, the panel
   *  renders an actionable "Fix in popover" CTA on the failed task
   *  instead of the generic infrastructure-error treatment. */
  errorCode?: string;
  /** PK columns implicated by the config error. Passed to the
   *  popover so it can highlight them when the user clicks the
   *  CTA — "this is the column to re-pick". */
  errorColumns?: string[];
  /** Set when a 'fail'-behavior data expectation didn't hold — the
   *  build for this output rolled back (no rows committed). Drives the
   *  actionable "Expectation failed" chip (CTA → the output's Configure
   *  expectations). Paired with `errorCode === 'expectation_failed'`. */
  expectationFailure?: {
    expectationId: string;
    type: string;
    reason: string;
    columns?: string[];
  };
  /** Set on `done` outputs that passed their 'fail' expectations but
   *  tripped one or more 'warn'-behavior ones — the build succeeded,
   *  surfaced as caution chips. */
  expectationWarnings?: Array<{
    id: string;
    type: string;
    reason: string;
    columns?: string[];
  }>;
  /** Set when materialise succeeded but the spec-patch step (RMW the
   *  pipeline's JSONB to stamp `producedXId` / `status='deployed'`
   *  fields) failed terminally. The artifact exists on the server,
   *  but the canvas's local node `data` is stale — we render an
   *  amber "Reload" chip so the user knows to refresh rather than
   *  re-deploy. */
  specPatchFailed?: boolean;
}

interface LastDeployment {
  id: string;
  status: 'pending' | 'running' | 'success' | 'failed' | 'cancelled';
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  errorMessage: string | null;
}


type DeployState =
  | { status: 'idle' }
  | { status: 'running'; startedAt: number; tasks: DeployTask[] }
  | { status: 'cancelled'; startedAt: number; finishedAt: number; tasks: DeployTask[] }
  | { status: 'done';      startedAt: number; finishedAt: number; tasks: DeployTask[] };

interface KindGlyph { icon: string; color: string; }

const KIND_GLYPH: Record<PipelineOutputKind, KindGlyph> = {
  dataset:     { icon: 'th-add',   color: '#2D8659' },
  object_type: { icon: 'cube-add', color: '#E07B39' },
};

export function PipelineDeployPanel(_props: RailPanelProps) {
  const outputs = usePipelineOutputs();
  // `setSelectedId` drives the rail's master navigation — when a
  // failed task's config-error CTA fires, we land on that output's
  // detail view so the user can re-pick PKs / re-pick write mode in
  // the popover. Reading from the canvas context (not threading a
  // prop down) keeps the deploy panel self-contained.
  const { setSelectedId: navigateToOutput } = useSelectedOutput();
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
  const updateOutputData = useOutputDataUpdater();
  const flushPendingSave = useFlushPendingSave();
  const [deployState, setDeployState] = useState<DeployState>({ status: 'idle' });
  const [deploymentId, setDeploymentId] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(Date.now());
  const [lastDeployment, setLastDeployment] = useState<LastDeployment | null>(null);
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
              producedObjectTypeId: t.producedObjectTypeId ?? null,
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

    // Two distinct failure paths, surfaced separately so the user
    // knows whether to fix their connection / RLS (flush failed) or
    // retry the deploy (POST failed). Conflating them under one
    // catch made the panel show "Failed to start deploy" even when
    // the actual issue was the autosave never landing.
    let failureLabel: string | null = null;
    try {
      // Race prevention — flush the canvas's debounced spec save
      // BEFORE the POST so the worker reads a spec that matches
      // what's currently on screen. Without this, output ids added
      // within the 400ms autosave window are missing from BD and
      // the deploy endpoint rejects with `unknown_outputs`.
      try {
        await flushPendingSave();
      } catch (saveErr: unknown) {
        const detail = saveErr instanceof Error ? saveErr.message : String(saveErr);
        throw new Error(
          `Couldn't save your canvas changes before deploy: ${detail}. ` +
          `Check your connection and retry.`,
        );
      }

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
    } catch (err: unknown) {
      failureLabel = err instanceof Error ? err.message : 'Failed to start deploy';
    }

    if (failureLabel) {
      // POST /deploy (or the pre-flight flush) failed before the SSE
      // could open, so the server-driven "terminal status" branch
      // never fires. Clear every artifact we optimistically flipped
      // to `buildState: 'running'` above — otherwise their canvas
      // footers stay stuck on "Deploying…" forever even though the
      // build never started.
      for (const o of outputsToShip) {
        updateOutputData(o.outputId, { buildState: null });
      }
      setDeployState({
        status: 'cancelled',
        startedAt,
        finishedAt: Date.now(),
        tasks: [{
          id: 'logic',
          label: failureLabel,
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
        onNavigateToOutput={navigateToOutput}
      />
    );
  }


  return (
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
              <button type="button" className={styles.deployBtnWarn} onClick={runDeploy}>
                {renderIconByName('warning-sign', 13, '#fff')}
                <span>Save and deploy</span>
              </button>
            </Tooltip>
          ) : (
            <button type="button" className={styles.deployBtn} onClick={runDeploy}>
              {renderIconByName('build', 13, '#fff')}
              <span>Deploy pipeline</span>
            </button>
          )}
        </div>
      </footer>
    </aside>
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
  // Object-type outputs honour the user-picked icon + colour from
  // the detail view. Falls back to the kind's family glyph for
  // dataset outputs and for object_type outputs the user hasn't
  // customised yet.
  const customIcon  = output.kind === 'object_type' ? output.iconName  : null;
  const customColor = output.kind === 'object_type' ? output.iconColor : null;
  const effectiveIcon  = customIcon  ?? glyph.icon;
  const effectiveColor = customColor ?? glyph.color;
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
        {renderIconByName(effectiveIcon, 13, effectiveColor)}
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
  /** Invoked when the user clicks a config-error CTA chip on a failed
   *  task — navigates the rail to that output's detail view so they
   *  can re-pick PKs / re-pick the write mode. */
  onNavigateToOutput: (outputId: string) => void;
}

function DeployingView({ state, nowTick, onCancel, onClose, onNavigateToOutput }: DeployingViewProps) {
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
                {t.state === 'done' && t.writeResult && (
                  <WriteResultChips
                    writeResult={t.writeResult}
                    writeMode={t.writeMode}
                  />
                )}
                {t.state === 'done' && t.specPatchFailed && (
                  <SpecPatchFailedChip />
                )}
                {t.state === 'done' && t.expectationWarnings && t.expectationWarnings.length > 0 && (
                  <ExpectationWarningChip
                    warnings={t.expectationWarnings}
                    onClick={() => {
                      const outputId = extractOutputIdFromTaskId(t.id);
                      if (outputId) onNavigateToOutput(outputId);
                    }}
                  />
                )}
                {t.state === 'failed' && t.errorCode === 'expectation_failed' && t.expectationFailure && (
                  <ExpectationFailChip
                    failure={t.expectationFailure}
                    onClick={() => {
                      const outputId = extractOutputIdFromTaskId(t.id);
                      if (outputId) onNavigateToOutput(outputId);
                    }}
                  />
                )}
                {t.state === 'failed' && t.errorCode && t.errorCode !== 'expectation_failed' && (
                  <ConfigErrorChip
                    code={t.errorCode}
                    columns={t.errorColumns ?? []}
                    onClick={() => {
                      const outputId = extractOutputIdFromTaskId(t.id);
                      if (outputId) onNavigateToOutput(outputId);
                    }}
                  />
                )}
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

// ── Telemetry chips (done tasks) ─────────────────────────────────
// Surfaces the WriteResult counters the worker stamped on the task.
// Each chip renders only when its value > 0 so a "wrote 1k rows but
// nothing skipped" deploy stays clean (just one chip), and the
// chip-row collapses to zero width when the strategy reports all
// zeros (rare — happens on no-op deploys).

function WriteResultChips({
  writeResult, writeMode,
}: { writeResult: NonNullable<DeployTask['writeResult']>; writeMode?: string }) {
  const { rowsWritten, rowsSkipped, rowsPreserved } = writeResult;
  if (rowsWritten === 0 && rowsSkipped === 0 && rowsPreserved === 0) return null;
  // Mode label shows up in tooltips so the user can correlate
  // "23 skipped" with "ah right, append_new dropped PK collisions".
  const modeLabel = writeMode ? ` (${writeMode})` : '';
  return (
    <span className={styles.taskChips}>
      {rowsWritten > 0 && (
        <Tooltip content={`${rowsWritten.toLocaleString()} rows written${modeLabel}`} placement="top">
          <span className={`${styles.taskChip} ${styles.taskChipWritten}`}>
            {formatCount(rowsWritten)}
          </span>
        </Tooltip>
      )}
      {rowsSkipped > 0 && (
        <Tooltip content={`${rowsSkipped.toLocaleString()} rows skipped${modeLabel}`} placement="top">
          <span className={`${styles.taskChip} ${styles.taskChipSkipped}`}>
            {formatCount(rowsSkipped)} skipped
          </span>
        </Tooltip>
      )}
      {rowsPreserved > 0 && (
        <Tooltip content={`${rowsPreserved.toLocaleString()} rows preserved${modeLabel}`} placement="top">
          <span className={`${styles.taskChip} ${styles.taskChipPreserved}`}>
            {formatCount(rowsPreserved)} preserved
          </span>
        </Tooltip>
      )}
    </span>
  );
}

// ── Config error chip (failed tasks with WriteModeConfigError) ───
// Renders an amber actionable chip instead of the generic red error
// treatment when the failure is the user's config (missing PK,
// PK column missing from projection, PK changed mid-flight). Click
// jumps the rail to that output's detail view so the user can fix
// the popover settings without hunting through the canvas.

function ConfigErrorChip({
  code, columns, onClick,
}: { code: string; columns: string[]; onClick: () => void }) {
  const label = CONFIG_ERROR_LABEL[code] ?? 'Fix configuration';
  const tooltip = columns.length > 0
    ? `${label} — affected: ${columns.map((c) => `"${c}"`).join(', ')}. Click to open the output's settings.`
    : `${label}. Click to open the output's settings.`;
  return (
    <Tooltip content={tooltip} placement="top" maxWidth={320}>
      <button
        type="button"
        className={styles.taskChipConfigError}
        onClick={onClick}
        aria-label={label}
      >
        <Wrench size={11} />
        <span>{label}</span>
      </button>
    </Tooltip>
  );
}

/** Human labels for each `WriteModeConfigErrorCode`. Keys match the
 *  union in `lib/workers/pipelines/dataset-write-strategies/errors.ts`.
 *  Unknown codes fall through to the chip's default fallback so
 *  forward-compat doesn't break the panel. */
const CONFIG_ERROR_LABEL: Record<string, string> = {
  missing_primary_keys:         'Pick a primary key',
  pk_column_not_in_projection:  'Primary key column missing',
  primary_key_column_changed:   'Primary key changed',
  missing_warehouse_location:   'Select a Warehouse location',
};

// ── Expectation chips (data-expectation enforcement results) ──────
// `ExpectationFailChip` — a 'fail'-behavior expectation blocked the
// build (the output rolled back, no rows committed). Red + actionable:
// click jumps the rail to the output so the user can open Configure
// expectations and adjust the check (or fix the upstream data).
// `ExpectationWarningChip` — one or more 'warn'-behavior expectations
// tripped but the build shipped; amber, click navigates to review.

/** User-facing labels per expectation type — keys match
 *  `ExpectationType` in `lib/pipelines/dataExpectations.ts`. */
const EXPECTATION_LABEL: Record<string, string> = {
  primary_key:                     'Primary key',
  row_level:                       'Row-level',
  row_count:                       'Row count',
  value_is_not_null:               'Value is not null',
  floats_and_doubles_are_not_nan:  'Floats and Doubles are not NaN',
  value_is_one_of:                 'Value is one of',
};

function expectationTypeLabel(type: string): string {
  return EXPECTATION_LABEL[type] ?? 'Expectation';
}

function ExpectationFailChip({
  failure, onClick,
}: { failure: NonNullable<DeployTask['expectationFailure']>; onClick: () => void }) {
  const tooltip =
    `${expectationTypeLabel(failure.type)} expectation failed — ${failure.reason} ` +
    `Click to open the output's settings.`;
  return (
    <Tooltip content={tooltip} placement="top" maxWidth={340}>
      <button
        type="button"
        className={styles.taskChipExpectFail}
        onClick={onClick}
        aria-label="Expectation failed"
      >
        <ShieldAlert size={11} />
        <span>Expectation failed</span>
      </button>
    </Tooltip>
  );
}

function ExpectationWarningChip({
  warnings, onClick,
}: { warnings: NonNullable<DeployTask['expectationWarnings']>; onClick: () => void }) {
  const n = warnings.length;
  const lines = warnings
    .map((w) => `• ${expectationTypeLabel(w.type)}: ${w.reason}`)
    .join('\n');
  const tooltip =
    `${n} expectation warning${n === 1 ? '' : 's'} — built anyway.\n${lines}\n` +
    `Click to open the output's settings.`;
  return (
    <Tooltip content={tooltip} placement="top" maxWidth={340}>
      <button
        type="button"
        className={styles.taskChipWarning}
        onClick={onClick}
        aria-label={`${n} expectation warning${n === 1 ? '' : 's'}`}
      >
        <AlertTriangle size={11} />
        <span>{n} warning{n === 1 ? '' : 's'}</span>
      </button>
    </Tooltip>
  );
}

// ── Spec-patch failed chip (done tasks where worker couldn't stamp
//    the canvas spec post-deploy) ─────────────────────────────────
// The artifact exists on the server (materialise committed) but the
// canvas node's `data.producedXId` / `status='deployed'` fields are
// stale. The user just needs to reload — re-deploying would create a
// duplicate. Amber + warning glyph, no click target (the action is
// "refresh"; we don't trigger a hard reload from inside the panel).

function SpecPatchFailedChip() {
  return (
    <Tooltip
      content="Deployed successfully, but the canvas couldn't refresh. Reload the page to see the new state."
      placement="top"
      maxWidth={320}
    >
      <span
        className={`${styles.taskChip} ${styles.taskChipSkipped}`}
        aria-label="Canvas out of sync"
      >
        Reload to see state
      </span>
    </Tooltip>
  );
}

/** Compact number formatter — `1234` → `"1.2k"`, `1500000` → `"1.5M"`.
 *  Below 1000 stays as-is so the chip doesn't say "0.9k" for 900. */
function formatCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, '')}k`;
  return `${(n / 1_000_000).toFixed(n < 10_000_000 ? 1 : 0).replace(/\.0$/, '')}M`;
}

/** `"output:abc123"` → `"abc123"`. Returns null for non-output task
 *  ids (e.g. the leading `logic` row). */
function extractOutputIdFromTaskId(taskId: string): string | null {
  const prefix = 'output:';
  return taskId.startsWith(prefix) ? taskId.slice(prefix.length) : null;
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
