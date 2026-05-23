'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import CreateMLModelModal, { type CreatedMLModel } from './CreateMLModelModal';
import MLModelWizard from './MLModelWizard';
import MLModelOverview, { type TrainingRun } from './MLModelOverview';
import MLModelDetail from './MLModelDetail';
import styles from './mlclassic.module.css';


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
  const [trainingRuns, setTrainingRuns] = useState<TrainingRun[]>([]);
  const [showWizard, setShowWizard] = useState(false);
  const [showModelDetail, setShowModelDetail] = useState(false);
  const [devError, setDevError] = useState<string | null>(null);
  const devScratchRef = useRef<CreatedMLModel | null>(null);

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
    setTrainingRuns([]);
    setShowWizard(false);
    setShowModelDetail(false);
  }, []);

  const handleRunSubmitted = useCallback((run: TrainingRun) => {
    setTrainingRuns((prev) => [run, ...prev]);
    setShowWizard(false);
    setShowModelDetail(false);
  }, []);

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
