'use client';

import React, { useState, useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { keys } from '@/lib/query/keys';
import type { ModelAlias, ModelVersion } from '@/lib/ml/registry';
import c from './containerImages.module.css';
import ConnectContainerEndpointModal from './ConnectContainerEndpointModal';

// ─────────────────────────────────────────────────────────────────────
// ContainerEndpointTab — replaces the old ContainerImagesTab (which
// promised "push your Docker image to our registry" but was cosmetic).
//
// New paradigm: the user runs their container wherever they already
// run things (AWS, Railway, Modal, their own laptop with a tunnel).
// They expose a predict endpoint over HTTPS. Node registers a version
// with source_type='external' + external_config, and the
// /api/ml/predict/<name>@<alias> route proxies inference calls through
// to that endpoint. Hosting boundary stays on the user's side, which
// is what mid-enterprise InfoSec actually wants.
//
// Two sections:
//   1. Endpoint contract — read-only block stating the wire format the
//      user's container must implement. Copyable curl example.
//   2. Configured endpoints — list of versions with source_type
//      ='external' for this model. Polls every 20s so a newly-created
//      version appears without manual refresh.
//
// CSS lives in containerImages.module.css until Phase E renames the
// stylesheet alongside the tab. Class names re-used: .tab, .section,
// .sectionTitle, .sectionDesc, .card, .cardPadded, .cardHeader,
// .cardHeaderTitle, .cardHeaderCount, .cardHeaderCta, .codeBlockWrap,
// .codeBlock, .codeBlockCopy, .kw, .str, .ph, .imagesEmpty,
// .imagesEmptyText, .imagesEmptyIcon.
// ─────────────────────────────────────────────────────────────────────

interface Props {
  /** Model name OR id — accepted by both /api/ml/models/[nameOrId]
   *  shapes so the parent can pass whichever it has on hand. */
  modelNameOrId: string;
  /** Display name from the wizard's draft artifact. Forwarded to the
   *  Connect modal so the backend can lazily create the
   *  `ml_registered_models` row when the draft hasn't been persisted
   *  yet (the wizard only creates the project_files row up front). */
  modelName?: string;
  /** Optional description from the wizard draft. Same purpose as
   *  `modelName` — only consumed by the lazy-create branch on the
   *  backend; ignored if the model already exists. */
  modelDescription?: string;
  /** Forwarded to the ConnectContainerEndpointModal so the success
   *  toast can offer a "Deploy →" CTA. Optional: omit when this tab is
   *  embedded in a context without a tab switcher (storybook, tests). */
  onNavigateToLiveDeployment?: () => void;
}


const POLL_INTERVAL_MS = 20_000;


export default function ContainerEndpointTab({
  modelNameOrId, modelName, modelDescription, onNavigateToLiveDeployment,
}: Props) {
  const [createOpen, setCreateOpen] = useState(false);
  const qc = useQueryClient();

  // Versions list — filtered client-side to source_type='external' so
  // notebook-imported / wizard-trained versions stay scoped to their
  // own surfaces (Versions list, Live deployment). The server-side
  // listVersions filter already returns externals (Phase B backend
  // tweak); we project to just the external ones for this tab.
  const versionsQuery = useQuery<ModelVersion[]>({
    queryKey: keys.ml.versions.list(modelNameOrId),
    enabled: !!modelNameOrId,
    refetchInterval: POLL_INTERVAL_MS,
    staleTime: 10_000,
    queryFn: async () => {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelNameOrId)}/versions`,
      );
      if (!res.ok) throw new Error(`versions fetch ${res.status}`);
      const json = await res.json();
      return (json.versions ?? []) as ModelVersion[];
    },
  });

  // Aliases bound to ANY version of this model. Lets each EndpointRow
  // render a "production" / "staging" chip when an alias points at it
  // and adapt the promote button (already-bound → disabled+checked,
  // else → "Set as @production").
  const aliasesQuery = useQuery<ModelAlias[]>({
    queryKey: keys.ml.aliases.list(modelNameOrId),
    enabled: !!modelNameOrId,
    refetchInterval: POLL_INTERVAL_MS,
    staleTime: 10_000,
    queryFn: async () => {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelNameOrId)}/aliases`,
      );
      if (!res.ok) throw new Error(`aliases fetch ${res.status}`);
      const json = await res.json();
      return (json.aliases ?? []) as ModelAlias[];
    },
  });

  // versionId → list of alias names bound to it. Used by EndpointRow
  // to render alias chips + drive the promote button's state.
  const aliasesByVersion = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const a of aliasesQuery.data ?? []) {
      const list = map.get(a.versionId) ?? [];
      list.push(a.alias);
      map.set(a.versionId, list);
    }
    return map;
  }, [aliasesQuery.data]);

  const refetchVersionsAndAliases = useCallback(() => {
    void versionsQuery.refetch();
    void aliasesQuery.refetch();
    void qc.invalidateQueries({ queryKey: keys.ml.aliases.list(modelNameOrId) });
  }, [versionsQuery, aliasesQuery, qc, modelNameOrId]);

  const externalVersions = (versionsQuery.data ?? []).filter(
    (v) => v.sourceType === 'external',
  );

  const handleCopyCurl = async () => {
    const snippet = [
      'curl -X POST https://your-host.example.com/predict \\',
      '  -H "Content-Type: application/json" \\',
      '  -H "Authorization: Bearer $YOUR_TOKEN" \\',
      '  -d \'{"instances":[{"feature_a":1.2,"feature_b":"x"}]}\'',
    ].join('\n');
    try {
      await navigator.clipboard.writeText(snippet);
      toast.success('Example copied to clipboard', { duration: 2000 });
    } catch {
      toast.error('Could not copy example');
    }
  };

  return (
    <div className={c.tab}>

      {/* ── Section 1: Endpoint contract ─────────────────────────── */}
      <div className={c.section}>
        <h3 className={c.sectionTitle}>Endpoint contract</h3>
        <p className={c.sectionDesc}>
          Your container must expose an HTTP <code>POST</code> endpoint that accepts a JSON
          batch of instances and returns predictions in the shape below. Node proxies inference
          calls through this contract — there&apos;s no SDK to install, no shape transformation
          to write.
        </p>

        <div className={`${c.card} ${c.cardPadded}`}>
          <div className={c.codeBlockWrap}>
            <pre className={c.codeBlock}>
              <code>
                <span className={c.kw}>POST</span>{' '}<span className={c.str}>{'https://<your-host>/predict'}</span>{'\n'}
                Content-Type: <span className={c.str}>application/json</span>{'\n'}
                Authorization: <span className={c.str}>{'Bearer <token>'}</span>{'  '}<span className={c.ph}>{'# optional'}</span>{'\n'}
                {'\n'}
                <span className={c.ph}># Request body</span>{'\n'}
                {'{\n'}
                {'  '}<span className={c.str}>{'"instances"'}</span>: [{'\n'}
                {'    '}{'{ '}<span className={c.str}>{'"feature_a"'}</span>: 1.2, <span className={c.str}>{'"feature_b"'}</span>: <span className={c.str}>{'"x"'}</span>{' }'},{'\n'}
                {'    '}...{'\n'}
                {'  '}]{'\n'}
                {'}\n'}
                {'\n'}
                <span className={c.ph}># Response (200 OK)</span>{'\n'}
                {'{\n'}
                {'  '}<span className={c.str}>{'"predictions"'}</span>: [0.87, 0.12, ...]{'\n'}
                {'}'}
              </code>
            </pre>
            <button
              type="button"
              className={c.codeBlockCopy}
              onClick={handleCopyCurl}
              aria-label="Copy curl example"
              title="Copy curl example"
            >
              <ClipboardIcon />
            </button>
          </div>
        </div>
      </div>

      {/* ── Section 2: Configured endpoints ─────────────────────── */}
      <div className={c.section}>
        <h3 className={c.sectionTitle}>Configured endpoints</h3>
        <p className={c.sectionDesc}>
          External endpoints registered as versions of this model. Each one can be promoted
          to an alias (e.g. <code>@production</code>) the same way a notebook-imported version is.
        </p>

        <div className={c.card}>
          <div className={c.cardHeader}>
            <span className={c.cardHeaderTitle}>
              Available endpoints
              <span className={c.cardHeaderCount}>({externalVersions.length})</span>
            </span>
            <button
              type="button"
              className={c.cardHeaderCta}
              onClick={() => setCreateOpen(true)}
            >
              <PlusIcon /> Connect endpoint
            </button>
          </div>

          {versionsQuery.isLoading ? (
            // First mount before any cache hit. The spinner sits in
            // the SAME card slot the empty/list state would so the
            // surrounding chrome (header, count) doesn't shift on
            // resolve. The keyframe is declared inline because this
            // module previously had no CSS-only animations; the
            // @keyframes name is namespaced so it can't collide with
            // a parent module re-using the word "spin".
            <div style={styleLoadingState}>
              <style>{`@keyframes mlContainerEndpointTabSpin { to { transform: rotate(360deg); } }`}</style>
              <span style={styleLoadingSpinner} aria-hidden="true" />
              <span style={styleLoadingLabel}>Loading endpoints…</span>
            </div>
          ) : externalVersions.length === 0 ? (
            <div className={c.imagesEmpty}>
              <EmptyEndpointsIcon />
              <p className={c.imagesEmptyText}>
                No external endpoints connected yet. Click <strong>Connect endpoint</strong> above
                to register a containerized model running on your infrastructure.
              </p>
            </div>
          ) : (
            <ul style={styleEndpointList}>
              {externalVersions.map((v) => (
                <EndpointRow
                  key={v.id}
                  version={v}
                  modelNameOrId={modelNameOrId}
                  aliasesOnThisVersion={aliasesByVersion.get(v.id) ?? []}
                  onPromoted={refetchVersionsAndAliases}
                />
              ))}
            </ul>
          )}
        </div>
      </div>

      {createOpen && (
        <ConnectContainerEndpointModal
          modelNameOrId={modelNameOrId}
          modelName={modelName}
          modelDescription={modelDescription}
          onClose={() => setCreateOpen(false)}
          onCreated={() => {
            setCreateOpen(false);
            void versionsQuery.refetch();
          }}
          onNavigateToLiveDeployment={onNavigateToLiveDeployment}
        />
      )}

    </div>
  );
}


