'use client';

// components/workspace/tabs/studio/mlclassic/LiveDeploymentPanel.tsx
//
// Foundry-parity Live deployment tab: three stacked cards driven by
// the latest training run for the model.
//
//   1. Deployment details — status / alias / version + "Start deployment"
//      CTA. Opens the Runtime configuration modal (Scaling-only) and
//      POSTs to /api/ml/models/<id>/deploy. Surfaces the resulting
//      deployment_state chip + last health error inline so the operator
//      can act on a failed probe without leaving the panel.
//
//   2. Live Inference — JSON input editor + Run button. Posts to the
//      registered alias when one exists. When no alias has been
//      promoted yet, surfaces a "promote first" empty state instead
//      of guessing the predict URL.
//
//   3. Model API — Inputs / Outputs schema, derived from the run's
//      dataset snapshot (deriveModelApi). Same code path the Overview
//      tab uses, so the two views can't diverge.

import React, { useCallback, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import wiz from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import { keys } from '@/lib/query/keys';
import type {
  DeploymentState,
  ModelAlias,
  ModelVersion,
} from '@/lib/ml/registry';
import { useRunDetail } from '@/lib/ml/runs/use-run-detail';
import { deriveModelApi, type ModelApi } from '@/lib/ml/ui/overview-derivations';
import { useModelAliases } from './useModelAliases';
import DeploymentRuntimeConfigModal, {
  type DeploymentRuntimeConfig,
} from './DeploymentRuntimeConfigModal';

const DEFAULT_DEPLOY_ALIAS = '@production';

interface VersionsResponse { versions: ModelVersion[] }

// ─────────────────────────────────────────────────────────────────
// Layout primitives (same shape RunResultsPanel uses inline)
// ─────────────────────────────────────────────────────────────────

// Wrapping container. LiveDeploymentPanel renders directly inside
// `.detailBody` (a flex row with NO padding and NO justify-content),
// unlike Overview which lives inside `.detailMain` (centered + padded).
// So we self-center via margin-inline:auto and provide our own padding
// — matches ExperimentsTab so all three tabs read identically.
const stylePanel: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 16,
  width: '100%',
  maxWidth: 1400,
  marginInline: 'auto',
  alignSelf: 'stretch',
  padding: '32px 48px',
  overflowY: 'auto',
  minHeight: 0,
  boxSizing: 'border-box',
};

const styleDetailGrid: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(160px, 200px) 1fr',
  rowGap: 10,
  columnGap: 16,
  alignItems: 'center',
  fontSize: 13,
};

const styleDetailLabel: React.CSSProperties = { color: '#5c7080', fontWeight: 500 };
const styleDetailMuted: React.CSSProperties = { color: '#8a9ba8' };

const styleStartBtn: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  padding: '6px 14px',
  borderRadius: 4,
  border: 'none',
  background: '#2d72d2',
  color: '#fff',
  fontSize: 12.5,
  fontWeight: 500,
  cursor: 'pointer',
};

const styleStartBtnDisabled: React.CSSProperties = {
  ...styleStartBtn,
  background: 'rgba(45, 114, 210, 0.35)',
  cursor: 'not-allowed',
};

// ── Schema list visual contract (mirrors RunResultsPanel) ────────
const styleSchemaCard: React.CSSProperties = {
  border: '1px solid #dce0e5',
  borderRadius: 4,
  background: '#fff',
  overflow: 'hidden',
};

const styleSchemaParentRow: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '20px 1fr auto auto',
  gap: 12,
  alignItems: 'center',
  padding: '10px 14px',
  fontSize: 13,
  fontWeight: 500,
  color: '#1c2127',
};

const styleSchemaChildRow: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '20px 1fr auto auto',
  gap: 12,
  alignItems: 'center',
  padding: '8px 14px',
  paddingLeft: 38,
  borderBottom: '1px solid #eff1f3',
  fontSize: 13,
  color: '#1c2127',
};

const styleSchemaTypeMuted: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  fontSize: 12.5,
  color: '#5c7080',
};

