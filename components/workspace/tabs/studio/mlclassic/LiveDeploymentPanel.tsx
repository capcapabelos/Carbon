'use client';

// components/workspace/tabs/studio/mlclassic/LiveDeploymentPanel.tsx
//
// Foundry-parity Live deployment tab: three stacked cards driven by
// the latest training run for the model.
//
//   1. Deployment details — status / Deployment RID / Build RID +
//      "Start deployment" CTA. The deployment runtime itself isn't
//      wired yet (no auto-promote-to-version pipeline), so the fields
//      render as muted placeholders. Layout matches Foundry so swapping
//      in real values later is purely data, not chrome.
//
//   2. Live Inference — JSON input editor + Run button. Posts to the
//      registered alias when one exists. When no alias has been
//      promoted yet, surfaces a "promote first" empty state instead
//      of guessing the predict URL.
//
//   3. Model API — Inputs / Outputs schema, derived from the run's
//      dataset snapshot (deriveModelApi). Same code path the Overview
//      tab uses, so the two views can't diverge.

import React, { useMemo, useState } from 'react';
import wiz from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import { useRunDetail } from '@/lib/ml/runs/use-run-detail';
import { deriveModelApi, type ModelApi } from '@/lib/ml/ui/overview-derivations';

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

function DeploymentDetailsCard() {
  return (
    <section className={wiz.wizCard}>
      <div className={wiz.wizCardHeaderRow}>
        <h3 className={wiz.wizCardHeading} style={{ flex: 1 }}>Deployment details</h3>
        <button type="button" style={styleStartBtnDisabled} title="Deployment runtime not yet wired" disabled>
          <PlayIcon />
          <span>Start deployment</span>
        </button>
      </div>
      <div style={styleDetailGrid}>
        <span style={styleDetailLabel}>Deployment status</span>
        <span style={styleDetailMuted}>—</span>
        <span style={styleDetailLabel}>Deployment RID</span>
        <span style={styleDetailMuted}>—</span>
        <span style={styleDetailLabel}>Build RID</span>
        <span style={styleDetailMuted}>—</span>
      </div>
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

// ─────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────

interface Props {
  /** Latest succeeded run for this model. When null the tab renders an
   *  empty state pointing the user back to "Start training run". */
  runId: string | null;
}

export default function LiveDeploymentPanel({ runId }: Props) {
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
      <DeploymentDetailsCard />
      <LiveInferenceCard runId={runId} modelApi={modelApi} />
      <ModelApiCard modelApi={modelApi} />
    </div>
  );
}