// ─────────────────────────────────────────────────────────────────────
// EndpointRow — one row per external version
// ─────────────────────────────────────────────────────────────────────


function EndpointRow({
  version, modelNameOrId, aliasesOnThisVersion, onPromoted,
}: {
  version: ModelVersion;
  modelNameOrId: string;
  /** Names of every alias currently pointing at this version row. The
   *  presence of `production` here drives the button's disabled +
   *  checkmark state; any alias here is rendered as a chip so the
   *  operator sees at a glance which versions are live. */
  aliasesOnThisVersion: string[];
  onPromoted: () => void;
}) {
  const cfg = version.externalConfig;
  const urlDisplay = cfg?.url ?? '—';
  const authChip = cfg?.authType ? cfg.authType : 'no auth';

  const isProduction = aliasesOnThisVersion.includes('production');

  const [busyAlias, setBusyAlias] = useState<string | null>(null);

  const handlePromote = useCallback(async (alias: string) => {
    if (busyAlias) return;
    setBusyAlias(alias);
    try {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelNameOrId)}/deploy`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            version: version.version,
            alias,
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data?.message ?? data?.error ?? `Promote failed (${res.status})`;
        throw new Error(msg);
      }
      toast.success(`v${version.version} → @${alias}`, {
        description: `External endpoint is now serving traffic on @${alias}.`,
        duration: 4000,
      });
      onPromoted();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      toast.error('Promotion failed', { description: message, duration: 5000 });
    } finally {
      setBusyAlias(null);
    }
  }, [busyAlias, modelNameOrId, version.version, onPromoted]);

  return (
    <li style={styleEndpointItem}>
      <div style={styleEndpointMain}>
        <div style={styleEndpointHeader}>
          <span style={styleEndpointVersion}>v{version.version}</span>
          <span style={styleEndpointStage}>{version.stage}</span>
          {aliasesOnThisVersion.map((a) => (
            <span
              key={a}
              style={a === 'production' ? styleAliasChipProd : styleAliasChip}
              title={`@${a} alias bound to this version`}
            >
              @{a}
            </span>
          ))}
        </div>
        <div style={styleEndpointUrl} title={urlDisplay}>
          {urlDisplay}
        </div>
      </div>
      <div style={styleEndpointMeta}>
        <span style={styleEndpointChip}>{authChip}</span>
        <span style={styleEndpointDate}>
          {new Date(version.createdAt).toLocaleDateString()}
        </span>
        {isProduction ? (
          <button
            type="button"
            disabled
            style={{ ...stylePromoteBtn, ...stylePromoteBtnActive }}
            title="This version is already serving @production traffic"
          >
            ✓ @production
          </button>
        ) : (
          <button
            type="button"
            onClick={() => handlePromote('production')}
            disabled={busyAlias !== null}
            style={
              busyAlias === 'production'
                ? { ...stylePromoteBtn, ...stylePromoteBtnBusy }
                : stylePromoteBtn
            }
          >
            {busyAlias === 'production' ? 'Promoting…' : 'Set as @production'}
          </button>
        )}
      </div>
    </li>
  );
}


// Inline styles only for the new endpoint-list rows. Everything else
// reuses containerImages.module.css until the Phase E rename.
const styleEndpointList: React.CSSProperties = {
  margin: 0,
  padding: 0,
  listStyle: 'none',
};

const styleEndpointItem: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 12,
  padding: '12px 18px',
  borderTop: '1px solid var(--ws-bg-subtle)',
};

const styleEndpointMain: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
};

const styleEndpointHeader: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  marginBottom: 4,
};

const styleEndpointVersion: React.CSSProperties = {
  fontSize: 12.5,
  fontWeight: 600,
  color: 'var(--ws-text)',
  fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
};

const styleEndpointStage: React.CSSProperties = {
  fontSize: 11,
  padding: '1px 6px',
  borderRadius: 3,
  background: 'var(--ws-bg-subtle)',
  color: 'var(--ws-text-secondary)',
  textTransform: 'uppercase',
  letterSpacing: 0.4,
};

const styleEndpointUrl: React.CSSProperties = {
  fontSize: 12.5,
  color: 'var(--ws-text-secondary)',
  fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
};

const styleEndpointMeta: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  flexShrink: 0,
};

const styleEndpointChip: React.CSSProperties = {
  fontSize: 11,
  padding: '2px 8px',
  borderRadius: 10,
  background: 'var(--ws-bg-subtle)',
  color: 'var(--ws-text-secondary)',
};

const styleEndpointDate: React.CSSProperties = {
  fontSize: 11.5,
  color: 'var(--ws-text-tertiary)',
};

const stylePromoteBtn: React.CSSProperties = {
  marginLeft: 4,
  padding: '5px 12px',
  borderRadius: 4,
  border: '1px solid var(--ws-border-strong)',
  background: 'var(--ws-bg-elevated)',
  color: 'var(--ws-text)',
  fontSize: 11.5,
  fontWeight: 500,
  fontFamily: 'inherit',
  cursor: 'pointer',
  whiteSpace: 'nowrap',
};

const stylePromoteBtnBusy: React.CSSProperties = {
  opacity: 0.6,
  cursor: 'not-allowed',
};

const stylePromoteBtnActive: React.CSSProperties = {
  borderColor: 'var(--ws-accent-success)',
  background: 'var(--ws-accent-success-soft)',
  color: 'var(--ws-accent-success)',
  cursor: 'default',
};

// Alias chip on the row header — `production` gets the live-deployment
// green so the operator picks it out at a glance; everything else
// renders neutral so we don't visually overweight non-prod aliases.
const styleAliasChip: React.CSSProperties = {
  fontSize: 11,
  padding: '1px 7px',
  borderRadius: 10,
  background: 'var(--ws-bg-subtle)',
  color: 'var(--ws-text-secondary)',
  fontWeight: 500,
  fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
  marginLeft: 4,
};

const styleAliasChipProd: React.CSSProperties = {
  ...styleAliasChip,
  background: 'var(--ws-accent-success-soft)',
  color: 'var(--ws-accent-success)',
};

// ── Loading state for Available endpoints ──────────────────────────

const styleLoadingState: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 10,
  padding: '32px 18px',
};

const styleLoadingSpinner: React.CSSProperties = {
  width: 14,
  height: 14,
  borderRadius: '50%',
  border: '2px solid var(--ws-border-light)',
  borderTopColor: 'var(--ws-text-secondary)',
  // Inline @keyframes via animation prop — react-style. The actual
  // keyframe declaration uses a globally-registered name to avoid
  // bloating this component with a styled-components dep.
  animation: 'mlContainerEndpointTabSpin 0.8s linear infinite',
};

const styleLoadingLabel: React.CSSProperties = {
  fontSize: 12.5,
  color: 'var(--ws-text-secondary)',
};


// ─────────────────────────────────────────────────────────────────────
// Icons
// ─────────────────────────────────────────────────────────────────────

function PlusIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M8 3v10M3 8h10" />
    </svg>
  );
}

function ClipboardIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="3" width="8" height="11" rx="1" />
      <path d="M6 3V2.5a.5.5 0 0 1 .5-.5h3a.5.5 0 0 1 .5.5V3" />
    </svg>
  );
}

function EmptyEndpointsIcon() {
  return (
    <svg
      width="44" height="44" viewBox="0 0 64 64" fill="none"
      stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round"
      className={c.imagesEmptyIcon}
      aria-hidden="true"
    >
      <path d="M22 32a10 10 0 0 0 14 0l8-8a10 10 0 0 0-14-14l-2 2" />
      <path d="M42 32a10 10 0 0 0-14 0l-8 8a10 10 0 0 0 14 14l2-2" />
    </svg>
  );
}
