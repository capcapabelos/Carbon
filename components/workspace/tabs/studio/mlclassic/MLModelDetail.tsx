'use client';

import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useUser } from '@clerk/nextjs';
import type { CreatedMLModel } from './CreateMLModelModal';
import { getPurpose } from './mlPurposes';
import AddModelVersionModal, { type ModelVersionSource } from './AddModelVersionModal';
import ContainerEndpointTab from './ContainerEndpointTab';
import DetailsMain from './DetailsMain';
import ExperimentsTab from './ExperimentsTab';
import ExternalModelOverviewPanel from './overview/ExternalModelOverviewPanel';
import LiveDeploymentContainerEmpty from './LiveDeploymentContainerEmpty';
import LiveDeploymentPanel from './LiveDeploymentPanel';
import type { DeploymentSource } from '@/lib/ml/runs/use-deployment-context';
import NotebookImportModal from './NotebookImportModal';
import RunResultsPanel from './overview/RunResultsPanel';
import TagsPanel from './TagsPanel';
import MarkdownDescription from './MarkdownDescription';
import VersionsList from './VersionsList';
import { useWorkspaceRuns } from '@/lib/ml/runs/use-workspace-runs';
import { useModelTags } from './useRegistryTags';
import { keys } from '@/lib/query/keys';
import type { ModelVersion } from '@/lib/ml/registry';
import s from './mlModelWizard.module.css';

// ─────────────────────────────────────────────────────────────────────
// MLModelDetail — model-artifact view shown when the user clicks
// "View model" in the overview. Top tabs (Overview / [source-tab] /
// Live deployment / Experiments / Details) plus an About / Schedules
// sidebar on the left and the main version surface on the right.
//
// versionSource decides how the Overview empty state guides the user
// once they've started an Add-version flow.
//   'none'      → generic "Add model version" CTA on Overview
//   'notebook'  → opens NotebookImportModal (notebook adapter import,
//                 the canonical path replacing the retired external-
//                 HTTP-proxy flow). User picks a workspace notebook +
//                 Studio hands off to JupyterLab with the right
//                 publish() snippet pre-filled.
//   'container' → swaps Overview to the 3-step external-endpoint guide
//                 (connect URL → promote alias → predict via proxy).
//                 Sidebar surfaces a "Create new version" button that
//                 routes into the External endpoints tab. The user
//                 keeps ownership of the container; Node only registers
//                 the URL + auth and proxies inference calls.
// ─────────────────────────────────────────────────────────────────────

type VersionSource = 'none' | 'notebook' | 'container';
type TopTab = 'overview' | 'container-images' | 'live-deployment' | 'experiments' | 'details';
type SidebarTab = 'about' | 'schedules';

interface Props {
  model: CreatedMLModel;
  onBack?: () => void;
}

// ── Helpers ──

