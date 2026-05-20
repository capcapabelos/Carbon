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

import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Loader2, Check } from 'lucide-react';
import { renderIconByName } from '../../modelmanager/objecttype/IconColorPicker';
import {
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
  /** Optional progress for tasks that fan out across targets — e.g.
   *  "Building outputs (3/12)". When absent the row is a flat one-
   *  shot step. */
  progress?: { current: number; total: number };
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
  const [deployState, setDeployState] = useState<DeployState>({ status: 'idle' });
  const [deploymentId, setDeploymentId] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(Date.now());

  // Live duration tick — only while running.
  useEffect(() => {
    if (deployState.status !== 'running') return;
    const id = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [deployState.status]);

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
        if (payload.status === 'running' || payload.status === 'pending') {
          setDeployState({ status: 'running', startedAt, tasks: payload.tasks });
        } else if (payload.status === 'success') {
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
      } catch { /* ignore malformed */ }
    });
    es.addEventListener('error', () => {
      // Browser auto-reconnects unless we close — the SSE endpoint
      // closes its own side on terminal status, after which `error`
      // fires here. Close to stop the reconnect loop.
      es.close();
    });
    return () => { es.close(); };
  }, [pipelineId, deploymentId]);

  const startDeploy = async () => {
    if (deployState.status === 'running' || !pipelineId) return;
    // Optimistic switch to running so the UI flips immediately —
    // the first SSE snapshot will replace these tasks with the
    // server-authoritative ones.
    const targets = selectedCount;
    const startedAt = Date.now();
    setDeployState({
      status: 'running',
      startedAt,
      tasks: [
        { id: 'logic', label: `Deploying logic for ${targets} target${targets === 1 ? '' : 's'}`, state: 'running' },
        { id: 'build', label: 'Building outputs', state: 'pending', progress: { current: 0, total: targets } },
      ],
    });

    try {
      const idsToShip = outputs
        .filter((o) => !o.hasError && selected.has(o.outputId))
        .map((o) => o.outputId);
      const r = await fetch(`/api/pipelines/${pipelineId}/deploy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ selectedOutputIds: idsToShip }),
      });
      if (!r.ok) {
        const body = await r.text().catch(() => '');
        throw new Error(body || `HTTP ${r.status}`);
      }
      const j = (await r.json()) as { deploymentId: string };
      setDeploymentId(j.deploymentId);
    } catch (err: any) {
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
    try {
      await fetch(
        `/api/pipelines/${pipelineId}/deployments/${deploymentId}/cancel`,
        { method: 'POST' },
      );
      // SSE will push the cancelled snapshot; no local optimistic
      // flip needed (avoids fighting the server's version).
    } catch {
      // Best-effort — the server's cancel is the source of truth.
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
        <span className={styles.lastDeploymentChip}>None</span>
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

        {/* Banner — Foundry parity. Sits between the advanced
            toggle and the action buttons; arrow points to the
            deploy CTA so the user knows it's still actionable. */}
        {posture === 'warn' && (
          <div className={styles.warnBanner}>
            <span>
              There are warnings associated with the deployment of this pipeline.{' '}
            </span>
            <button
              type="button"
              className={styles.warnBannerLink}
              onClick={() => setActiveTab('errors')}
            >
              View warnings.
            </button>
            <span className={styles.warnBannerArrow} />
          </div>
        )}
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
            <button type="button" className={styles.deployBtnWarn} onClick={startDeploy}>
              {renderIconByName('warning-sign', 13, '#fff')}
              <span>Save and deploy</span>
            </button>
          ) : (
            <button type="button" className={styles.deployBtn} onClick={startDeploy}>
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
  return (
    <div
      className={`${styles.treeRow} ${disabled ? styles.treeRowDisabled : ''}`}
      style={{ paddingLeft: 6 + 2 * 16 }}
      title={disabled ? 'This output has errors that block deploy. Fix or normalise it first.' : undefined}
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
      <span className={styles.leafIcon}>
        {renderIconByName(glyph.icon, 13, glyph.color)}
      </span>
      <span className={styles.treeLabel} title={output.name}>
        {output.name}
      </span>
    </div>
  );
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
          {state.tasks.map((t) => (
            <li key={t.id} className={styles.deployingTaskRow}>
              <TaskBullet state={t.state} />
              <span className={styles.deployingTaskLabel}>
                {t.label}
                {t.progress && t.state !== 'pending' && (
                  <> ({t.progress.current}/{t.progress.total})</>
                )}
              </span>
              {t.id === 'build' && t.state !== 'pending' && (
                <button type="button" className={styles.deployingTaskLink}>
                  Build report
                </button>
              )}
            </li>
          ))}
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

function TaskBullet({ state }: { state: DeployTask['state'] }) {
  if (state === 'done') {
    return <Check size={13} className={styles.taskBulletDone} />;
  }
  if (state === 'running') {
    return <Loader2 size={13} className={styles.taskBulletRunning} />;
  }
  if (state === 'failed') {
    return <span className={styles.taskBulletFailed}>{renderIconByName('error', 13, '#c23030')}</span>;
  }
  // pending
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
