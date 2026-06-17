'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { keys } from '@/lib/query/keys';
import { useWorkspaceRuns } from '@/lib/ml/runs/use-workspace-runs';
import { fetchRunDetail } from '@/lib/ml/runs/use-run-detail';
import { fetchRunArtifactJson } from '@/lib/ml/runs/use-run-artifact';
import type { RunDetailResponse, RunSummaryWire } from '@/lib/ml/runs/types-detail';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import CreateMLModelModal, { type CreatedMLModel } from './CreateMLModelModal';
import type { LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import { DEFAULT_COLUMN_MAPPING } from './TrainingDatasetCard';
import {
  DEFAULT_CLASSIFICATION_CONFIG,
  DEFAULT_FORECAST_CONFIG,
  DEFAULT_REGRESSION_CONFIG,
} from './TrainingConfigStep';
import { DEFAULT_RESOURCE_CONFIG } from './ResourceConfigStep';
import MLModelWizard from './MLModelWizard';
import { type BrowsedItem } from '@/components/workspace/tabs/modelmanager/FileBrowserModal';
import MLModelOverview, {
  type TrainingRun,
  type TrainingRunStatus,
} from './MLModelOverview';
import MLModelDetail from './MLModelDetail';
import type { MLPurpose } from './mlPurposes';
import styles from './mlclassic.module.css';


// ─────────────────────────────────────────────────────────────────
// Phase 5.2 — server-driven TrainingRun rehydration.
// `useWorkspaceRuns` returns flat `RunSummaryWire` rows; this adapter
// fills in the rich shape that `MLModelOverview` expects, reading the
// purpose-specific configs from the `config jsonb` blob. The browsed
// dataset objects are dropped (`trainingDataset` → null) because the
// server only carries dataset IDs, not the user-facing `BrowsedItem`
// payloads — the sidebar gracefully shows "—" for those slots.
// ─────────────────────────────────────────────────────────────────

const SERVER_TO_VIEW_STATUS: Record<string, TrainingRunStatus> = {
  pending: 'queued',
  running: 'running',
  succeeded: 'succeeded',
  failed: 'failed',
  cancelled: 'failed', // surface cancellations under the same red badge
};

function summaryToTrainingRun(
  summary: RunSummaryWire,
  configVersionLookup?: Map<string, number>,
): TrainingRun {
  const cfg = (summary.config ?? {}) as Record<string, any>;
  const purpose: MLPurpose = (summary.purpose ?? 'classification') as MLPurpose;

  // CONFIGURATION VERSION column shows the per-model monotonic version
  // when the run is linked to an ml_model_configurations row. Falls back
  // to the schema version (config_version, 1 = legacy / 2 = node trainer)
  // for unattached / pre-migration runs so the cell is never empty.
  const resolvedConfigVersion: number =
    (summary.configuration_id ? configVersionLookup?.get(summary.configuration_id) : undefined)
    ?? summary.config_version;

  const columnMapping = (() => {
    if (purpose === 'forecast' && cfg.forecastColumnMapping) {
      return {
        ...DEFAULT_COLUMN_MAPPING,
        targetCol: cfg.forecastColumnMapping.target_col ?? null,
        timestampCol: cfg.forecastColumnMapping.timestamp_col ?? null,
        itemIdCol: cfg.forecastColumnMapping.item_id_col ?? null,
        knownCovariates: cfg.forecastColumnMapping.known_covariates ?? [],
        columnSelectionMode: cfg.forecastColumnMapping.column_selection_mode ?? 'include',
        columnSelection: cfg.forecastColumnMapping.column_selection ?? [],
      };
    }
    if (cfg.tabularColumnMapping) {
      return {
        ...DEFAULT_COLUMN_MAPPING,
        targetCol: cfg.tabularColumnMapping.target_col ?? null,
        excludedFromTraining: cfg.tabularColumnMapping.excluded_from_training ?? [],
        columnSelectionMode: cfg.tabularColumnMapping.column_selection_mode ?? 'include',
        columnSelection: cfg.tabularColumnMapping.column_selection ?? [],
      };
    }
    return DEFAULT_COLUMN_MAPPING;
  })();

  return {
    id: summary.id,
    versionName: summary.name,
    description: summary.description ?? '',
    startedAt: summary.started_at ?? summary.created_at,
    status: SERVER_TO_VIEW_STATUS[summary.status] ?? 'queued',
    configurationVersion: resolvedConfigVersion,
    bullmqJobId: summary.bullmq_job_id ?? null,
    purpose,
    trainingDataset: null,
    secondaryDataset: null,
    columnMapping,
    forecastConfig:       cfg.forecastTrainingConfig       ?? (purpose === 'forecast'       ? DEFAULT_FORECAST_CONFIG       : undefined),
    regressionConfig:     cfg.regressionTrainingConfig     ?? (purpose === 'regression'     ? DEFAULT_REGRESSION_CONFIG     : undefined),
    classificationConfig: cfg.classificationTrainingConfig ?? (purpose === 'classification' ? DEFAULT_CLASSIFICATION_CONFIG : undefined),
    resourceConfig:       cfg.resourceConfig               ?? DEFAULT_RESOURCE_CONFIG,
  };
}

// "Training in flight" for the purposes of locking the Start-training
// button. Only a RUNNING run locks it. A queued run — even one already
// enqueued with the 30s grace delay — stays startable: clicking "Start
// training run" promotes the delayed job to run now.
function isRunInFlight(r: TrainingRun): boolean {
  return r.status === 'running';
}


interface MLClassicTabProps {
  userId: string;
  deepState?: Record<string, any>;
  /** Pre-selected training dataset (BrowsedItem) seeded into the wizard once
   *  the model artifact is created — e.g. Pipelines "Train in Training Studio". */
  initialTrainingDataset?: BrowsedItem | null;
}

// ─────────────────────────────────────────────────────────────────────
// DEV SHORTCUT — when true, MLClassicTab boots straight into a real
// (but deterministic) "scratch" model so refreshes / hot reloads don't
// force us through the create form every time AND uploads / promotes /
// predicts all work end-to-end against a real DB row.
//
// Bootstrap is robust against the 409 we hit on the prior attempt:
//
//   1. Verify any cached id by LISTing this workspace's models (the
//      GET-by-name path had RLS quirks that returned 404 even when
//      the row existed under the caller's workspace).
//   2. If cache miss: LIST + find by DEV_SCRATCH_NAME.
//   3. If absent: POST /api/ml/models.
//   4. If 409 (lost race with another tab): LIST one more time and
//      use whatever row landed.
//
// Flip to `false` to restore the production create-model modal.
// ─────────────────────────────────────────────────────────────────────
const DEV_SKIP_CREATE_MODAL = false;
const DEV_SCRATCH_NAME = 'node-dev-scratch';
const DEV_CACHE_KEY = 'node:ml:dev-scratch-model';

interface MinimalListedModel {
  id: string;
  name: string;
  description?: string | null;
  createdAt?: string;
}

function wrapAsCreatedML(m: MinimalListedModel): CreatedMLModel {
  return {
    id: m.id,
    name: m.name,
    description: m.description ?? '',
    // classification has the broadest adapter coverage so the scratch
    // model accepts the widest range of uploaded artifacts. Override
    // via the real create flow if you need regression or forecast.
    purpose: 'classification',
    location: { projectId: '', projectName: 'Dev', folderId: null, folderPath: '/dev' },
    createdAt: m.createdAt ?? new Date().toISOString(),
  };
}

async function listModels(): Promise<MinimalListedModel[]> {
  const res = await fetch('/api/ml/models?limit=200');
  if (!res.ok) return [];
  const data = await res.json().catch(() => ({} as any));
  return Array.isArray(data?.models) ? data.models : [];
}

async function ensureDevScratchModel(): Promise<CreatedMLModel> {
  const list = await listModels();

  // 1. Cache — only trust it if the listed models actually contain it
  //    (handles "workspace switched", "row got deleted in another tab").
  const cached = (() => {
    try {
      const raw = localStorage.getItem(DEV_CACHE_KEY);
      return raw ? (JSON.parse(raw) as CreatedMLModel) : null;
    } catch { return null; }
  })();
  if (cached?.id && list.some((m) => m.id === cached.id)) {
    return cached;
  }
  if (cached) localStorage.removeItem(DEV_CACHE_KEY);

  // 2. Existing row in current workspace?
  const found = list.find((m) => m.name === DEV_SCRATCH_NAME);
  if (found) {
    const wrapped = wrapAsCreatedML(found);
    localStorage.setItem(DEV_CACHE_KEY, JSON.stringify(wrapped));
    return wrapped;
  }

  // 3. Create.
  const createRes = await fetch('/api/ml/models', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: DEV_SCRATCH_NAME,
      description: 'DEV scratch model — auto-created so DEV_SKIP_CREATE_MODAL=true works end-to-end.',
    }),
  });

  if (createRes.ok) {
    const { model } = await createRes.json();
    const wrapped = wrapAsCreatedML(model);
    localStorage.setItem(DEV_CACHE_KEY, JSON.stringify(wrapped));
    return wrapped;
  }

  // 4. Lost a race (409) — list again and take whatever's there.
  if (createRes.status === 409) {
    const retry = await listModels();
    const winner = retry.find((m) => m.name === DEV_SCRATCH_NAME);
    if (winner) {
      const wrapped = wrapAsCreatedML(winner);
      localStorage.setItem(DEV_CACHE_KEY, JSON.stringify(wrapped));
      return wrapped;
    }
  }

  const body = await createRes.json().catch(() => ({} as any));
  throw new Error(body?.message || body?.error || `create failed (${createRes.status})`);
}


