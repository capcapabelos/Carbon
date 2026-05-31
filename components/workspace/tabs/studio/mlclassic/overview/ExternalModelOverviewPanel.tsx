'use client';

// components/workspace/tabs/studio/mlclassic/overview/ExternalModelOverviewPanel.tsx
//
// External-version Overview content. Foundry-parity counterpart to
// RunResultsPanel for models whose backend is a user-hosted HTTP
// endpoint instead of an artifact we trained.
//
// Display contract — mirrors RunResultsPanel's card stack so the
// chrome (borders, padding, dark mode, max-width) feels identical
// across native and external models:
//
//   1. Using this model       — Pipeline reference + Live inference CTA
//   2. Model API              — Inputs / Outputs from signature.* (often
//                                 empty for external: schema declaration
//                                 is optional in the connect flow)
//   3. Connected endpoint     — URL + method + auth type + custom headers
//   4. Version notes          — version number, lineage timestamps,
//                                 source identifier
//
// What we deliberately DON'T render here (vs RunResultsPanel):
//   • Files                   — we don't host artifacts for external
//   • Phase timeline          — there's no training timeline to show
//   • Headline metric         — no training metric snapshot exists
//
// All sub-sections derive from props (no fetches). The parent
// (MLModelDetail) feeds the model + latestVersion + alias state
// already resolved upstream.

import React from 'react';
import { toast } from 'sonner';
import wiz from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import type { ModelVersion } from '@/lib/ml/registry';
import { UsingThisModelCard } from './RunResultsPanel';
import s from '../mlModelWizard.module.css';


// ──────────────────────────────────────────────────────────────────
// Props
// ──────────────────────────────────────────────────────────────────


interface Props {
  modelName:        string;
  modelDescription: string | null;
  latestVersion:    ModelVersion;
  /** Canonical alias name when one is bound to the latest version
   *  (e.g. `production`). Null when no alias points here yet. */
  aliasName:        string | null;
  /** Navigation hook into the Live deployment tab — the Live inference
   *  CTA triggers it so the user lands on the playground card. */
  onNavigateToLiveDeployment?: () => void;
  /** Navigation hook into the External endpoints tab — the
   *  "Configure another endpoint" CTA routes there. */
  onNavigateToExternalEndpoints?: () => void;
}


// ──────────────────────────────────────────────────────────────────
// Component
// ──────────────────────────────────────────────────────────────────


export default function ExternalModelOverviewPanel({
  modelName,
  modelDescription,
  latestVersion,
  aliasName,
  onNavigateToLiveDeployment,
  onNavigateToExternalEndpoints,
}: Props) {
  return (
    <div style={stylePanel}>
      {/* Card 1 — same component the trained-model Overview renders.
          runId is null (no training run anchored this), modelId is the
          registry id of the parent model. The dual CTAs + Pipeline /
          Python transforms subtabs work identically; the bootstrap
          spec just skips the runId pointer. */}
      <UsingThisModelCard
        runId={null}
        modelId={latestVersion.modelId}
        onNavigateToLiveDeployment={onNavigateToLiveDeployment}
      />

      <ReferenceCard
        modelName={modelName}
        aliasName={aliasName}
      />

      <ModelApiCard version={latestVersion} />

      <ConnectedEndpointCard
        version={latestVersion}
        onNavigateToExternalEndpoints={onNavigateToExternalEndpoints}
      />

      <VersionNotesCard
        version={latestVersion}
        modelDescription={modelDescription}
      />
    </div>
  );
}


// ──────────────────────────────────────────────────────────────────
// Card chrome — same shape as RunResultsPanel's <Card>
// ──────────────────────────────────────────────────────────────────