function relativeTime(iso: string): string {
  try {
    const date = new Date(iso);
    const sec = Math.floor((Date.now() - date.getTime()) / 1000);
    if (sec < 60) return 'just now';
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min} minute${min === 1 ? '' : 's'} ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr} hour${hr === 1 ? '' : 's'} ago`;
    const day = Math.floor(hr / 24);
    return `${day} day${day === 1 ? '' : 's'} ago`;
  } catch { return ''; }
}

/** Foundry-style RID composed from model location + id. Purely cosmetic
 *  — Node has no equivalent global identifier yet, but the format reads
 *  well in the About panel and is stable across renders. */
function rid(model: CreatedMLModel): string {
  const project = (model.location.projectName || 'workspace').toLowerCase().replace(/\s+/g, '-');
  return `ri.models.${project}.model.${model.id}`;
}

// ── Icons ──

function BranchIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="4" cy="3" r="1.5" /><circle cx="4" cy="13" r="1.5" /><circle cx="12" cy="6" r="1.5" />
      <path d="M4 5v6M4 11c0-3 8-3 8-5" />
    </svg>
  );
}

function MountainEmptyIcon() {
  return (
    <svg width="56" height="56" viewBox="0 0 64 64" fill="var(--ws-text-quaternary)" aria-hidden="true">
      <path d="M22 22 L34 38 L42 30 L58 52 L6 52 Z" />
    </svg>
  );
}

function PlusIcon({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M8 3v10M3 8h10" />
    </svg>
  );
}

function ChevronDown({ size = 11 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-tertiary)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

function WarnIcon({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-tertiary)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="8" cy="8" r="6.5" />
      <line x1="8" y1="5" x2="8" y2="9" /><circle cx="8" cy="11.5" r="0.5" fill="var(--ws-text-tertiary)" />
    </svg>
  );
}

// ─────────────────────────────────────────────────────────────────────
// MAIN
// ─────────────────────────────────────────────────────────────────────

export default function MLModelDetail({ model, onBack }: Props) {
  const [topTab, setTopTab] = useState<TopTab>('overview');
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('about');
  const [addVersionModalOpen, setAddVersionModalOpen] = useState(false);
  // Open after the user picks "Import from a notebook" in
  // AddModelVersionModal — drives the hand-off to JupyterLab with a
  // pre-filled publish() snippet.
  const [notebookImportOpen, setNotebookImportOpen] = useState(false);
  // Set to 'notebook' once the user picks the notebook flow in
  // AddModelVersionModal, or 'container' for the containerized path.
  // User intent BEFORE any version exists. Once a version lands in the
  // registry the derived `effectiveVersionSource` below takes over so
  // the chrome (tabs, Overview branch) reflects what's actually there
  // and survives a refresh.
  const [versionSource, setVersionSource] = useState<VersionSource>('none');

  const { user } = useUser();
  const purposeDef = getPurpose(model.purpose);
  const authorName = user?.fullName || user?.username || 'You';
  const created = relativeTime(model.createdAt);

  // Versions feed: shared across the sidebar version selector and the
  // main-pane VersionsList (dedupes via the same query key). Polled by
  // VersionsList while any row is `uploading | validating`. The
  // notebook hand-off in NotebookImportModal pokes invalidation on a
  // 3 s cadence so freshly-published versions land here without a
  // refresh.
  const versionsQuery = useQuery({
    // Key by model.name (the workspace-unique value we actually fetch by)
    // — NOT model.id. This is the key every mutation invalidates
    // (NotebookImportModal / PromoteVersionModal / ArchiveVersionDialog)
    // and the one VersionsList uses, so a freshly-imported version lands
    // here without a manual refresh and the two queries genuinely dedupe.
    queryKey: keys.ml.versions.list(model.name),
    enabled: model.id !== 'dev-stub',
    staleTime: 1_000,
    queryFn: async (): Promise<ModelVersion[]> => {
      // URL parameter uses `model.name` (workspace-unique) so the
      // backend's `getModelByName` resolves via the name branch.
      // `model.id` is a project_files row id that doesn't match the
      // registry's id at all — see the same note in the connect
      // external endpoint flow.
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(model.name)}/versions`,
      );
      if (res.status === 404) return [];
      if (!res.ok) {
        const body = await res.json().catch(() => ({} as any));
        throw new Error(body?.message || `versions list failed (${res.status})`);
      }
      const data = await res.json();
      return (data.versions ?? []) as ModelVersion[];
    },
  });
  const allVersions = versionsQuery.data ?? [];
  // Latest non-archived version drives the sidebar selector label.
  // Archived rows live forever but shouldn't surface as "the" version.
  const latestVersion = useMemo(() => {
    const active = allVersions.filter((v) => v.stage !== 'archived');
    if (active.length === 0) return null;
    return active.reduce((a, b) => (b.version > a.version ? b : a));
  }, [allVersions]);
  const hasVersions = latestVersion !== null;

  // Derived source — persistent because it reads the registry, not
  // local React state. When the user has published a version, the UI
  // mode is determined by what KIND of version landed, not by what
  // they clicked in the wizard before refreshing. Falls back to the
  // local intent only when no version exists yet.
  const effectiveVersionSource: VersionSource = useMemo(() => {
    if (!latestVersion) return versionSource;
    return latestVersion.sourceType === 'external' ? 'container' : 'notebook';
  }, [latestVersion, versionSource]);

  // Latest training run for this model — drives the Overview tab when no
  // notebook/container versions exist. The canonical MLModelOverview
  // table stays clean; the actual run detail (phase timeline, metrics,
  // model API, inference, SHAP) lives here.
  //
  // Resolve the canonical ml_registered_models.id first. model.id is
  // a project_files.id under the new paradigm and would never match a
  // run's model_id (FK to ml_registered_models). The configurations
  // GET surfaces the canonical id on each row.
  const configurationsQuery = useQuery<{
    configurations: Array<{ id: string; modelId: string }>;
  }>({
    queryKey: ['ml', 'models', model.id, 'configurations'],
    enabled: model.id !== 'dev-stub',
    staleTime: 5_000,
    queryFn: async () => {
      const res = await fetch(`/api/ml/models/${encodeURIComponent(model.name)}/configurations?limit=1`);
      if (!res.ok) return { configurations: [] };
      return res.json();
    },
  });
  const canonicalModelId = configurationsQuery.data?.configurations?.[0]?.modelId ?? null;
  const { runs: modelRuns } = useWorkspaceRuns(
    { limit: 10, modelId: canonicalModelId },
    { pollIntervalMs: 5000, enabled: canonicalModelId != null },
  );
  const TERMINAL_STATUSES = new Set(['succeeded', 'failed', 'cancelled']);
  const latestTerminalRun = modelRuns.find((r) => TERMINAL_STATUSES.has(r.status));
  const latestRunId = latestTerminalRun?.id ?? null;
  // A non-terminal run = a training/build in progress. Drives the
  // "currently being trained" banner on the model detail.
  const latestActiveRun = modelRuns.find((r) => !TERMINAL_STATUSES.has(r.status));

  // Model-level tags (sidebar About panel).
  const { tags: modelTags, setTag: setModelTag, deleteTag: deleteModelTag, isMutating: tagsMutating } =
    useModelTags(model.id);

  // Local description state — synced from prop on mount, updated
  // optimistically on save. Parent (MLClassicTab) doesn't re-render
  // on this change today; that's fine for MVP since the detail page
  // is the only surface that reads description.
  const [description, setDescription] = useState<string | null>(model.description ?? null);
  useEffect(() => {
    setDescription(model.description ?? null);
  }, [model.description]);

  const handleSaveDescription = useCallback(async (next: string | null) => {
    if (model.id === 'dev-stub') {
      // Dev stub model isn't persisted; mutate local only.
      setDescription(next);
      return;
    }
    const res = await fetch(`/api/ml/models/${encodeURIComponent(model.name)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description: next }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({} as any));
      throw new Error(body?.message || body?.error || `update failed (${res.status})`);
    }
    setDescription(next);
  }, [model.id]);

  const handleAddVersionConfirm = useCallback((source: ModelVersionSource) => {
    setAddVersionModalOpen(false);
    // Container source — switches Overview to the 3-step guide. The
    // actual push pipeline (registry + entrypoint contract + builder)
    // lands next; the Push button in step 1 is a placeholder for now.
    if (source === 'container') {
      setVersionSource('container');
      return;
    }
    // Notebook path: dev stub can't actually publish a version (no
    // real model row to attach to). Block early with a clear toast.
    if (model.id === 'dev-stub') {
      toast.info('Notebook import requires a real model', {
        description: 'Flip DEV_SKIP_CREATE_MODAL=false to use the real create flow.',
        duration: 4000,
      });
      return;
    }
    if (source === 'notebook') {
      setVersionSource('notebook');
      setNotebookImportOpen(true);
    }
  }, [model.id]);

  return (
    <div className={s.detailWrap}>
      {/* ── Top tabs ── */}
      <div className={s.detailTopTabs}>
        {onBack && (
          <button type="button" className={s.detailBackBtn} onClick={onBack} title="Back to training pipeline" aria-label="Back">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M10 3L5 8l5 5" /></svg>
          </button>
        )}
        {([
          { id: 'overview',         label: 'Overview',         visible: true },
          // External endpoints tab only for external (proxy/runner) versions.
          { id: 'container-images', label: 'External endpoints', visible: effectiveVersionSource === 'container' },
          { id: 'live-deployment',  label: 'Live deployment',  visible: true },
          // Experiments inspects Studio training runs (AutoGluon etc.) — show
          // ONLY when WE trained this model: it has runs AND isn't an external
          // endpoint. External (proxy/runner) and notebook-imported uploads
          // carry no Studio run, so the tab would be empty noise. The external
          // exclusion is explicit (not just "no runs") so an API model never
          // flashes the tab while the run query resolves.
          { id: 'experiments',      label: 'Experiments',      visible: modelRuns.length > 0 && effectiveVersionSource !== 'container' },
          { id: 'details',          label: 'Details',          visible: true },
        ] as Array<{ id: TopTab; label: string; visible: boolean }>)
          .filter(t => t.visible)
          .map((t) => (
            <button
              key={t.id}
              type="button"
              className={`${s.detailTopTab} ${topTab === t.id ? s.detailTopTabActive : ''}`}
              onClick={() => setTopTab(t.id)}
            >
              {t.label}
            </button>
          ))}
      </div>

      {/* Build-in-progress banner — shown while a training run is queued
          or running, above all tabs (Foundry-parity). The empty-state
          underneath stays until the run fills the Model API. */}
      {latestActiveRun && (
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10,
          padding: '8px 16px', fontSize: 13,
          background: 'var(--ws-accent-info-soft, #eef4ff)',
          color: 'var(--ws-text-secondary)',
          borderBottom: '1px solid var(--ws-border-light)',
        }}>
          <span style={{
            width: 8, height: 8, borderRadius: '50%',
            background: 'var(--ws-accent-primary)', flexShrink: 0,
          }} />
          <span>
            This model is currently being{' '}
            {latestActiveRun.status === 'running' ? 'trained' : 'queued for training'}.
          </span>
          <button
            type="button"
            onClick={() => setTopTab('experiments')}
            style={{
              background: 'none', border: 'none', padding: 0, cursor: 'pointer',
              color: 'var(--ws-accent-primary)', fontWeight: 500, fontSize: 13,
            }}
          >
            View progress…
          </button>
        </div>
      )}

      {/* ── Body ── */}
      <div className={s.detailBody}>

        {(topTab === 'overview' || topTab === 'details') && (
          <>
            {/* ── Left sidebar ──
                Overview AND Details share the About/Schedules sidebar.
                Only the main pane swaps depending on topTab. */}
            <aside className={s.detailSidebar}>
              <div className={s.detailSidebarIdentity}>
                <span style={{ color: purposeDef.color, display: 'flex', width: 18, height: 18 }}>{purposeDef.icon}</span>
                <span className={s.detailSidebarIdentityName}>{model.name}</span>
              </div>

              <div className={s.detailSidebarSubTabs}>
                <button
                  type="button"
                  className={`${s.detailSidebarSubTab} ${sidebarTab === 'about' ? s.detailSidebarSubTabActive : ''}`}
                  onClick={() => setSidebarTab('about')}
                >
                  About
                </button>
                <button
                  type="button"
                  className={`${s.detailSidebarSubTab} ${sidebarTab === 'schedules' ? s.detailSidebarSubTabActive : ''}`}
                  onClick={() => setSidebarTab('schedules')}
                >
                  Schedules
                </button>
              </div>

              <div className={s.detailSidebarContent}>
                {sidebarTab === 'about' && (
                  <>
                    <MarkdownDescription
                      value={description}
                      onSave={handleSaveDescription}
                      readOnly={model.id === 'dev-stub'}
                    />

                    <div className={s.detailKvList}>
                      <div className={s.detailKvRow}>
                        <span className={s.detailKvLabel}>Created</span>
                        <span className={s.detailKvValue}>
                          {created} <span className={s.detailKvAuthor}>by <a href="#" onClick={(e) => e.preventDefault()}>{authorName}</a></span>
                        </span>
                      </div>
                      <div className={s.detailKvRow}>
                        <span className={s.detailKvLabel}>Model</span>
                        <span className={`${s.detailKvValue} ${s.detailKvValueMono}`} title={rid(model)}>{rid(model)}</span>
                      </div>
                    </div>

                    {/* Tags — model-level metadata (MLflow-style) */}
                    <TagsPanel
                      tags={modelTags}
                      onSet={setModelTag}
                      onDelete={deleteModelTag}
                      busy={tagsMutating}
                      readOnly={model.id === 'dev-stub'}
                      valueMaxLength={5000}
                    />

                    {/* Branch selector */}
                    <button type="button" className={s.detailDropdown} disabled>
                      <BranchIcon size={13} />
                      <span className={s.detailDropdownLabel}>master</span>
                      <ChevronDown />
                    </button>

                    {/* Version selector — disabled today (no per-version
                        routing in Studio yet), but labelled with the
                        latest non-archived version when one exists so
                        the user can confirm a publish landed. */}
                    <button
                      type="button"
                      className={`${s.detailDropdown} ${!hasVersions ? s.detailDropdownMuted : ''}`}
                      disabled
                    >
                      <WarnIcon size={13} />
                      <span className={s.detailDropdownLabel}>
                        {hasVersions ? `v${latestVersion!.version}` : 'No model versions available'}
                      </span>
                      <ChevronDown />
                    </button>

                    {/* "Create new version" CTA — appears once a source
                        has been picked. Lives under the version selector
                        so it reads as the next action after seeing "no
                        versions yet". Container routes the user into the
                        in-Studio push guide; notebook re-opens the import
                        modal (the actual notebook work lives in the
                        Jupyter app-tab, not inside Studio). */}
                    {!hasVersions && versionSource === 'container' && (
                      <button
                        type="button"
                        className={s.detailSidebarCreateBtn}
                        onClick={() => setTopTab('container-images')}
                      >
                        <PlusIcon size={11} />
                        <span style={{ marginLeft: 6 }}>Create new version</span>
                      </button>
                    )}
                    {!hasVersions && versionSource === 'notebook' && (
                      <button
                        type="button"
                        className={s.detailSidebarCreateBtn}
                        onClick={() => setNotebookImportOpen(true)}
                      >
                        <PlusIcon size={11} />
                        <span style={{ marginLeft: 6 }}>Import from notebook</span>
                      </button>
                    )}

                    {/* Function block */}
                    <div className={s.detailSection}>
                      <div className={s.detailSectionHeader}>
                        <span className={s.detailSectionTitle}>Function</span>
                        <button
                          type="button"
                          className={s.detailIconBtn}
                          title="Publish a function version"
                          onClick={() => setAddVersionModalOpen(true)}
                        >
                          <PlusIcon />
                        </button>
                      </div>
                      <p className={s.detailSectionMuted}>No function version published.</p>
                    </div>
                  </>
                )}

                {sidebarTab === 'schedules' && (
                  <p className={s.detailSectionMuted}>No schedules configured.</p>
                )}
              </div>
            </aside>

            {/* ── Main pane ──
                Details uses the same sidebar but a different right pane
                (Resource usage metrics + Job spec). Switch on topTab. */}
            <main className={s.detailMain}>
              {topTab === 'details' ? (
                /* Details branches off the same discriminated source the
                   Live deployment tab uses (native run vs external
                   endpoint). The fallback is 'native' for the special
                   case where the user opens Details before either a
                   run has been spawned or an endpoint connected — the
                   native variant happens to render the most useful
                   empty state in that limbo. */
                (() => {
                  const detailsSource: DeploymentSource = latestRunId
                    ? { kind: 'native', runId: latestRunId }
                    : latestVersion?.sourceType === 'external'
                      ? { kind: 'external' }
                      : { kind: 'native', runId: '' };
                  return <DetailsMain source={detailsSource} modelNameOrId={model.name} />;
                })()
              ) : latestRunId ? (
                // The model has at least one training run — show its full
                // results panel (phase timeline, metrics, model API,
                // inference, SHAP, created-from). This is the canonical
                // "what does the model look like" surface for the tabular
                // trainer flow, behind the View model button.
                <RunResultsPanel
                  runId={latestRunId}
                  onNavigateToLiveDeployment={() => setTopTab('live-deployment')}
                />
              ) : hasVersions && effectiveVersionSource === 'container' ? (
                // External-version Overview — mirrors the trained-model
                // surface (using-this-model, model API, connected
                // endpoint, version notes) without the
                // metrics/files/timeline cards that don't apply when
                // we don't own the artifact. Version management lives
                // in the External endpoints tab now.
                <ExternalModelOverviewPanel
                  modelName={model.name}
                  modelDescription={model.description ?? null}
                  latestVersion={latestVersion!}
                  aliasName={null}
                  onNavigateToLiveDeployment={() => setTopTab('live-deployment')}
                  onNavigateToExternalEndpoints={() => setTopTab('container-images')}
                />
              ) : hasVersions ? (
                // Real versions exist (typically from a notebook
                // publish that just landed via the modal hand-off
                // poll). Drop the empty state and surface the full
                // list with status badges, aliases, promote/archive.
                <VersionsList modelNameOrId={model.name} />
              ) : versionSource === 'container' ? (
                /* External-endpoint 3-step guide once the user picked
                   "Connect a containerized model". The button routes
                   into the External endpoints tab where the actual
                   ConnectContainerEndpointModal lives. Steps 2 and 3
                   are passive descriptions of what Node does after
                   registration — they don't need their own button. */
                <div className={s.detailEmptyState}>
                  <MountainEmptyIcon />
                  <h3 className={s.detailEmptyTitle}>No model versions</h3>
                  <p className={s.detailEmptyDesc}>Connect a hosted container endpoint to create a model version</p>

                  <div className={s.detailStepsCard}>
                    <div className={s.detailStep}>
                      <span className={s.detailStepNumber}>1</span>
                      <div className={s.detailStepContent}>
                        <span className={s.detailStepTitle}>Connect your hosted endpoint</span>
                        <p className={s.detailStepDesc}>
                          In the <em>External endpoints</em> tab, register the URL of the
                          predict server you already run (on your AWS, Railway, Modal, or any
                          HTTPS endpoint). Node never sees your container bytes — only the URL
                          and credentials you configure.
                        </p>
                        <button
                          type="button"
                          className={s.detailStepBtn}
                          onClick={() => setTopTab('container-images')}
                        >
                          Connect endpoint
                        </button>
                      </div>
                    </div>
                    <div className={s.detailStep}>
                      <span className={s.detailStepNumber}>2</span>
                      <div className={s.detailStepContent}>
                        <span className={s.detailStepTitle}>Promote to an alias</span>
                        <p className={s.detailStepDesc}>
                          From the <em>Live deployment</em> tab, bind the new version to an
                          alias (typically <code>@production</code>). The deploy probe will
                          ping your endpoint to confirm it&apos;s reachable before traffic moves.
                        </p>
                      </div>
                    </div>
                    <div className={s.detailStep}>
                      <span className={s.detailStepNumber}>3</span>
                      <div className={s.detailStepContent}>
                        <span className={s.detailStepTitle}>Serve predictions through Node</span>
                        <p className={s.detailStepDesc}>
                          Callers hit <code>/api/ml/predict/&lt;name&gt;@&lt;alias&gt;</code>; Node proxies
                          to your container with the auth and headers you configured, plus
                          deployment-state gating and observability on top.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              ) : versionSource === 'notebook' ? (
                /* Notebook 3-step guide — analog to the container one
                   but pointing at the Jupyter-side flow. The work
                   itself happens outside Studio (in the Jupyter app
                   tab), so step buttons link there or pop the import
                   modal. Once the user has imported at least one
                   version, this branch is bypassed by `hasVersions`. */
                <div className={s.detailEmptyState}>
                  <MountainEmptyIcon />
                  <h3 className={s.detailEmptyTitle}>No model versions</h3>
                  <p className={s.detailEmptyDesc}>
                    Set up your notebook adapter, save the trained model, then import.
                  </p>

                  <div className={s.detailStepsCard}>
                    <div className={s.detailStep}>
                      <span className={s.detailStepNumber}>1</span>
                      <div className={s.detailStepContent}>
                        <span className={s.detailStepTitle}>Create a model adapter</span>
                        <p className={s.detailStepDesc}>
                          Open your notebook in Jupyter, open the ML side panel and
                          click <em>Create new model</em>. Studio scaffolds{' '}
                          <code>&lt;alias&gt;_adapter.py</code> with the{' '}
                          <code>BaseAdapter</code> contract.
                        </p>
                      </div>
                    </div>
                    <div className={s.detailStep}>
                      <span className={s.detailStepNumber}>2</span>
                      <div className={s.detailStepContent}>
                        <span className={s.detailStepTitle}>Save your trained model</span>
                        <p className={s.detailStepDesc}>
                          At the end of your training cell, persist the fitted model
                          next to the adapter:{' '}
                          <code>joblib.dump(model, &quot;&lt;alias&gt;_model.pkl&quot;)</code>.
                          Studio reads this file during import.
                        </p>
                      </div>
                    </div>
                    <div className={s.detailStep}>
                      <span className={s.detailStepNumber}>3</span>
                      <div className={s.detailStepContent}>
                        <span className={s.detailStepTitle}>Import as a version</span>
                        <p className={s.detailStepDesc}>
                          Pick the notebook below — Studio reads the adapter + model,
                          runs <code>load()</code> + <code>serialize()</code> on
                          ml-runner, and registers a new version.
                        </p>
                        <button
                          type="button"
                          className={s.detailStepBtn}
                          onClick={() => setNotebookImportOpen(true)}
                        >
                          Import from notebook
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                /* Generic empty state — user hasn't picked a source yet. */
                <div className={s.detailEmptyState}>
                  <MountainEmptyIcon />
                  <h3 className={s.detailEmptyTitle}>No model versions</h3>
                  <p className={s.detailEmptyDesc}>
                    This model was created, but no versions have been published on this branch.
                  </p>
                  <button type="button" className={s.detailEmptyCta} onClick={() => setAddVersionModalOpen(true)}>
                    <PlusIcon size={11} />
                    <span style={{ marginLeft: 6 }}>Add model version</span>
                  </button>
                </div>
              )}
            </main>
          </>
        )}

        {topTab === 'container-images' && (
          <ContainerEndpointTab
            modelNameOrId={model.name}
            modelName={model.name}
            modelDescription={model.description ?? undefined}
            onNavigateToLiveDeployment={() => setTopTab('live-deployment')}
          />
        )}

        {topTab === 'live-deployment' && (
          /* Foundry-parity Live deployment tab — three cards
             (Deployment details / Live Inference / Model API).
             Source is discriminated at this seam, never inside the
             panel: native runs vs externally-hosted endpoints take
             different data sources but share the same UI surface.
             Falls back to the legacy "no version yet" scaffolding
             only when neither source is available (fresh model). */
          (() => {
            const liveSource: DeploymentSource | null = latestRunId
              ? { kind: 'native', runId: latestRunId }
              : latestVersion?.sourceType === 'external'
                ? { kind: 'external' }
                // Notebook-imported upload: artifact-backed + deployable, but
                // no Studio run. Anchor on the version (runId '' no-ops the
                // run-detail fetch; versions/aliases resolve via canonicalId).
                : hasVersions
                  ? { kind: 'native', runId: '' }
                  : null;
            return liveSource
              ? <LiveDeploymentPanel source={liveSource} modelNameOrId={model.name} />
              : <LiveDeploymentContainerEmpty />;
          })()
        )}
        {topTab === 'experiments' && (
          // Phase 7.4 — scope the sidebar to runs spawned from this
          // specific model. The id resolution mirrors how the rest
          // of MLModelDetail consumes the model context.
          <ExperimentsTab modelNameOrId={model.name} />
        )}
        {/* topTab === 'details' rendered above inside the shared
            overview/details sidebar+main block. */}

      </div>

      {/* ── Add model version source picker (Notebook / Container) ── */}
      {addVersionModalOpen && (
        <AddModelVersionModal
          onConfirm={handleAddVersionConfirm}
          onCancel={() => setAddVersionModalOpen(false)}
        />
      )}

      {/* ── Notebook adapter import (notebook source path) ── */}
      {notebookImportOpen && (
        <NotebookImportModal
          userId={user?.id ?? ''}
          modelName={model.name}
          modelNameOrId={model.name}
          onClose={() => setNotebookImportOpen(false)}
          onNavigateToLiveDeployment={() => {
            setNotebookImportOpen(false);
            setTopTab('live-deployment');
          }}
        />
      )}
    </div>
  );
}