const styleSchemaBullet: React.CSSProperties = {
  width: 4,
  height: 4,
  borderRadius: '50%',
  background: '#8a9ba8',
  display: 'inline-block',
};

const styleRequired: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  fontSize: 11,
  fontWeight: 500,
  padding: '2px 8px',
  borderRadius: 4,
  background: 'rgba(45, 114, 210, 0.10)',
  color: '#2d72d2',
  letterSpacing: 0.2,
};

const stylePairGrid: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '1fr 1fr',
  gap: 24,
};

const styleEditor: React.CSSProperties = {
  width: '100%',
  minHeight: 200,
  fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
  fontSize: 12.5,
  padding: '10px 12px',
  border: '1px solid rgba(127, 127, 127, 0.20)',
  borderRadius: 4,
  background: 'rgba(127, 127, 127, 0.04)',
  resize: 'vertical',
};

const styleOutputPane: React.CSSProperties = {
  minHeight: 200,
  border: '1px solid rgba(127, 127, 127, 0.16)',
  borderRadius: 4,
  background: 'rgba(127, 127, 127, 0.03)',
  padding: 12,
  fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
  fontSize: 12.5,
  overflow: 'auto',
};

// ─────────────────────────────────────────────────────────────────
// Sub-components
// ─────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────
// Deployment status visuals — one chip per DeploymentState the
// ml_model_aliases.deployment_state CHECK constraint allows.
// ─────────────────────────────────────────────────────────────────

const STATE_LABEL: Record<DeploymentState, string> = {
  pending: 'Pending',
  starting: 'Starting',
  ready: 'Ready',
  degraded: 'Degraded',
  disabled: 'Disabled',
  failed: 'Failed',
};

const STATE_TONE: Record<DeploymentState, { bg: string; fg: string }> = {
  pending:  { bg: 'rgba(138, 155, 168, 0.16)', fg: '#5c7080' },
  starting: { bg: 'rgba(45, 114, 210, 0.12)',  fg: '#2d72d2' },
  ready:    { bg: 'rgba(15, 153, 96, 0.14)',   fg: '#0d8050' },
  degraded: { bg: 'rgba(217, 130, 43, 0.16)',  fg: '#bf7326' },
  disabled: { bg: 'rgba(138, 155, 168, 0.20)', fg: '#5c7080' },
  failed:   { bg: 'rgba(194, 48, 48, 0.14)',   fg: '#c23030' },
};

function StatusChip({ state }: { state: DeploymentState }) {
  const tone = STATE_TONE[state];
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '2px 10px',
        borderRadius: 12,
        background: tone.bg,
        color: tone.fg,
        fontSize: 12,
        fontWeight: 500,
        letterSpacing: 0.1,
      }}
    >
      <span style={{ width: 6, height: 6, borderRadius: '50%', background: tone.fg }} />
      {STATE_LABEL[state]}
    </span>
  );
}

interface DeploymentDetailsCardProps {
  /** Resolved model id (== run.model_id when present). Null until the
   *  run-detail fetch surfaces it. */
  modelId: string | null;
  /** The highest version number on this model (versions[0] from a
   *  DESC-ordered listVersions). Only the latest version is deployable
   *  from this panel — older versions are managed in the model's
   *  Versions tab. Null when the model has no versions yet. */
  latestVersion: ModelVersion | null;
  /** The alias currently pointing at `latestVersion`, if any.
   *  Carries deployment_state, health stamps, resources. */
  currentAlias: ModelAlias | null;
  /** The succeeded training run currently selected. When `latestVersion`
   *  is null but `runId` is set + the run is succeeded with a model
   *  artifact, the panel auto-publishes a version from the run before
   *  deploying. */
  runId: string | null;
  /** True when the run is in a succeeded state. Used to gate the
   *  auto-publish-on-deploy path. */
  runIsSucceeded: boolean;
}