function Card({
  title, hint, action, children,
}: {
  title: string;
  hint?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className={wiz.wizCard}>
      <div className={wiz.wizCardHeaderRow}>
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
          <h3 className={wiz.wizCardHeading}>{title}</h3>
          {hint && <span style={styleHint}>{hint}</span>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}


// ──────────────────────────────────────────────────────────────────
// 1. Using this model
// ──────────────────────────────────────────────────────────────────


function ReferenceCard({
  modelName, aliasName,
}: {
  modelName: string;
  aliasName: string | null;
}) {
  const aliasOrPlaceholder = aliasName ?? 'production';
  const reference = `${modelName}@${aliasOrPlaceholder}`;
  const sdkSnippet =
    `from node.ml import predict\n\n`
    + `predict("${reference}", instances=[{ "x": 0.9, "y": 0.8 }])`;
  const curlSnippet =
    `curl -X POST https://<your-node-host>/api/ml/predict/${encodeURIComponent(reference)} \\\n`
    + `  -H "Content-Type: application/json" \\\n`
    + `  -d '{"instances":[{"x":0.9,"y":0.8}]}'`;

  const copyToClipboard = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copied`, { duration: 1500 });
    } catch {
      toast.error(`Could not copy ${label}`);
    }
  };

  return (
    <Card
      title="Direct reference"
      hint="Address this model by name@alias from any SDK call or HTTP client."
    >
      <div style={styleReferenceRow}>
        <code style={styleReferenceCode}>{reference}</code>
        <button
          type="button"
          style={styleCopyBtn}
          onClick={() => copyToClipboard(reference, 'Reference')}
        >
          Copy reference
        </button>
        {!aliasName && (
          <span style={styleReferenceWarn}>
            ⚠ No alias bound yet — promote a version to <code>@{aliasOrPlaceholder}</code> first
          </span>
        )}
      </div>

      <div style={styleSnippetRow}>
        <SnippetBlock
          label="Python SDK"
          code={sdkSnippet}
          onCopy={() => copyToClipboard(sdkSnippet, 'SDK snippet')}
        />
        <SnippetBlock
          label="cURL"
          code={curlSnippet}
          onCopy={() => copyToClipboard(curlSnippet, 'cURL snippet')}
        />
      </div>
    </Card>
  );
}


function SnippetBlock({
  label, code, onCopy,
}: { label: string; code: string; onCopy: () => void }) {
  return (
    <div style={styleSnippetBlock}>
      <div style={styleSnippetHeader}>
        <span style={styleSnippetLabel}>{label}</span>
        <button type="button" style={styleSnippetCopy} onClick={onCopy}>copy</button>
      </div>
      <pre style={styleSnippetPre}>{code}</pre>
    </div>
  );
}


// ──────────────────────────────────────────────────────────────────
// 2. Model API
// ──────────────────────────────────────────────────────────────────


function ModelApiCard({ version }: { version: ModelVersion }) {
  const inputs = version.signature?.inputs ?? [];
  const outputs = version.signature?.outputs ?? [];

  return (
    <Card
      title="Model API"
      hint={
        inputs.length === 0 && outputs.length === 0
          ? 'Schema not declared at connect time. Your endpoint defines what it accepts and returns; declare a signature later for drift detection.'
          : undefined
      }
    >
      <div style={styleApiGrid}>
        <ApiColumn label="Inputs" fields={inputs} emptyHint="(no inputs declared)" />
        <ApiColumn label="Outputs" fields={outputs} emptyHint="(no outputs declared)" />
      </div>
    </Card>
  );
}


function ApiColumn({
  label, fields, emptyHint,
}: {
  label: string;
  fields: ReadonlyArray<{ name: string; type: string; optional?: boolean }>;
  emptyHint: string;
}) {
  return (
    <div style={styleApiColumn}>
      <div style={styleApiColumnHeader}>
        <span style={styleApiColumnLabel}>{label}</span>
        <span style={styleApiColumnCount}>({fields.length})</span>
      </div>
      {fields.length === 0 ? (
        <div style={styleApiEmpty}>{emptyHint}</div>
      ) : (
        <ul style={styleApiList}>
          {fields.map((f) => (
            <li key={f.name} style={styleApiRow}>
              <span style={styleApiFieldName}>{f.name}</span>
              <span style={styleApiFieldType}>{f.type}</span>
              {f.optional && <span style={styleApiOptional}>optional</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}


// ──────────────────────────────────────────────────────────────────
// 3. Connected endpoint
// ──────────────────────────────────────────────────────────────────


function ConnectedEndpointCard({
  version, onNavigateToExternalEndpoints,
}: {
  version: ModelVersion;
  onNavigateToExternalEndpoints?: () => void;
}) {
  const cfg = version.externalConfig;
  const url = cfg?.url ?? '—';
  const method = cfg?.method ?? 'POST';
  const authType = cfg?.authType ? cfg.authType : 'none';
  const headers = cfg?.headers ?? {};
  const headerCount = Object.keys(headers).length;

  return (
    <Card
      title="Connected endpoint"
      hint="The hosted endpoint this version targets. Auth token is encrypted at rest and never returned to the UI."
      action={
        onNavigateToExternalEndpoints && (
          <button
            type="button"
            style={styleHeaderLink}
            onClick={onNavigateToExternalEndpoints}
          >
            Manage endpoints →
          </button>
        )
      }
    >
      <div style={styleKvList}>
        <KvRow label="URL"      value={<code style={styleKvCode}>{url}</code>} />
        <KvRow label="Method"   value={<code style={styleKvCode}>{method}</code>} />
        <KvRow label="Auth"     value={<span style={styleKvChip}>{authType}</span>} />
        <KvRow
          label="Custom headers"
          value={
            headerCount === 0
              ? <span style={styleKvMuted}>none</span>
              : <span>{headerCount} header{headerCount === 1 ? '' : 's'}</span>
          }
        />
      </div>
    </Card>
  );
}


function KvRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div style={styleKvRow}>
      <span style={styleKvLabel}>{label}</span>
      <span style={styleKvValue}>{value}</span>
    </div>
  );
}


// ──────────────────────────────────────────────────────────────────
// 4. Version notes
// ──────────────────────────────────────────────────────────────────


function VersionNotesCard({
  version, modelDescription,
}: {
  version: ModelVersion;
  modelDescription: string | null;
}) {
  return (
    <Card title="Version notes">
      <div style={styleKvList}>
        <KvRow label="Version"     value={<code style={styleKvCode}>v{version.version}</code>} />
        <KvRow label="Stage"       value={<span style={styleKvChip}>{version.stage}</span>} />
        <KvRow label="Source"      value={<span style={styleKvChip}>{version.externalMode === 'runner' ? 'external (notebook adapter)' : 'external (HTTP proxy)'}</span>} />
        <KvRow label="Created"     value={new Date(version.createdAt).toLocaleString()} />
        <KvRow label="Updated"     value={new Date(version.updatedAt).toLocaleString()} />
        {modelDescription && (
          <KvRow
            label="Model description"
            value={<span style={styleKvMuted}>{modelDescription}</span>}
          />
        )}
      </div>
    </Card>
  );
}


// ──────────────────────────────────────────────────────────────────
// Styles
// ──────────────────────────────────────────────────────────────────


const stylePanel: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 16,
  width: '100%',
  maxWidth: 1400,
  alignSelf: 'stretch',
  overflowY: 'auto',
  minHeight: 0,
};

const styleHint: React.CSSProperties = {
  fontSize: 12,
  color: 'var(--ws-text-tertiary)',
  marginTop: 2,
};

const styleReferenceRow: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 10,
  marginTop: 8,
  flexWrap: 'wrap',
};

const styleReferenceCode: React.CSSProperties = {
  padding: '6px 12px',
  background: 'var(--ws-bg-subtle)',
  border: '1px solid var(--ws-border-light)',
  borderRadius: 4,
  fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
  fontSize: 13,
  color: 'var(--ws-text)',
};

const styleReferenceWarn: React.CSSProperties = {
  fontSize: 11.5,
  color: 'var(--ws-accent-amber)',
};

const styleSnippetRow: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '1fr 1fr',
  gap: 12,
  marginTop: 16,
};

const styleSnippetBlock: React.CSSProperties = {
  border: '1px solid var(--ws-border-light)',
  borderRadius: 4,
  background: 'var(--ws-bg-subtle)',
  overflow: 'hidden',
};

const styleSnippetHeader: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  padding: '6px 10px',
  borderBottom: '1px solid var(--ws-border-light)',
  background: 'var(--ws-bg-subtle)',
};

const styleSnippetLabel: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 600,
  letterSpacing: 0.3,
  textTransform: 'uppercase',
  color: 'var(--ws-text-secondary)',
};

const styleSnippetCopy: React.CSSProperties = {
  border: 'none',
  background: 'transparent',
  color: 'var(--ws-text-secondary)',
  fontSize: 11,
  cursor: 'pointer',
  textDecoration: 'underline',
};

const styleSnippetPre: React.CSSProperties = {
  margin: 0,
  padding: 10,
  fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
  fontSize: 12,
  color: 'var(--ws-text)',
  whiteSpace: 'pre',
  overflowX: 'auto',
};

const styleFooterCtaRow: React.CSSProperties = {
  marginTop: 16,
  display: 'flex',
  justifyContent: 'flex-end',
};

const stylePrimaryBtn: React.CSSProperties = {
  padding: '7px 16px',
  borderRadius: 4,
  border: '1px solid var(--ws-accent-primary)',
  background: 'var(--ws-accent-primary)',
  color: 'var(--ws-text-on-accent)',
  fontSize: 12.5,
  fontWeight: 500,
  fontFamily: 'inherit',
  cursor: 'pointer',
};

const styleCopyBtn: React.CSSProperties = {
  padding: '6px 12px',
  borderRadius: 4,
  border: '1px solid var(--ws-border-strong)',
  background: 'var(--ws-bg-elevated)',
  color: 'var(--ws-text)',
  fontSize: 12,
  fontFamily: 'inherit',
  cursor: 'pointer',
};

const styleHeaderLink: React.CSSProperties = {
  padding: 0,
  border: 'none',
  background: 'transparent',
  color: 'var(--ws-accent-primary)',
  fontSize: 12,
  fontFamily: 'inherit',
  cursor: 'pointer',
};

const styleApiGrid: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '1fr 1fr',
  gap: 16,
  marginTop: 8,
};

const styleApiColumn: React.CSSProperties = {
  border: '1px solid var(--ws-border-light)',
  borderRadius: 4,
  overflow: 'hidden',
};

const styleApiColumnHeader: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 4,
  padding: '8px 12px',
  background: 'var(--ws-bg-subtle)',
  borderBottom: '1px solid var(--ws-border-light)',
};

const styleApiColumnLabel: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  color: 'var(--ws-text)',
};

const styleApiColumnCount: React.CSSProperties = {
  fontSize: 11.5,
  color: 'var(--ws-text-tertiary)',
};

const styleApiList: React.CSSProperties = {
  margin: 0,
  padding: 0,
  listStyle: 'none',
};

const styleApiRow: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 10,
  padding: '8px 12px',
  borderBottom: '1px solid var(--ws-bg-subtle)',
};

const styleApiFieldName: React.CSSProperties = {
  fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
  fontSize: 12.5,
  color: 'var(--ws-text)',
  flex: 1,
};

const styleApiFieldType: React.CSSProperties = {
  fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
  fontSize: 11.5,
  color: 'var(--ws-text-secondary)',
};

const styleApiOptional: React.CSSProperties = {
  fontSize: 10.5,
  padding: '1px 6px',
  borderRadius: 8,
  background: 'var(--ws-bg-subtle)',
  color: 'var(--ws-text-secondary)',
  textTransform: 'uppercase',
  letterSpacing: 0.3,
};

const styleApiEmpty: React.CSSProperties = {
  padding: '12px 14px',
  fontSize: 12,
  fontStyle: 'italic',
  color: 'var(--ws-text-tertiary)',
};

const styleKvList: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  marginTop: 8,
};

const styleKvRow: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '160px 1fr',
  alignItems: 'center',
  padding: '6px 0',
  borderBottom: '1px solid var(--ws-bg-subtle)',
};

const styleKvLabel: React.CSSProperties = {
  fontSize: 12,
  color: 'var(--ws-text-secondary)',
};

const styleKvValue: React.CSSProperties = {
  fontSize: 12.5,
  color: 'var(--ws-text)',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
};

const styleKvCode: React.CSSProperties = {
  fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
  fontSize: 12,
  color: 'var(--ws-text)',
};

const styleKvChip: React.CSSProperties = {
  fontSize: 11,
  padding: '2px 8px',
  borderRadius: 10,
  background: 'var(--ws-bg-subtle)',
  color: 'var(--ws-text-secondary)',
};

const styleKvMuted: React.CSSProperties = {
  fontSize: 12,
  color: 'var(--ws-text-tertiary)',
  fontStyle: 'italic',
};

// Reference `s` so importing it isn't a dead import — keeps the
// module's chrome aligned with the rest of the studio's CSS scope
// even if it's not currently used in JSX.
void s;
