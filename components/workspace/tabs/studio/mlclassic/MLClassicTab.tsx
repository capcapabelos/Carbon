'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { keys } from '@/lib/query/keys';
import { useWorkspaceRuns } from '@/lib/ml/runs/use-workspace-runs';
import type { RunSummaryWire } from '@/lib/ml/runs/types-detail';
import CreateMLModelModal, { type CreatedMLModel } from './CreateMLModelModal';
import { DEFAULT_COLUMN_MAPPING } from './TrainingDatasetCard';
import {
  DEFAULT_CLASSIFICATION_CONFIG,
  DEFAULT_FORECAST_CONFIG,
  DEFAULT_REGRESSION_CONFIG,
} from './TrainingConfigStep';
import { DEFAULT_RESOURCE_CONFIG } from './ResourceConfigStep';
import MLModelWizard from './MLModelWizard';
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

function summaryToTrainingRun(summary: RunSummaryWire): TrainingRun {
  const cfg = (summary.config ?? {}) as Record<string, any>;
  const purpose: MLPurpose = (summary.purpose ?? 'classification') as MLPurpose;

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
    configurationVersion: summary.config_version,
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


interface MLClassicTabProps {
  userId: string;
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
const DEV_SKIP_CREATE_MODAL = true;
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

export default function MLClassicTab({ userId }: MLClassicTabProps) {
  const [currentModel, setCurrentModel] = useState<CreatedMLModel | null>(null);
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

  // Phase 5.2: server-driven runs list. Polls every 5s while mounted
  // so a run that flips status (running → succeeded) on the backend
  // refreshes the table without manual re-fetch. The poll stops on
  // unmount automatically.
  // Phase 7.4 — scope the recent-runs table to the model the user is
  // currently editing. Without this filter MLClassicTab mixed in runs
  // from other models of the same workspace into the "Recent training
  // runs" card. Enabled only once a model context exists.
  const { runs: serverRuns } = useWorkspaceRuns(
    { limit: 50, modelId: currentModel?.id ?? null },
    { pollIntervalMs: 5000, enabled: currentModel != null },
  );

  // Merge: server is the source of truth for which runs exist + their
  // current status; local rich state takes priority for the rows the
  // wizard authored (so dataset names + browsed metadata stay visible).
  const trainingRuns = useMemo<TrainingRun[]>(() => {
    if (serverRuns.length === 0) return richRuns;
    const localById = new Map(richRuns.map((r) => [r.id, r] as const));
    return serverRuns.map((s) => {
      const local = localById.get(s.id);
      if (!local) return summaryToTrainingRun(s);
      // Override status from the server so a wizard-authored run that
      // started 'queued' updates to 'running' / 'succeeded' in the UI.
      return {
        ...local,
        status: SERVER_TO_VIEW_STATUS[s.status] ?? local.status,
      };
    });
  }, [serverRuns, richRuns]);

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
    setCurrentModel(model);
  }, []);

  const handleDiscard = useCallback(() => {
    // In dev mode keep reusing the same scratch model — no re-create
    // through the modal. In prod, fall back to null so the
    // CreateMLModelModal re-opens.
    setCurrentModel(DEV_SKIP_CREATE_MODAL ? devScratchRef.current : null);
    setRichRuns([]);
    setShowWizard(false);
    setShowModelDetail(false);
  }, []);

  const handleRunSubmitted = useCallback((run: TrainingRun) => {
    setRichRuns((prev) => [run, ...prev]);
    // Phase 5.2 — invalidate the workspace-runs cache so the next
    // refetch picks up the newly-inserted row and the server status
    // takes over from the optimistic local one.
    qc.invalidateQueries({ queryKey: keys.ml.runs.all });
    setShowWizard(false);
    setShowModelDetail(false);
  }, [qc]);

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
          onCreated={handleCreated}
          onClose={() => { /* modal is mandatory in this state */ }}
        />
      </div>
    );
  }

  const hasRuns = trainingRuns.length > 0;
  const inOverview = hasRuns && !showWizard && !showModelDetail;
  const inDetail   = hasRuns && !showWizard && showModelDetail;

  return (
    <div className={styles.container}>
      {/* Wizard stays mounted so step state survives overview/detail ↔ wizard switches */}
      <div
        style={{
          display: (!hasRuns || showWizard) ? 'flex' : 'none',
          flex: 1,
          minHeight: 0,
          flexDirection: 'column',
        }}
      >
        <MLModelWizard
          userId={userId}
          model={currentModel}
          onDiscard={handleDiscard}
          onRunSubmitted={handleRunSubmitted}
          existingVersionNames={trainingRuns.map(r => r.versionName)}
        />
      </div>

      {inOverview && (
        <MLModelOverview
          model={currentModel}
          runs={trainingRuns}
          onEditConfiguration={() => setShowWizard(true)}
          onStartNewRun={() => setShowWizard(true)}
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