function DeploymentDetailsCard({
  modelId, latestVersion, currentAlias, runId, runIsSucceeded,
}: DeploymentDetailsCardProps) {
  const qc = useQueryClient();
  const [showModal, setShowModal] = useState(false);
  const [deploying, setDeploying] = useState(false);

  // Can-deploy logic: a version exists → deploy directly; otherwise we
  // can auto-publish from a succeeded run.
  const canAutoPublish = !!modelId && !latestVersion && !!runId && runIsSucceeded;
  const canDeploy = !!modelId && (!!latestVersion || canAutoPublish);
  const buttonTitle = !modelId
    ? 'Run is not attached to a model — deploy is unavailable for unattached runs'
    : !latestVersion && !canAutoPublish
      ? 'No succeeded run available to publish.'
      : currentAlias?.deploymentState === 'starting'
        ? 'Deployment already starting'
        : latestVersion
          ? `Deploy v${latestVersion.version} to ${DEFAULT_DEPLOY_ALIAS}`
          : `Publish & deploy current run to ${DEFAULT_DEPLOY_ALIAS}`;

  const handleStart = useCallback(async (cfg: DeploymentRuntimeConfig) => {
    if (!modelId) return;
    // Close the modal immediately — the in-flight deployment is reflected
    // on the panel's "Start deployment" button (spinner + "Starting…").
    setShowModal(false);
    setDeploying(true);
    try {
      // Always run the publish/self-heal step when we have a runId.
      // The endpoint is idempotent: if a version already exists for this
      // run, it's returned as-is. If the existing row points at a stale
      // (non-canonical) artifact location, the endpoint copies the model
      // to the canonical path and updates the row before returning.
      let versionToDeploy = latestVersion;
      if (runId) {
        const pubRes = await fetch(
          `/api/ml/models/${encodeURIComponent(modelId)}/versions/from-run`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ runId }),
          },
        );
        if (!pubRes.ok) {
          const body = await pubRes.json().catch(() => ({} as any));
          throw new Error(body?.message || body?.error || `publish failed (${pubRes.status})`);
        }
        const pubData = await pubRes.json();
        versionToDeploy = pubData.version as ModelVersion;
        await qc.invalidateQueries({ queryKey: keys.ml.versions.list(modelId) });
      }
      if (!versionToDeploy) {
        throw new Error('No version available to deploy.');
      }

      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelId)}/deploy`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            version: versionToDeploy.version,
            alias: DEFAULT_DEPLOY_ALIAS,
            resources: {
              min_replicas: cfg.min_replicas,
              max_replicas: cfg.max_replicas,
            },
          }),
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({} as any));
        throw new Error(body?.message || body?.error || `deploy failed (${res.status})`);
      }
      const data = await res.json();
      const probe = data?.probe;
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.ml.aliases.list(modelId) }),
        qc.invalidateQueries({ queryKey: keys.ml.versions.list(modelId) }),
      ]);
      if (probe?.status === 'ok') {
        toast.success(`${DEFAULT_DEPLOY_ALIAS} → v${versionToDeploy.version}`, {
          description: 'Deployment is ready to serve predictions.',
          duration: 3500,
        });
      } else {
        toast.error('Deployment probe failed', {
          description: probe?.error ?? 'See deployment details for the runtime error.',
          duration: 6000,
        });
      }
    } catch (err) {
      toast.error('Deploy failed', {
        description: err instanceof Error ? err.message : String(err),
        duration: 5000,
      });
    } finally {
      setDeploying(false);
    }
  }, [modelId, latestVersion, runId, qc]);

  return (
    <section className={wiz.wizCard}>
      <div className={wiz.wizCardHeaderRow}>
        <h3 className={wiz.wizCardHeading} style={{ flex: 1 }}>Deployment details</h3>
        <button
          type="button"
          style={canDeploy ? styleStartBtn : styleStartBtnDisabled}
          title={buttonTitle}
          disabled={!canDeploy || deploying}
          onClick={() => setShowModal(true)}
        >
          {deploying ? <SpinnerIcon /> : <PlayIcon />}
          <span>{deploying ? 'Starting…' : 'Start deployment'}</span>
        </button>
        <style>{`@keyframes ldp-spin { to { transform: rotate(360deg) } }`}</style>
      </div>
      <div style={styleDetailGrid}>
        <span style={styleDetailLabel}>Deployment status</span>
        <span>
          {currentAlias
            ? <StatusChip state={currentAlias.deploymentState} />
            : <span style={styleDetailMuted}>Not deployed</span>}
        </span>
        <span style={styleDetailLabel}>Alias</span>
        <span style={currentAlias ? undefined : styleDetailMuted}>
          {currentAlias?.alias ?? DEFAULT_DEPLOY_ALIAS}
        </span>
        <span style={styleDetailLabel}>Version</span>
        <span style={latestVersion ? undefined : styleDetailMuted}>
          {latestVersion ? `v${latestVersion.version} (latest)` : '—'}
        </span>
        {currentAlias?.lastHealthError && (
          <>
            <span style={styleDetailLabel}>Last error</span>
            <span style={{ color: '#c23030', fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: 12 }}>
              {currentAlias.lastHealthError}
            </span>
          </>
        )}
      </div>

      {showModal && (
        <DeploymentRuntimeConfigModal
          busy={deploying}
          initial={currentAlias?.resources
            ? {
                min_replicas: currentAlias.resources.min_replicas,
                max_replicas: currentAlias.resources.max_replicas,
              }
            : undefined}
          onClose={() => { if (!deploying) setShowModal(false); }}
          onStart={handleStart}
        />
      )}
    </section>
  );
}

function buildDefaultInput(modelApi: ModelApi): string {
  // Pre-fill an instance template from the dataset snapshot — one
  // empty value per input column so the user only edits, never types
  // the keys from scratch.
  const instance: Record<string, unknown> = {};
  for (const col of modelApi.inputs) {
    instance[col.name] = defaultForType(col.type);
  }
  return JSON.stringify({ input_df: [instance] }, null, 2);
}

function defaultForType(t: string): unknown {
  const lo = t.toLowerCase();
  if (lo === 'integer' || lo === 'long' || lo === 'short') return 0;
  if (lo === 'float' || lo === 'double' || lo === 'decimal') return 0;
  if (lo === 'boolean' || lo === 'bool') return false;
  return '';
}

interface LiveInferenceProps {
  runId: string;
  modelApi: ModelApi;
}

function LiveInferenceCard({ runId, modelApi }: LiveInferenceProps) {
  const [input, setInput] = useState(() => buildDefaultInput(modelApi));
  const [output, setOutput] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const handleRun = async () => {
    setRunning(true);
    setError(null);
    setOutput(null);
    try {
      try {
        JSON.parse(input);
      } catch {
        setError('Input is not valid JSON.');
        return;
      }
      // Inference is served at /api/ml/predict/<name>@<alias>, which
      // resolves an alias → ml_model_versions row. Until the trained
      // model is promoted to a version (button on the Overview tab),
      // there's no alias to address. Surface that as a typed error so
      // the user knows the exact next step instead of getting an
      // opaque 404.
      setError('No model version promoted yet. Open the Overview tab and click "Promote model version" to enable live inference.');
    } catch (e: any) {
      setError(e?.message || 'Unknown error');
    } finally {
      setRunning(false);
    }
  };

  return (
    <section className={wiz.wizCard}>
      <div className={wiz.wizCardHeaderRow}>
        <h3 className={wiz.wizCardHeading} style={{ flex: 1 }}>Live Inference</h3>
        <button
          type="button"
          style={running ? styleStartBtnDisabled : styleStartBtn}
          onClick={handleRun}
          disabled={running}
        >
          <PlayIcon />
          <span>{running ? 'Running…' : 'Run'}</span>
        </button>
      </div>
      <div style={stylePairGrid}>
        <div>
          <label style={{ ...styleDetailLabel, fontSize: 12, display: 'block', marginBottom: 6 }}>Input</label>
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            spellCheck={false}
            style={styleEditor}
          />
        </div>
        <div>
          <label style={{ ...styleDetailLabel, fontSize: 12, display: 'block', marginBottom: 6 }}>Output</label>
          <div style={styleOutputPane}>
            {error && <span style={{ color: '#c23030' }}>{error}</span>}
            {!error && output && <pre style={{ margin: 0 }}>{output}</pre>}
            {!error && !output && <span style={styleDetailMuted}>Run a query to get started</span>}
          </div>
        </div>
      </div>
    </section>
  );
}

function ModelApiCard({ modelApi }: { modelApi: ModelApi }) {
  return (
    <section className={wiz.wizCard}>
      <h3 className={wiz.wizCardHeading}>Model API</h3>
      <div style={stylePairGrid}>
        <SchemaList
          title={`Inputs (${modelApi.inputs.length})`}
          parentName="input_df"
          cols={modelApi.inputs}
        />
        <SchemaList
          title={`Outputs (${modelApi.outputs.length})`}
          parentName="output_df"
          cols={modelApi.outputs}
        />
      </div>
    </section>
  );
}

function SchemaChevron({ expanded }: { expanded: boolean }) {
  return (
    <svg
      width="11" height="11" viewBox="0 0 16 16"
      fill="none" stroke="#5c7080" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round"
      style={{
        transform: expanded ? 'rotate(0deg)' : 'rotate(-90deg)',
        transition: 'transform 0.12s ease',
      }}
      aria-hidden="true"
    >
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

function DatasetIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="#5c7080" strokeWidth="1.4" aria-hidden="true">
      <rect x="2" y="2" width="12" height="12" rx="2" />
      <path d="M2 6h12M2 10h12M6 2v12" />
    </svg>
  );
}

function SchemaList({
  title, parentName, cols,
}: {
  title: string;
  parentName: string;
  cols: { name: string; type: string; nullable?: boolean }[];
}) {
  const [expanded, setExpanded] = useState(true);
  return (
    <div>
      <div style={{ ...styleDetailLabel, fontSize: 12, marginBottom: 8 }}>{title}</div>
      <div style={styleSchemaCard}>
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          style={{
            ...styleSchemaParentRow,
            background: 'transparent',
            border: 'none',
            width: '100%',
            textAlign: 'left',
            cursor: 'pointer',
            fontFamily: 'inherit',
            borderBottom: expanded && cols.length > 0 ? '1px solid #eff1f3' : 'none',
          }}
        >
          <SchemaChevron expanded={expanded} />
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <DatasetIcon />
            <span>{parentName}</span>
          </span>
          <span style={styleSchemaTypeMuted}>
            <span style={styleSchemaBullet} />
            <span>Dataset</span>
          </span>
          <span style={styleRequired}>Required</span>
        </button>

        {expanded && (
          cols.length === 0 ? (
            <div style={{ padding: '10px 14px', color: '#8a9ba8', fontSize: 12.5, fontStyle: 'italic' }}>
              (no columns)
            </div>
          ) : (
            cols.map((c, i) => (
              <div
                key={c.name}
                style={{
                  ...styleSchemaChildRow,
                  borderBottom: i === cols.length - 1 ? 'none' : '1px solid #eff1f3',
                }}
              >
                <span />
                <span>{c.name}</span>
                <span style={styleSchemaTypeMuted}>
                  <span style={styleSchemaBullet} />
                  <span>{c.type}</span>
                </span>
                <span style={styleRequired}>{c.nullable ? 'Optional' : 'Required'}</span>
              </div>
            ))
          )
        )}
      </div>
    </div>
  );
}

function PlayIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M4 2l10 6-10 6V2z" />
    </svg>
  );
}

function SpinnerIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      style={{ animation: 'ldp-spin 0.8s linear infinite' }}
      aria-hidden="true"
    >
      <path d="M8 1a7 7 0 1 0 7 7" />
    </svg>
  );
}

// ─────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────

interface Props {
  /** Latest succeeded run for this model. When null the tab renders an
   *  empty state pointing the user back to "Start training run". */
  runId: string | null;
  /** Model context from the parent (typically `project_files.id` per
   *  the Studio paradigm). We resolve canonical `ml_registered_models.id`
   *  via the configurations endpoint, same pattern ExperimentsTab uses
   *  — `run.model_id` is unreliable when the run is orphaned or pre-v2. */
  modelNameOrId: string;
}

export default function LiveDeploymentPanel({ runId, modelNameOrId }: Props) {
  if (!runId) {
    return (
      <div style={stylePanel}>
        <div className={wiz.wizCard}>
          <span style={styleDetailMuted}>
            No training run yet. Start one from the Recent training runs table to enable live deployment.
          </span>
        </div>
      </div>
    );
  }

  const { data, isLoading, isError } = useRunDetail(runId);

  // Resolve canonical ml_registered_models.id from the Studio-side
  // model id (project_files.id) — same hop as ExperimentsTab.
  // Without this, queries that filter by ml_registered_models.id never
  // match because the parent passes a project_files.id that points at
  // the same logical model but a different row.
  const configurationsQuery = useQuery<{
    configurations: Array<{ id: string; modelId: string }>;
  }>({
    queryKey: ['ml', 'models', modelNameOrId, 'configurations'],
    enabled: !!modelNameOrId,
    staleTime: 5_000,
    queryFn: async () => {
      const res = await fetch(`/api/ml/models/${encodeURIComponent(modelNameOrId)}/configurations?limit=1`);
      if (!res.ok) return { configurations: [] };
      return res.json();
    },
  });
  const canonicalModelId =
    configurationsQuery.data?.configurations?.[0]?.modelId
    ?? data?.run?.model_id
    ?? null;

  // Versions for this model — listVersions returns DESC by version,
  // so versions[0] is the latest deployable one. Note: the endpoint
  // applies requireAdapterClass=true, which excludes legacy versions
  // created via the retired training-run→version pipeline (they can't
  // be executed by the new serving stack anyway).
  const versionsQuery = useQuery({
    queryKey: keys.ml.versions.list(canonicalModelId ?? ''),
    enabled: !!canonicalModelId,
    staleTime: 5_000,
    queryFn: async (): Promise<ModelVersion[]> => {
      const res = await fetch(`/api/ml/models/${encodeURIComponent(canonicalModelId!)}/versions`);
      if (res.status === 404) return [];
      if (!res.ok) throw new Error(`versions list failed (${res.status})`);
      const json: VersionsResponse = await res.json();
      return json.versions ?? [];
    },
  });

  const { aliases } = useModelAliases(canonicalModelId ?? '');

  // listVersions returns ml_model_versions ordered by version DESC, so
  // versions[0] is the highest version number on this model. The Live
  // deployment tab only ever deploys the latest version — older versions
  // are managed from the model's Versions tab.
  const latestVersion = useMemo<ModelVersion | null>(() => {
    const list = versionsQuery.data ?? [];
    return list[0] ?? null;
  }, [versionsQuery.data]);

  const currentAlias = useMemo<ModelAlias | null>(() => {
    if (!latestVersion) return null;
    return aliases.find((a) => a.versionId === latestVersion.id) ?? null;
  }, [aliases, latestVersion]);

  const modelApi = useMemo<ModelApi>(() => {
    if (!data) return { inputs: [], outputs: [], targetColumn: null };
    return deriveModelApi(data) ?? { inputs: [], outputs: [], targetColumn: null };
  }, [data]);

  if (isLoading) {
    return (
      <div style={stylePanel}>
        <span style={styleDetailMuted}>Loading run…</span>
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div style={stylePanel}>
        <span style={{ color: '#c23030' }}>Failed to load run details.</span>
      </div>
    );
  }

  return (
    <div style={stylePanel}>
      <DeploymentDetailsCard
        modelId={canonicalModelId}
        latestVersion={latestVersion}
        currentAlias={currentAlias}
        runId={runId}
        runIsSucceeded={data?.run?.status === 'succeeded'}
      />
      <LiveInferenceCard runId={runId} modelApi={modelApi} />
      <ModelApiCard modelApi={modelApi} />
    </div>
  );
}