// ─────────────────────────────────────────────────────────────────────
// View routing (after a model exists):
//   - no runs        → wizard
//   - runs + !detail → MLModelOverview (training pipeline)
//   - runs + detail  → MLModelDetail (model-artifact page)
//   - "Edit config" / "Start training run" → temporarily forces wizard
//     back on top while preserving its in-progress state (CSS-hidden).
// ─────────────────────────────────────────────────────────────────────

// +New deep-link discriminator → which classical purpose the create modal
// boots locked to. Only `trained_model` lands in this classic "New model"
// flow; `fine_tuned_model` is handled by StudioTab (Fine tuning tab → the
// "New training" TrainingWizard), so it is deliberately absent here.
const CREATE_KIND_TO_PURPOSE: Record<string, MLPurpose> = {
  trained_model: 'forecast',
};

export default function MLClassicTab({ userId, deepState, initialTrainingDataset }: MLClassicTabProps) {
  const { trackRecent } = useWorkspace();
  const [currentModel, setCurrentModel] = useState<CreatedMLModel | null>(null);

  // ── +New auto-create (uniform deepState contract) ──
  // ProjectDetailView fires deepState.create ∈ {trained_model, fine_tuned_model}
  // with the destination (locationProjectId/locationFolderId/locationFolderName).
  // The create modal is already auto-shown by this tab whenever there is no
  // current model; here we capture the seed (destination + locked purpose) ONCE
  // so it pre-populates CreateMLModelModal's location INSTEAD OF the favorite
  // default, and locks the purpose to the discriminator kind. The one-shot ref
  // keeps the seed from re-applying after the user discards and creates a second
  // model manually (then the favorite default + free purpose picker take over).
  // Captured ONCE on mount via a lazy initializer (pure — no render-phase
  // mutation). Fresh +New navigations remount this tab, so the seed re-reads;
  // cleared after the first create so a later manual create falls back to the
  // favorite default + free purpose picker.
  const [createSeed, setCreateSeed] = useState<{ location: LocationSelection; purpose: MLPurpose } | null>(() => {
    const kind = deepState?.create;
    if (!kind || !CREATE_KIND_TO_PURPOSE[kind] || typeof deepState?.locationProjectId !== 'string') return null;
    const folderName: string | null = deepState.locationFolderName ?? null;
    return {
      location: {
        projectId: deepState.locationProjectId,
        projectName: '',
        folderId: deepState.locationFolderId ?? null,
        folderPath: folderName ?? '/',
      },
      purpose: CREATE_KIND_TO_PURPOSE[kind],
    };
  });

  // Local "rich" runs — populated by the wizard submit handler. These
  // keep the user-facing dataset BrowsedItem payloads that don't live
  // server-side. When the same id is also returned by the workspace
  // runs query, the local copy wins (richer data).
  const [richRuns, setRichRuns] = useState<TrainingRun[]>([]);
  const [showWizard, setShowWizard] = useState(false);
  const [showModelDetail, setShowModelDetail] = useState(false);
  const [devError, setDevError] = useState<string | null>(null);
  const devScratchRef = useRef<CreatedMLModel | null>(null);
  const qc = useQueryClient();

  // Configurations feed. Drives:
  //   - hasConfig (decides wizard vs overview visibility)
  //   - blue "Start training run" button (POSTs a run with the latest)
  //   - duplicate-name guard in the review modal
  //   - canonical ml_registered_models.id (the runs feed filter)
  const configurationsQuery = useQuery<{
    configurations: Array<{
      id: string;
      // ml_registered_models.id — the canonical model UUID. Differs from
      // currentModel.id when the studio anchored the model in project_files
      // (CreateMLModelModal path); resolveOrEnsureRegisteredModel bridges
      // the two server-side. Use this id when POSTing /api/ml/runs so the
      // FK to ml_registered_models is satisfied.
      modelId: string;
      version: number;
      name: string;
      config: any;
      purpose: string;
    }>;
  }>({
    queryKey: ['ml', 'models', currentModel?.id, 'configurations'],
    enabled: currentModel != null && currentModel.id !== 'dev-stub',
    staleTime: 1_000,
    queryFn: async () => {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(currentModel!.id)}/configurations`,
      );
      if (!res.ok) return { configurations: [] };
      return res.json();
    },
  });
  const configurations = configurationsQuery.data?.configurations ?? [];
  const latestConfiguration = configurations[0] ?? null;
  const hasConfig = configurations.length > 0;

  // Phase 5.2: server-driven runs list. Polls every 5s while mounted
  // so a run that flips status (running → succeeded) on the backend
  // refreshes the table without manual re-fetch. The poll stops on
  // unmount automatically.
  // Workspace runs feed. We don't enable the query until we know the
  // canonical ml_registered_models.id for this model (carried by the
  // latest configuration row). currentModel.id is the project_files.id
  // under the new paradigm and would never match a run's model_id.
  const canonicalModelId = configurations[0]?.modelId ?? null;
  const { runs: serverRuns } = useWorkspaceRuns(
    { limit: 50, modelId: canonicalModelId },
    { pollIntervalMs: 5000, enabled: canonicalModelId != null },
  );
  // Avoid the "wizard flashes for a frame then overview takes over" race:
  // while the configurations query hasn't returned yet we don't know
  // which surface to show. Treat that as not-yet-decided. isLoading is
  // TanStack-v5 semantics — true on first fetch only, false once data
  // has landed (including for empty arrays).
  const configsResolved = currentModel == null
    || currentModel.id === 'dev-stub'
    || !configurationsQuery.isLoading;
  const [startingRun, setStartingRun] = useState(false);

  // configuration_id → per-model monotonic version. Drives the
  // CONFIGURATION VERSION column so it shows "1, 2, 3, …" instead of
  // the contract schema constant.
  const configVersionLookup = useMemo<Map<string, number>>(() => {
    const m = new Map<string, number>();
    for (const c of configurations) m.set(c.id, c.version);
    return m;
  }, [configurations]);

  // TrainingRun-shaped preview synthesised from the latest saved
  // configuration. Renders the right-sidebar metadata when the user
  // has saved a config but hasn't started a run yet — without this,
  // the sidebar disappears entirely on first save.
  const configPreview = useMemo<TrainingRun | null>(() => {
    if (!latestConfiguration) return null;
    const cfg = (latestConfiguration.config ?? {}) as Record<string, any>;
    const purpose = (latestConfiguration.purpose ?? 'classification') as MLPurpose;
    const columnMapping = (() => {
      if (purpose === 'forecast' && cfg.forecastColumnMapping) {
        const m = cfg.forecastColumnMapping;
        return {
          ...DEFAULT_COLUMN_MAPPING,
          targetCol: m.target_col ?? null,
          timestampCol: m.timestamp_col ?? null,
          itemIdCol: m.item_id_col ?? null,
          knownCovariates: m.known_covariates ?? [],
          columnSelectionMode: m.column_selection_mode ?? 'include',
          columnSelection: m.column_selection ?? [],
        };
      }
      if (cfg.tabularColumnMapping) {
        const m = cfg.tabularColumnMapping;
        return {
          ...DEFAULT_COLUMN_MAPPING,
          targetCol: m.target_col ?? null,
          excludedFromTraining: m.excluded_from_training ?? [],
          columnSelectionMode: m.column_selection_mode ?? 'include',
          columnSelection: m.column_selection ?? [],
        };
      }
      return DEFAULT_COLUMN_MAPPING;
    })();
    return {
      id: `config-preview-${latestConfiguration.id}`,
      versionName: latestConfiguration.name,
      description: '',
      startedAt: new Date().toISOString(),
      status: 'queued' as TrainingRunStatus,
      configurationVersion: latestConfiguration.version,
      purpose,
      trainingDataset: cfg.datasetSnapshot ?? null,
      secondaryDataset: cfg.testDatasetSnapshot ?? null,
      columnMapping,
      forecastConfig: cfg.forecastTrainingConfig ?? (purpose === 'forecast' ? DEFAULT_FORECAST_CONFIG : undefined),
      regressionConfig: cfg.regressionTrainingConfig ?? (purpose === 'regression' ? DEFAULT_REGRESSION_CONFIG : undefined),
      classificationConfig: cfg.classificationTrainingConfig ?? (purpose === 'classification' ? DEFAULT_CLASSIFICATION_CONFIG : undefined),
      resourceConfig: cfg.resourceConfig ?? DEFAULT_RESOURCE_CONFIG,
    };
  }, [latestConfiguration]);

  // Merge: server is the source of truth for which runs exist + their
  // current status; local rich state takes priority for the rows the
  // wizard authored (so dataset names + browsed metadata stay visible).
  const trainingRuns = useMemo<TrainingRun[]>(() => {
    if (serverRuns.length === 0) return richRuns;
    const localById = new Map(richRuns.map((r) => [r.id, r] as const));
    return serverRuns.map((s) => {
      const local = localById.get(s.id);
      if (!local) return summaryToTrainingRun(s, configVersionLookup);
      const resolvedVersion: number =
        (s.configuration_id ? configVersionLookup.get(s.configuration_id) : undefined)
        ?? local.configurationVersion;
      // Override status from the server so a wizard-authored run that
      // started 'queued' updates to 'running' / 'succeeded' in the UI.
      return {
        ...local,
        status: SERVER_TO_VIEW_STATUS[s.status] ?? local.status,
        configurationVersion: resolvedVersion,
      };
    });
  }, [serverRuns, richRuns, configVersionLookup]);

  // ─── Prefetch on terminal status ─────────────────────────────────
  // When a run flips to succeeded / failed / cancelled, eagerly pull
  // its detail + all JSON artifacts into the TanStack cache so the
  // first View model / Experiments navigation renders instantly with
  // zero cold-start latency. Tracked per session in `prefetchedRunIds`
  // so we don't re-fetch on every poll tick.
  const prefetchedRunIds = useRef(new Set<string>());
  useEffect(() => {
    const TERMINAL = new Set<TrainingRunStatus>(['succeeded', 'failed']);
    const JSON_KINDS = new Set<string>([
      'metrics', 'leaderboard', 'feature_importance', 'predictions', 'shap',
    ]);
    for (const run of trainingRuns) {
      if (!TERMINAL.has(run.status)) continue;
      if (prefetchedRunIds.current.has(run.id)) continue;
      prefetchedRunIds.current.add(run.id);

      // 1. Run detail (used by RunResultsPanel + ExperimentsTab).
      qc.prefetchQuery({
        queryKey: keys.ml.runs.detail(run.id),
        queryFn: () => fetchRunDetail(run.id),
        staleTime: 60_000,
      }).then(() => {
        // 2. Once the detail is cached, walk its artifacts and prefetch
        //    each JSON one (signed URL + body). Cards inside the
        //    Experiments + Overview tabs read from the same cache key
        //    via `useRunArtifactJson` and will hit immediately.
        const detail = qc.getQueryData<RunDetailResponse>(keys.ml.runs.detail(run.id));
        if (!detail?.artifacts) return;
        for (const art of detail.artifacts) {
          if (!JSON_KINDS.has(art.artifact_kind)) continue;
          qc.prefetchQuery({
            queryKey: keys.ml.runs.artifact(run.id, art.id),
            queryFn: () => fetchRunArtifactJson(run.id, art.id),
            staleTime: 5 * 60_000,
          }).catch(() => { /* artifact body fetch is best-effort */ });
        }
      }).catch(() => {
        // Detail fetch failed (most often a stale runId from a deleted
        // row). Unmark so a later retry can have another go.
        prefetchedRunIds.current.delete(run.id);
      });
    }
  }, [trainingRuns, qc]);

  // Deep-link from recents / omnisearch / file browser.
  const hydratedDeepRef = useRef<string | null>(null);
  const [pendingDetailView, setPendingDetailView] = useState(false);
  useEffect(() => {
    const fileId = deepState?.mlModelFileId;
    if (!fileId || typeof fileId !== 'string') return;
    if (hydratedDeepRef.current === fileId) return;
    hydratedDeepRef.current = fileId;
    setPendingDetailView(true);
    const meta = deepState?.mlModelMetadata ?? {};
    setCurrentModel({
      id: fileId,
      name: deepState?.mlModelName ?? 'ML Model',
      purpose: meta.ml_purpose ?? 'classification',
      description: meta.description ?? '',
      location: {
        projectId: deepState?.mlModelProjectId ?? '',
        projectName: '',
        folderId: null,
        folderPath: '',
      },
      createdAt: new Date().toISOString(),
    });
  }, [deepState?.mlModelFileId, deepState?.mlModelName, deepState?.mlModelProjectId, deepState?.mlModelMetadata]);

  const hasTerminalRun = trainingRuns.some(
    (r) => r.status === 'succeeded' || r.status === 'failed',
  );
  useEffect(() => {
    if (!pendingDetailView || !configsResolved) return;
    setPendingDetailView(false);
    if (!hasConfig) return;
    if (hasTerminalRun) {
      setShowModelDetail(true);
      setShowWizard(false);
    }
  }, [pendingDetailView, configsResolved, hasConfig, hasTerminalRun]);

  // Dev shortcut: pull (or create) the scratch model on first mount.
  useEffect(() => {
    if (!DEV_SKIP_CREATE_MODAL) return;
    let cancelled = false;
    ensureDevScratchModel()
      .then((m) => {
        if (cancelled) return;
        devScratchRef.current = m;
        setCurrentModel(m);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('[MLClassicTab] dev-scratch bootstrap failed', err);
        setDevError(err instanceof Error ? err.message : String(err));
      });
    return () => { cancelled = true; };
  }, []);

  const handleCreated = useCallback((model: CreatedMLModel) => {
    // The +New seed is single-use: once the deep-linked model exists, a later
    // discard → re-create goes through the modal's normal favorite-default +
    // free purpose picker rather than re-applying the original destination.
    setCreateSeed(null);
    setCurrentModel(model);
    trackRecent({
      key: `training_run:${model.id}`,
      iconType: 'studio',
      iconName: 'learning',
      label: model.name,
      path: `Training Studio > ${model.name}`,
      color: '#8B5CF6',
      nav: {
        viewType: 'studio',
        viewLabel: model.name,
        deepState: {
          mlModelFileId: model.id,
          mlModelName: model.name,
          mlModelProjectId: model.location.projectId,
          mlModelMetadata: { ml_purpose: model.purpose, description: model.description },
        },
      },
    });
  }, [trackRecent]);

  const handleDiscard = useCallback(() => {
    // In dev mode keep reusing the same scratch model — no re-create
    // through the modal. In prod, fall back to null so the
    // CreateMLModelModal re-opens.
    setCurrentModel(DEV_SKIP_CREATE_MODAL ? devScratchRef.current : null);
    setRichRuns([]);
    setShowWizard(false);
    setShowModelDetail(false);
  }, []);

  // The wizard's "Save changes" now persists a configuration version
  // AND inserts a pending run row (no BullMQ enqueue). Bounce back to
  // the overview and invalidate BOTH the configurations and runs
  // queries — otherwise the runs feed lags up to 5s behind the new
  // pending row and the blue button thinks there's nothing to start.
  const handleConfigurationSaved = useCallback(() => {
    qc.invalidateQueries({ queryKey: ['ml', 'models', currentModel?.id, 'configurations'] });
    qc.invalidateQueries({ queryKey: keys.ml.runs.all });
    setShowWizard(false);
    setShowModelDetail(false);
  }, [qc, currentModel?.id]);

  // Blue button. Foundry-parity flow: every Save creates a pending run
  // row (no BullMQ); the blue button just enqueues the BullMQ job so
  // the row transitions queued → running. We DO NOT silently create a
  // second row when the pending isn't visible yet — that produced the
  // "two rows for one save" bug. Instead surface a transient error so
  // the user retries once the runs feed has caught up.
  const handleStartTrainingRun = useCallback(async () => {
    if (!currentModel || !latestConfiguration || startingRun) return;
    setStartingRun(true);
    try {
      // Re-fetch runs synchronously so we don't race the 5s poll
      // interval — if the user clicked the blue button right after
      // Save, trainingRuns may still be stale.
      await qc.invalidateQueries({ queryKey: keys.ml.runs.all });

      const pending = trainingRuns.find(
        (r) => r.status === 'queued' && r.configurationVersion === latestConfiguration.version,
      );

      if (!pending) {
        toast.error('No queued run found', {
          description: 'Save your configuration first, then click Start training run.',
          duration: 6000,
        });
        return;
      }

      const res = await fetch(`/api/ml/runs/${encodeURIComponent(pending.id)}/start`, {
        method: 'POST',
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const code: string = body?.error ?? 'submission_failed';
        const message: string = body?.message ?? `HTTP ${res.status}`;
        if (code === 'WORKSPACE_TRAINING_BUSY') {
          toast.error('Workspace busy', {
            description: 'Another training run is already in progress. Wait for it to finish before starting a new one.',
            duration: 6000,
          });
        } else {
          toast.error('Failed to start training', { description: `${code}: ${message}` });
        }
        return;
      }
      qc.invalidateQueries({ queryKey: keys.ml.runs.all });
      toast.success('Training started', { description: pending.versionName });
    } catch (e: any) {
      toast.error('Failed to start training', { description: e?.message || 'Unknown error' });
    } finally {
      setStartingRun(false);
    }
  }, [currentModel, latestConfiguration, trainingRuns, startingRun, qc]);

  if (DEV_SKIP_CREATE_MODAL && !currentModel) {
    return (
      <div className={styles.container}>
        <div className={styles.devBootstrap}>
          {devError ? (
            <>
              <strong>Dev scratch bootstrap failed</strong>
              <pre>{devError}</pre>
              <span>Flip DEV_SKIP_CREATE_MODAL to false in MLClassicTab to use the real create flow.</span>
            </>
          ) : (
            <span>Initializing dev scratch model…</span>
          )}
        </div>
      </div>
    );
  }

  if (!currentModel) {
    return (
      <div className={styles.container}>
        <CreateMLModelModal
          userId={userId}
          initialLocation={createSeed?.location ?? null}
          lockedPurpose={createSeed?.purpose}
          onCreated={handleCreated}
          onClose={() => { /* modal is mandatory in this state */ }}
        />
      </div>
    );
  }

  // Overview is the canonical surface once the user has saved at least
  // one configuration (Foundry-parity: editing the config is a separate
  // gesture from starting a run). Until then the wizard is the only
  // thing visible — there's nothing to "overview" yet.
  const inOverview = configsResolved && hasConfig && !showWizard && !showModelDetail;
  const inDetail   = configsResolved && hasConfig && !showWizard && showModelDetail;
  const inWizard   = configsResolved && (!hasConfig || showWizard);

  return (
    <div className={styles.container}>
      {/* Conditional mount avoids the wizard flashing for a frame while
          the configurations query is in flight on first load. */}
      {inWizard && (
        <div style={{ display: 'flex', flex: 1, minHeight: 0, flexDirection: 'column' }}>
          <MLModelWizard
            // Remount when the latest saved configuration changes so the
            // form re-initialises from the new blob. Without the key the
            // wizard would keep stale defaults from a previous session.
            key={latestConfiguration?.id ?? 'new'}
            userId={userId}
            model={currentModel}
            onDiscard={handleDiscard}
            onConfigurationSaved={handleConfigurationSaved}
            existingVersionNames={configurations.map((c) => c.name)}
            initialConfig={latestConfiguration?.config ?? null}
            initialTrainingDataset={initialTrainingDataset}
          />
        </div>
      )}

      {inOverview && (
        <MLModelOverview
          model={currentModel}
          runs={trainingRuns}
          onEditConfiguration={() => setShowWizard(true)}
          onStartNewRun={handleStartTrainingRun}
          startingRun={startingRun || trainingRuns.some(isRunInFlight)}
          canStartRun={hasConfig && !startingRun && !trainingRuns.some(isRunInFlight)}
          configPreview={configPreview}
          onViewModel={() => setShowModelDetail(true)}
        />
      )}

      {inDetail && (
        <MLModelDetail
          model={currentModel}
          onBack={() => setShowModelDetail(false)}
        />
      )}
    </div>
  );
}
