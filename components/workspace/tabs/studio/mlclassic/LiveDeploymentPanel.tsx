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

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import wiz from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import { keys } from '@/lib/query/keys';
import type {
  DeploymentState,
  ModelAlias,
  ModelVersion,
} from '@/lib/ml/registry';
import {
  useDeploymentContext,
  type DeploymentSource,
} from '@/lib/ml/runs/use-deployment-context';
import type { ModelApi } from '@/lib/ml/ui/overview-derivations';
import DeploymentRuntimeConfigModal, {
  type DeploymentRuntimeConfig,
  RUNTIME_CONFIG_DEFAULTS,
  REPLICA_HARD_CAP,
  clampReplicas,
  validateRuntimeConfig,
} from './DeploymentRuntimeConfigModal';

const DEFAULT_DEPLOY_ALIAS = '@production';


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

const styleDetailLabel: React.CSSProperties = { color: 'var(--ws-text-secondary)', fontWeight: 500 };
const styleDetailMuted: React.CSSProperties = { color: 'var(--ws-text-tertiary)' };

// Width pinned so Start / Stop / in-flight all render at exactly the
// same size — the icon swap on state change shouldn't visually collapse
// the click target. 142px fits "Start deployment" + ▶ + gap.
const PRIMARY_BTN_MIN_WIDTH = 142;

const styleStartBtn: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  padding: '6px 14px',
  minWidth: PRIMARY_BTN_MIN_WIDTH,
  borderRadius: 4,
  border: 'none',
  background: 'var(--ws-accent-primary)',
  color: 'var(--ws-text-on-accent)',
  fontSize: 12.5,
  fontWeight: 500,
  cursor: 'pointer',
};

const styleStartBtnDisabled: React.CSSProperties = {
  ...styleStartBtn,
  background: 'var(--ws-accent-primary-strong)',
  cursor: 'not-allowed',
};

// Stop deployment — same chassis as styleStartBtn but with the
// neutral / destructive grey-on-white shape Foundry uses. The button
// stays prominent but the colour signals "this kills serving" rather
// than "this starts serving".
const styleStopBtn: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  padding: '6px 14px',
  minWidth: PRIMARY_BTN_MIN_WIDTH,
  borderRadius: 4,
  border: '1px solid var(--ws-border-light)',
  background: 'var(--ws-bg-elevated)',
  color: 'var(--ws-text)',
  fontSize: 12.5,
  fontWeight: 500,
  cursor: 'pointer',
  fontFamily: 'inherit',
};

// In-flight (mutation pending). Reuses the same chassis as the Start /
// Stop buttons so the click target keeps its width when the icon swaps
// to a spinner — the button doesn't visually collapse mid-flight.
//
// `min-width` is computed against the wider of the two normal labels
// ("Start deployment" / "Stop deployment") so neither shrinks. The
// background tone is decided at render time per primaryMode.
const styleStartBtnInFlight: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  padding: '6px 14px',
  minWidth: 142,
  borderRadius: 4,
  border: 'none',
  color: 'var(--ws-text-on-accent)',
  fontSize: 12.5,
  fontWeight: 500,
  cursor: 'not-allowed',
  fontFamily: 'inherit',
};

// Secondary action — the runtime-config "cog" sitting to the right of
// the primary Start button. Only rendered once a deployment exists
// (persisted resources are present on the alias row).
const styleConfigBtn: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 30,
  height: 30,
  padding: 0,
  marginLeft: 6,
  borderRadius: 4,
  border: '1px solid var(--ws-border-light)',
  background: 'var(--ws-bg-elevated)',
  color: 'var(--ws-text-secondary)',
  cursor: 'pointer',
  flexShrink: 0,
};

// ── Schema list visual contract (mirrors RunResultsPanel) ────────
const styleSchemaCard: React.CSSProperties = {
  border: '1px solid var(--ws-border-light)',
  borderRadius: 4,
  background: 'var(--ws-bg-elevated)',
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
  color: 'var(--ws-text)',
};

const styleSchemaChildRow: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '20px 1fr auto auto',
  gap: 12,
  alignItems: 'center',
  padding: '8px 14px',
  paddingLeft: 38,
  borderBottom: '1px solid var(--ws-border-light)',
  fontSize: 13,
  color: 'var(--ws-text)',
};

const styleSchemaTypeMuted: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  fontSize: 12.5,
  color: 'var(--ws-text-secondary)',
};

const styleSchemaBullet: React.CSSProperties = {
  width: 4,
  height: 4,
  borderRadius: '50%',
  background: 'var(--ws-text-tertiary)',
  display: 'inline-block',
};

const styleRequired: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  fontSize: 11,
  fontWeight: 500,
  padding: '2px 8px',
  borderRadius: 4,
  background: 'var(--ws-accent-primary-soft)',
  color: 'var(--ws-accent-primary)',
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
  border: '1px solid var(--ws-border-strong)',
  borderRadius: 4,
  background: 'var(--ws-border-subtle)',
  resize: 'vertical',
};

const styleOutputPane: React.CSSProperties = {
  minHeight: 200,
  border: '1px solid var(--ws-border)',
  borderRadius: 4,
  background: 'var(--ws-border-subtle)',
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
  pending: 'Not yet deployed',
  starting: 'Starting…',
  ready: 'Running',
  degraded: 'Degraded',
  disabled: 'Not yet deployed',
  failed: 'Failed',
};

const STATE_TONE: Record<DeploymentState, { bg: string; fg: string }> = {
  pending:  { bg: 'var(--ws-border)',                 fg: 'var(--ws-text-secondary)' },
  starting: { bg: 'var(--ws-accent-primary-soft)',    fg: 'var(--ws-accent-primary)' },
  ready:    { bg: 'var(--ws-accent-success-soft)',    fg: 'var(--ws-accent-success)' },
  degraded: { bg: 'var(--ws-accent-amber-softer)',    fg: 'var(--ws-accent-amber)' },
  disabled: { bg: 'var(--ws-border)',                 fg: 'var(--ws-text-secondary)' },
  failed:   { bg: 'var(--ws-accent-error-soft)',      fg: 'var(--ws-accent-error)' },
};

function StatusChip({ state }: { state: DeploymentState }) {
  const tone = STATE_TONE[state];
  // Pick an indicator glyph per Foundry's status conventions:
  //  · starting  → small spinner (matches the in-flight runtime)
  //  · ready     → solid checkmark
  //  · failed    → red ✕
  //  · everything else → plain dot
  const indicator = (() => {
    if (state === 'starting') {
      return (
        <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke={tone.fg} strokeWidth="2" strokeLinecap="round" style={{ animation: 'ldp-spin 0.8s linear infinite' }} aria-hidden="true">
          <path d="M8 1a7 7 0 1 0 7 7" />
        </svg>
      );
    }
    if (state === 'ready') {
      return (
        <svg width="11" height="11" viewBox="0 0 16 16" fill={tone.fg} aria-hidden="true">
          <circle cx="8" cy="8" r="6.5" />
          <path d="M5 8.2l2 2 4-4" fill="none" stroke="var(--ws-text-on-accent)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    }
    if (state === 'failed') {
      return (
        <svg width="11" height="11" viewBox="0 0 16 16" fill={tone.fg} aria-hidden="true">
          <circle cx="8" cy="8" r="6.5" />
          <path d="M6 6l4 4M10 6l-4 4" fill="none" stroke="var(--ws-text-on-accent)" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    }
    return <span style={{ width: 6, height: 6, borderRadius: '50%', background: tone.fg }} />;
  })();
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
      {indicator}
      {STATE_LABEL[state]}
    </span>
  );
}

// ─────────────────────────────────────────────────────────────────
// Deployment RID — Foundry-parity opaque resource identifier.
//
// Mirrors Palantir's `ri.{service}.{branch}.{type}.{uuid}` convention
// so any future SDK / CLI command can address a deployment by a single
// copyable string. The UUID is the alias row's id (globally unique,
// stable across re-deploys + state transitions).
// ─────────────────────────────────────────────────────────────────

function buildDeploymentRid(aliasId: string): string {
  return `ri.node-ml.main.live-deployment.${aliasId}`;
}


// ─────────────────────────────────────────────────────────────────
// H4 — Observability rows (Last health / Cache / Latency)
// ─────────────────────────────────────────────────────────────────


type ObservabilityCacheStatus = 'pinned' | 'warm' | 'absent';
type ObservabilityHealthStatus = 'ok' | 'failed';

interface ObservabilityResponse {
  persisted: {
    deployment_state: string;
    last_health_at: string | null;
    last_health_status: string | null;
    last_health_error: string | null;
    version_number: number;
    version_id: string;
  };
  runtime: {
    cache_status: ObservabilityCacheStatus;
    loaded_at_ms: number | null;
    size_bytes: number | null;
    sha256: string | null;
    live_health: {
      checked_at_ms: number;
      status: ObservabilityHealthStatus;
      latency_ms: number;
      error: string | null;
    } | null;
  } | null;
  runtime_error: string | null;
}


function formatRelativeTime(input: string | number | null): string {
  if (input == null) return '—';
  const epochMs = typeof input === 'number' ? input : Date.parse(input);
  if (!Number.isFinite(epochMs)) return '—';
  const deltaMs = Date.now() - epochMs;
  if (deltaMs < 0) return 'just now';
  const sec = Math.floor(deltaMs / 1000);
  if (sec < 5) return 'just now';
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  return `${day}d ago`;
}


function CacheStatusBadge({ status }: { status: ObservabilityCacheStatus }) {
  // Color palette matches the deployment_state chips for visual
  // continuity: pinned=green (good), warm=yellow (lazy), absent=grey.
  const palette: Record<ObservabilityCacheStatus, { bg: string; fg: string; label: string }> = {
    pinned: { bg: 'var(--ws-accent-success-soft)', fg: 'var(--ws-accent-success)', label: 'Pinned (warm)' },
    warm:   { bg: 'var(--ws-accent-amber-softer)', fg: 'var(--ws-accent-amber)', label: 'Warm (unpinned)' },
    absent: { bg: 'var(--ws-bg-subtle)', fg: 'var(--ws-text-secondary)', label: 'Cold (not loaded)' },
  };
  const p = palette[status];
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 6,
      padding: '2px 8px', borderRadius: 10,
      fontSize: 11.5, fontWeight: 500,
      background: p.bg, color: p.fg,
    }}>
      <span style={{
        width: 7, height: 7, borderRadius: '50%',
        background: p.fg,
      }} />
      {p.label}
    </span>
  );
}


function HealthStatusBadge({ status, errorTooltip }: { status: ObservabilityHealthStatus; errorTooltip?: string | null }) {
  const isOk = status === 'ok';
  return (
    <span
      title={errorTooltip ?? undefined}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 6,
        padding: '2px 8px', borderRadius: 10,
        fontSize: 11.5, fontWeight: 500,
        background: isOk ? 'var(--ws-accent-success-soft)' : 'var(--ws-accent-error-soft)',
        color: isOk ? 'var(--ws-accent-success)' : 'var(--ws-accent-error)',
      }}
    >
      <span style={{
        width: 7, height: 7, borderRadius: '50%',
        background: isOk ? 'var(--ws-accent-success)' : 'var(--ws-accent-error)',
      }} />
      {isOk ? 'ok' : 'failed'}
    </span>
  );
}


function ObservabilityRows({
  modelId, alias,
}: {
  modelId: string | null;
  alias: string | null;
}) {
  // Query gated on having a real (modelId, alias) — when the model
  // isn't deployed yet, we render placeholder rows so the layout
  // doesn't shift after a successful deploy.
  const enabled = !!modelId && !!alias;

  const obs = useQuery({
    queryKey: ['ml', 'deploy-observability', modelId ?? '', alias ?? ''],
    enabled,
    queryFn: async (): Promise<ObservabilityResponse> => {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelId!)}/deploy/${encodeURIComponent(alias!)}/observability`,
        { method: 'GET' },
      );
      if (!res.ok) {
        throw new Error(`observability fetch ${res.status}`);
      }
      return res.json();
    },
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    staleTime: 15_000,
  });

  // ── Resolve the three display values ──────────────────────────
  // Last health: prefer the live-loop record (runtime.live_health),
  // fall back to the durable DB column (persisted.last_health_at).
  // If neither exists, render em-dash.
  const live = obs.data?.runtime?.live_health ?? null;
  const persisted = obs.data?.persisted ?? null;
  const cacheStatus = obs.data?.runtime?.cache_status ?? null;

  let healthCell: React.ReactNode;
  if (!enabled) {
    healthCell = <span style={styleDetailMuted}>—</span>;
  } else if (live) {
    healthCell = (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
        <HealthStatusBadge status={live.status} errorTooltip={live.error} />
        <span style={{ color: 'var(--ws-text-secondary)', fontSize: 12 }}>
          {formatRelativeTime(live.checked_at_ms)}
        </span>
      </span>
    );
  } else if (persisted?.last_health_at) {
    healthCell = (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
        <span style={{ color: 'var(--ws-text-secondary)', fontSize: 12 }}>
          deploy-probe • {formatRelativeTime(persisted.last_health_at)}
        </span>
      </span>
    );
  } else {
    healthCell = <span style={styleDetailMuted}>—</span>;
  }

  let cacheCell: React.ReactNode;
  if (!enabled) {
    cacheCell = <span style={styleDetailMuted}>—</span>;
  } else if (cacheStatus) {
    cacheCell = <CacheStatusBadge status={cacheStatus} />;
  } else if (obs.data?.runtime_error) {
    cacheCell = (
      <span
        style={{ color: 'var(--ws-accent-amber)', fontSize: 12 }}
        title={obs.data.runtime_error}
      >
        Runtime unreachable
      </span>
    );
  } else {
    cacheCell = <span style={styleDetailMuted}>—</span>;
  }

  let latencyCell: React.ReactNode;
  if (!enabled || !live) {
    latencyCell = <span style={styleDetailMuted}>—</span>;
  } else {
    latencyCell = (
      <span style={{ fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: 12 }}>
        {live.latency_ms}ms <span style={{ color: 'var(--ws-text-tertiary)' }}>(last probe)</span>
      </span>
    );
  }

  return (
    <>
      <span style={styleDetailLabel}>Last health check</span>
      {healthCell}
      <span style={styleDetailLabel}>Cache</span>
      {cacheCell}
      <span style={styleDetailLabel}>Probe latency</span>
      {latencyCell}
    </>
  );
}

function DeploymentRidCell({ aliasId }: { aliasId: string }) {
  const rid = buildDeploymentRid(aliasId);
  const [copied, setCopied] = React.useState(false);

  const copy = React.useCallback(async () => {
    try {
      await navigator.clipboard.writeText(rid);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore — clipboard API blocked (rare on non-secure contexts).
    }
  }, [rid]);

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
      <span
        style={{
          fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
          fontSize: 12,
          color: 'var(--ws-text)',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
        title={rid}
      >
        {rid}
      </span>
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? 'Copied' : 'Copy deployment RID'}
        title={copied ? 'Copied' : 'Copy'}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: 22,
          height: 22,
          padding: 0,
          border: '1px solid var(--ws-border-light)',
          borderRadius: 3,
          background: 'var(--ws-bg-elevated)',
          color: copied ? 'var(--ws-accent-success)' : 'var(--ws-text-secondary)',
          cursor: 'pointer',
          flexShrink: 0,
        }}
      >
        {copied ? <CheckIcon /> : <CopyIcon />}
      </button>
    </span>
  );
}

function CopyIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="5" y="5" width="8" height="9" rx="1" />
      <path d="M3 11V3a1 1 0 0 1 1-1h7" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 8l3.5 3.5L13 5" />
    </svg>
  );
}

// ─────────────────────────────────────────────────────────────────
// Confirm-stop dialog — Foundry-parity copy + destructive styling.
// ─────────────────────────────────────────────────────────────────

function ConfirmStopDeploymentDialog({
  onCancel,
  onConfirm,
}: {
  onCancel: () => void;
  onConfirm: () => void;
}) {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'var(--ws-overlay)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
      }}
      onClick={onCancel}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: 'var(--ws-bg-elevated)',
          borderRadius: 6,
          padding: '20px 24px',
          minWidth: 420,
          maxWidth: 520,
          boxShadow: '0 12px 32px var(--ws-shadow-heavy)',
        }}
      >
        <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ws-text)', lineHeight: 1.55 }}>
          Stopping this deployment may affect downstream consumers. Are you sure you want to stop this deployment?
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
          <button
            type="button"
            onClick={onCancel}
            style={{
              padding: '7px 14px',
              borderRadius: 4,
              border: '1px solid var(--ws-border-strong)',
              background: 'var(--ws-bg-elevated)',
              color: 'var(--ws-text)',
              fontSize: 12.5,
              fontWeight: 500,
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            style={{
              padding: '7px 14px',
              borderRadius: 4,
              border: 'none',
              background: 'var(--ws-accent-error)',
              color: 'var(--ws-text-on-accent)',
              fontSize: 12.5,
              fontWeight: 500,
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            Stop
          </button>
        </div>
      </div>
    </div>
  );
}

/** Shared deploy mutation: publish-from-run if needed → POST /deploy →
 *  invalidate + toast the probe result. Returns true when the deploy POST
 *  succeeded (the alias is bound), false on any error. Used by both the
 *  Deployment-details "Start deployment" CTA and the Live Inference
 *  wizard's runtime-config step, so the deploy logic stays single-source. */
function useDeployAlias({ modelId, latestVersion, runId }: {
  modelId: string | null;
  latestVersion: ModelVersion | null;
  runId: string | null;
}): { deploy: (cfg: DeploymentRuntimeConfig) => Promise<boolean>; deploying: boolean } {
  const qc = useQueryClient();
  const [deploying, setDeploying] = useState(false);
  const deploy = useCallback(async (cfg: DeploymentRuntimeConfig): Promise<boolean> => {
    if (!modelId) return false;
    setDeploying(true);
    try {
      // Idempotent publish/self-heal when we have a runId (native auto-publish).
      let versionToDeploy = latestVersion;
      if (runId) {
        const pubRes = await fetch(
          `/api/ml/models/${encodeURIComponent(modelId)}/versions/from-run`,
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ runId }) },
        );
        if (!pubRes.ok) {
          const body = await pubRes.json().catch(() => ({} as any));
          throw new Error(body?.message || body?.error || `publish failed (${pubRes.status})`);
        }
        const pubData = await pubRes.json();
        versionToDeploy = pubData.version as ModelVersion;
        await qc.invalidateQueries({ queryKey: keys.ml.versions.list(modelId) });
      }
      if (!versionToDeploy) throw new Error('No version available to deploy.');

      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelId)}/deploy`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            version: versionToDeploy.version,
            alias: DEFAULT_DEPLOY_ALIAS,
            resources: { min_replicas: cfg.min_replicas, max_replicas: cfg.max_replicas },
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
      return true;
    } catch (err) {
      toast.error('Deploy failed', {
        description: err instanceof Error ? err.message : String(err),
        duration: 5000,
      });
      return false;
    } finally {
      setDeploying(false);
    }
  }, [modelId, latestVersion, runId, qc]);
  return { deploy, deploying };
}

/** Persisted runtime config from a bound alias's `resources`, or null. */
function persistedResourcesOf(alias: ModelAlias | null): DeploymentRuntimeConfig | null {
  const r = alias?.resources;
  if (!r) return null;
  const min = typeof r.min_replicas === 'number' ? r.min_replicas : null;
  const max = typeof r.max_replicas === 'number' ? r.max_replicas : null;
  if (min == null || max == null) return null;
  return { min_replicas: min, max_replicas: max };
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
  const { deploy, deploying } = useDeployAlias({ modelId, latestVersion, runId });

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

  // The runtime-config modal closes immediately; the in-flight deploy is
  // reflected on the panel's primary button (spinner + "Starting…"). The
  // deploy mutation itself lives in the shared useDeployAlias hook.
  const handleStart = useCallback(async (cfg: DeploymentRuntimeConfig) => {
    setShowModal(false);
    await deploy(cfg);
  }, [deploy]);

  // Persisted runtime config — present once the user has deployed at
  // least once. Drives the split between "first-time configure" flow
  // (Start opens modal) and "subsequent runs" flow (Start deploys
  // directly with stored resources, settings cog opens editor).
  const persistedResources = useMemo(
    () => persistedResourcesOf(currentAlias),
    [currentAlias],
  );
  const hasPersistedConfig = persistedResources != null;

  // ── Stop deployment ──
  // Disables the alias via the registry's sticky 'disabled' state.
  // /predict gates 'disabled' as 503 immediately; the alias row + its
  // resources survive so the user can re-enable later from the same UI.
  const [stopping, setStopping] = useState(false);
  const [confirmStopOpen, setConfirmStopOpen] = useState(false);

  const handleStop = useCallback(async () => {
    if (!modelId || !currentAlias || stopping) return;
    setConfirmStopOpen(false);
    setStopping(true);
    try {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelId)}/deploy/${encodeURIComponent(currentAlias.alias)}/disable`,
        { method: 'POST' },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({} as any));
        throw new Error(body?.message || body?.error || `stop failed (${res.status})`);
      }
      await qc.invalidateQueries({ queryKey: keys.ml.aliases.list(modelId) });
      toast.success('Deployment stopped', {
        description: `${currentAlias.alias} is no longer serving predictions.`,
        duration: 3000,
      });
    } catch (err) {
      toast.error('Stop failed', {
        description: err instanceof Error ? err.message : String(err),
        duration: 5000,
      });
    } finally {
      setStopping(false);
    }
  }, [modelId, currentAlias, stopping, qc]);

  // ── Primary button state machine ──
  // The single CTA on the right of the card swaps shape based on the
  // alias's deployment_state + any in-flight mutation:
  //
  //   in-flight (deploying|stopping) → spinner-only, unclickable
  //   ready | starting               → "Stop deployment" (red-ish, ⏹)
  //   anything else                  → "Start deployment" (blue, ▶)
  //
  // Foundry-parity: while the deployment is running, the primary action
  // is to stop. Re-deploys after a config edit go via the cog modal
  // (which submits → deploy under the hood).
  const inFlight = deploying || stopping;
  const aliasIsLive =
    !!currentAlias
    && (currentAlias.deploymentState === 'ready' || currentAlias.deploymentState === 'starting');
  const primaryMode: 'start' | 'stop' = aliasIsLive ? 'stop' : 'start';

  const handlePrimaryClick = useCallback(() => {
    if (inFlight) return;
    if (primaryMode === 'stop') {
      // Disabling a live deployment may break downstream consumers.
      // Open a confirmation modal before flipping state.
      setConfirmStopOpen(true);
      return;
    }
    // Start path:
    if (!canDeploy) return;
    // Fast path: re-deploy with persisted config without re-opening the
    // runtime config modal. The cog button on the right is the entry
    // point for editing those values.
    if (hasPersistedConfig && persistedResources) {
      handleStart(persistedResources);
      return;
    }
    setShowModal(true);
  }, [inFlight, primaryMode, canDeploy, hasPersistedConfig, persistedResources, handleStart, handleStop]);

  const primaryDisabled = inFlight || (primaryMode === 'start' && !canDeploy);
  const primaryLabel = inFlight
    ? (deploying ? 'Starting…' : 'Stopping…')
    : primaryMode === 'stop' ? 'Stop deployment' : 'Start deployment';
  const primaryIcon = inFlight
    ? <SpinnerIcon />
    : primaryMode === 'stop' ? <StopIcon /> : <PlayIcon />;
  const primaryStyle: React.CSSProperties = inFlight
    ? stopping
      // Stopping in-flight: reuse the stop button chassis (grey-on-white)
      // with the same dimensions so nothing jumps when the icon swaps.
      ? { ...styleStopBtn, color: 'var(--ws-text-secondary)', cursor: 'not-allowed' }
      // Starting in-flight: blue chassis at reduced opacity.
      : { ...styleStartBtnInFlight, background: 'var(--ws-accent-primary-strong)' }
    : primaryMode === 'stop'
      ? styleStopBtn
      : (canDeploy ? styleStartBtn : styleStartBtnDisabled);

  return (
    <section className={wiz.wizCard}>
      <div className={wiz.wizCardHeaderRow}>
        <h3 className={wiz.wizCardHeading} style={{ flex: 1 }}>Deployment details</h3>
        <button
          type="button"
          style={primaryStyle}
          title={inFlight ? primaryLabel : (primaryMode === 'stop' ? 'Stop the live deployment' : buttonTitle)}
          disabled={primaryDisabled}
          onClick={handlePrimaryClick}
          aria-label={primaryLabel}
        >
          {primaryIcon}
          <span>{primaryLabel}</span>
        </button>
        {hasPersistedConfig && (
          <button
            type="button"
            style={styleConfigBtn}
            title="Edit runtime configuration"
            disabled={inFlight}
            onClick={() => setShowModal(true)}
            aria-label="Edit runtime configuration"
          >
            <SlidersIcon />
          </button>
        )}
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
        <span style={styleDetailLabel}>Deployment ID</span>
        {currentAlias
          ? <DeploymentRidCell aliasId={currentAlias.id} />
          : <span style={styleDetailMuted}>—</span>}
        <ObservabilityRows
          modelId={modelId}
          alias={currentAlias?.alias ?? null}
        />
        {currentAlias?.lastHealthError && (
          <>
            <span style={styleDetailLabel}>Last error</span>
            <span style={{ color: 'var(--ws-accent-error)', fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: 12 }}>
              {currentAlias.lastHealthError}
            </span>
          </>
        )}
      </div>

      {showModal && (
        <DeploymentRuntimeConfigModal
          busy={deploying}
          initial={persistedResources ?? undefined}
          onClose={() => { if (!deploying) setShowModal(false); }}
          onStart={handleStart}
        />
      )}
      {confirmStopOpen && (
        <ConfirmStopDeploymentDialog
          onCancel={() => setConfirmStopOpen(false)}
          onConfirm={handleStop}
        />
      )}
    </section>
  );
}

function buildDefaultInput(modelApi: ModelApi): string {
  // Pre-fill an instance template from the version's declared schema —
  // one empty value per input column so the user only edits, never
  // types the keys from scratch. The predict endpoint — and the Python
  // runner behind it — take the `{ instances: [...] }` shape for every
  // model (native + external alike), so the playground sends that.
  const instance: Record<string, unknown> = {};
  for (const col of modelApi.inputs) {
    instance[col.name] = defaultForType(col.type);
  }
  return JSON.stringify({ instances: [instance] }, null, 2);
}

function defaultForType(t: string): unknown {
  const lo = t.toLowerCase();
  if (lo === 'integer' || lo === 'long' || lo === 'short') return 0;
  if (lo === 'float' || lo === 'double' || lo === 'decimal') return 0;
  if (lo === 'boolean' || lo === 'bool') return false;
  return '';
}

interface LiveInferenceProps {
  modelApi: ModelApi;
  /** Canonical model name (e.g. `churn`) — used to fill in the
   *  `<MODEL_NAME>` slot in snippet templates. Null until the model
   *  detail query resolves. */
  modelName: string | null;
  /** Alias body (e.g. `production`, no leading `@`). Null when no
   *  alias is currently bound to the latest version. */
  aliasName: string | null;
  /** Deployment context for the Get-started wizard's runtime-config step:
   *  whether the model is already live + the deploy mutation inputs. */
  modelId: string | null;
  latestVersion: ModelVersion | null;
  currentAlias: ModelAlias | null;
  runId: string | null;
}

const styleInferencePaneHeader: React.CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
  marginBottom: 6, minHeight: 26,
};

const styleInferenceResetBtn: React.CSSProperties = {
  fontSize: 11, padding: '3px 9px', borderRadius: 4,
  border: '1px solid var(--ws-border-strong)', background: 'transparent',
  color: 'var(--ws-text-secondary)', cursor: 'pointer', fontFamily: 'inherit',
};

const styleOutputPre: React.CSSProperties = {
  margin: 0, fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
  fontSize: 12.5, lineHeight: 1.5, color: 'var(--ws-text)',
  whiteSpace: 'pre-wrap', wordBreak: 'break-word',
};

function LiveInferenceCard({
  modelApi, modelName, aliasName, modelId, latestVersion, currentAlias, runId,
}: LiveInferenceProps) {
  const [input, setInput] = useState(() => buildDefaultInput(modelApi));
  const [wizardOpen, setWizardOpen] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [output, setOutput] = useState<unknown>(null);
  const [error, setError] = useState<string | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const { deploy, deploying } = useDeployAlias({ modelId, latestVersion, runId });
  // "Live" = an alias is bound and running/starting. Drives whether the
  // wizard leads with Runtime configuration (not live) or jumps straight
  // to the connection setup (already live).
  const isLive =
    currentAlias?.deploymentState === 'ready'
    || currentAlias?.deploymentState === 'starting';
  const persistedResources = persistedResourcesOf(currentAlias);

  // Run is a same-origin POST against the live alias. The Clerk session
  // cookie authenticates it, so no API key is needed — this is the
  // in-platform playground (Foundry-parity). Enabled once a version is
  // promoted to an alias; if the deployment isn't ready the predict
  // route returns a typed 503 we surface inline.
  const canRun = !!modelName && !!aliasName && !isRunning;

  const handleRun = useCallback(async () => {
    setError(null);
    setOutput(null);
    setLatencyMs(null);
    if (!modelName || !aliasName) {
      setError('No alias deployed yet — promote a version to an alias first.');
      return;
    }
    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(input);
    } catch (err) {
      setError(`Invalid JSON: ${err instanceof Error ? err.message : 'parse failed'}`);
      return;
    }
    setIsRunning(true);
    const startedAt = Date.now();
    try {
      const res = await fetch(
        `/api/ml/predict/${encodeURIComponent(`${modelName}@${aliasName}`)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(parsedBody),
        },
      );
      setLatencyMs(Date.now() - startedAt);
      const text = await res.text();
      let parsed: unknown = text;
      try { parsed = JSON.parse(text); } catch { /* keep raw text */ }
      if (!res.ok) {
        const errBody = parsed as { message?: string; error?: string } | null;
        setError(errBody?.message ?? errBody?.error ?? `Predict failed (HTTP ${res.status})`);
        setOutput(parsed);
        return;
      }
      setOutput(parsed);
    } catch (err) {
      setError(`Network error: ${err instanceof Error ? err.message : 'unknown'}`);
    } finally {
      setIsRunning(false);
    }
  }, [modelName, aliasName, input]);

  const handleReset = useCallback(() => {
    setInput(buildDefaultInput(modelApi));
    setOutput(null);
    setError(null);
    setLatencyMs(null);
  }, [modelApi]);

  return (
    <section className={wiz.wizCard}>
      <div className={wiz.wizCardHeaderRow}>
        <h3 className={wiz.wizCardHeading} style={{ flex: 1 }}>Live Inference</h3>
        <button
          type="button"
          style={styleStartBtn}
          onClick={() => setWizardOpen(true)}
        >
          <span>Get started</span>
        </button>
      </div>
      <div style={stylePairGrid}>
        {/* Input */}
        <div>
          <div style={styleInferencePaneHeader}>
            <label style={{ ...styleDetailLabel, fontSize: 12 }}>Input</label>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <button type="button" onClick={handleReset} style={styleInferenceResetBtn}>
                Reset
              </button>
              <button
                type="button"
                onClick={handleRun}
                disabled={!canRun}
                style={canRun ? styleStartBtn : styleStartBtnDisabled}
                title={!aliasName ? 'Promote a version to an alias first' : 'Run inference'}
              >
                <PlayIcon />
                <span>{isRunning ? 'Running…' : 'Run'}</span>
              </button>
            </div>
          </div>
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            spellCheck={false}
            style={styleEditor}
          />
        </div>
        {/* Output */}
        <div>
          <div style={styleInferencePaneHeader}>
            <label style={{ ...styleDetailLabel, fontSize: 12 }}>Output</label>
            {error ? (
              <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--ws-accent-error)' }}>Failed</span>
            ) : output != null && latencyMs != null ? (
              <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--ws-accent-success)' }}>
                Success (ran in {latencyMs}ms)
              </span>
            ) : null}
          </div>
          <div style={styleOutputPane}>
            {error ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span style={{ color: 'var(--ws-accent-error)' }}>{error}</span>
                {output != null && (
                  <pre style={styleOutputPre}>
                    {typeof output === 'string' ? output : JSON.stringify(output, null, 2)}
                  </pre>
                )}
              </div>
            ) : output != null ? (
              <pre style={styleOutputPre}>
                {typeof output === 'string' ? output : JSON.stringify(output, null, 2)}
              </pre>
            ) : (
              <span style={styleDetailMuted}>Run a query to see the prediction.</span>
            )}
          </div>
        </div>
      </div>

      {wizardOpen && (
        <LiveInferenceWizard
          onClose={() => setWizardOpen(false)}
          modelName={modelName}
          aliasName={aliasName}
          isLive={isLive}
          persistedResources={persistedResources}
          deploy={deploy}
          deploying={deploying}
        />
      )}
    </section>
  );
}


// ─────────────────────────────────────────────────────────────────
// Live Inference guided setup — developer integration only.
//
// Collapsed to the one path with a real backend: if the model isn't
// live yet, a Runtime configuration step deploys it; then a Connection
// setup step shows how to call /api/ml/predict/<name>@<alias>. The
// former "Node app" path (configure → publish an ontology function) was
// a scaffold for a Functions paradigm that does not exist and has been
// removed — model-over-ontology belongs in the Pipelines model node.
// ─────────────────────────────────────────────────────────────────


type StepId = 'runtime-config' | 'connection-setup';
type DeveloperAppType = 'user-facing' | 'backend';
type SnippetLanguage = 'typescript' | 'python' | 'curl';


// Catalog of every step the wizard can render. The runtime-config step
// only appears when the model isn't live yet (see ``visibleStepsFor``).
const STEP_CATALOG: Record<StepId, { label: string }> = {
  'runtime-config':   { label: 'Runtime configuration' },
  'connection-setup': { label: 'Connection setup' },
};


// When the model isn't live yet the wizard leads with a Runtime
// configuration step (scaling + Start) — you can't integrate against an
// endpoint that isn't serving. Once started (or if already live) it goes
// straight to the connection setup.
function visibleStepsFor(needsRuntimeConfig: boolean): StepId[] {
  return needsRuntimeConfig ? ['runtime-config', 'connection-setup'] : ['connection-setup'];
}


function LiveInferenceWizard({
  onClose, modelName, aliasName, isLive, persistedResources, deploy, deploying,
}: {
  onClose: () => void;
  modelName: string | null;
  aliasName: string | null;
  isLive: boolean;
  persistedResources: DeploymentRuntimeConfig | null;
  deploy: (cfg: DeploymentRuntimeConfig) => Promise<boolean>;
  deploying: boolean;
}) {
  // Frozen at open so the step rail stays stable once the user starts the
  // deployment from inside the wizard (isLive flips true mid-flow).
  const [needsRuntimeConfig] = React.useState(!isLive);
  const [stepId, setStepId] = React.useState<StepId>(
    needsRuntimeConfig ? 'runtime-config' : 'connection-setup',
  );
  const [appType, setAppType] = React.useState<DeveloperAppType>('user-facing');
  const [language, setLanguage] = React.useState<SnippetLanguage>('typescript');
  const [runtimeCfg, setRuntimeCfg] = React.useState<DeploymentRuntimeConfig>(
    persistedResources ?? RUNTIME_CONFIG_DEFAULTS,
  );

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const visibleSteps = visibleStepsFor(needsRuntimeConfig);
  const currentIndex = Math.max(0, visibleSteps.indexOf(stepId));
  const isLastStep = currentIndex === visibleSteps.length - 1;
  const isFirstStep = currentIndex === 0;

  const runtimeInvalid = validateRuntimeConfig(runtimeCfg).invalid;

  // Start the deployment from inside the wizard, then advance to the
  // connection setup. Same deploy mutation the Deployment-details card
  // uses (shared useDeployAlias hook); on failure deploy() toasts and we
  // stay on the runtime-config step so the user can fix + retry.
  const handleStartDeploy = async () => {
    if (runtimeInvalid || deploying) return;
    const ok = await deploy(runtimeCfg);
    if (ok) setStepId('connection-setup');
  };

  // Next is gated per step:
  //  · runtime-config: valid scaling + not mid-deploy (primary is "Start")
  //  · connection-setup: always allowed (primary is "Done")
  const canAdvance =
    stepId === 'runtime-config' ? !runtimeInvalid && !deploying
    : true;

  const goNext = () => {
    if (stepId === 'runtime-config') { void handleStartDeploy(); return; }
    if (!canAdvance) return;
    if (isLastStep) return onClose();
    setStepId(visibleSteps[currentIndex + 1]);
  };
  const goBack = () => {
    if (isFirstStep) return;
    setStepId(visibleSteps[currentIndex - 1]);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Live inference guided setup"
      style={styleWizOverlay}
      onClick={onClose}
    >
      <div onClick={(e) => e.stopPropagation()} style={styleWizCard}>
        {/* Header */}
        <header style={styleWizHeader}>
          <span style={styleWizHeaderTitle}>
            <CodeBracketsIcon />
            <span>Live inference guided setup</span>
          </span>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            style={styleWizCloseBtn}
          >
            <CloseIcon />
          </button>
        </header>

        {/* Body: sidebar + content */}
        <div style={styleWizBody}>
          {/* Step rail — index numbers are the *position* in the
              visible list, not the underlying StepId, so the sidebar
              always reads 1, 2, … N for whatever subset is shown. */}
          <aside style={styleWizSidebar}>
            {visibleSteps.map((id, idx) => (
              <StepRailItem
                key={id}
                index={idx + 1}
                label={STEP_CATALOG[id].label}
                state={
                  id === stepId ? 'active'
                  : idx < currentIndex ? 'done'
                  : 'pending'
                }
              />
            ))}
          </aside>

          {/* Step content */}
          <main style={styleWizContent}>
            {stepId === 'runtime-config' && (
              <StepRuntimeConfig
                value={runtimeCfg}
                onChange={setRuntimeCfg}
                disabled={deploying}
              />
            )}
            {stepId === 'connection-setup' && (
              <Step2ConnectionSetupDeveloper
                appType={appType}
                onAppTypeChange={setAppType}
                language={language}
                onLanguageChange={setLanguage}
                modelName={modelName}
                aliasName={aliasName}
              />
            )}
          </main>
        </div>

        {/* Footer */}
        <footer style={styleWizFooter}>
          {!isFirstStep && (
            <button type="button" onClick={goBack} style={styleWizBackBtn}>
              Back
            </button>
          )}
          <div style={{ flex: 1 }} />
          <button
            type="button"
            onClick={goNext}
            disabled={!canAdvance}
            style={canAdvance ? styleWizNextBtn : styleWizNextBtnDisabled}
          >
            {stepId === 'runtime-config'
              ? (deploying ? 'Starting…' : 'Start')
              : 'Done'}
          </button>
        </footer>
      </div>
    </div>
  );
}


function StepRailItem({
  index, label, state,
}: {
  index: number;
  label: string;
  state: 'active' | 'done' | 'pending';
}) {
  const palette = state === 'active'
    ? { circleBg: 'var(--ws-accent-primary)', circleColor: 'var(--ws-text-on-accent)', label: 'var(--ws-accent-primary)', weight: 600 }
    : state === 'done'
      ? { circleBg: 'var(--ws-border-light)', circleColor: 'var(--ws-text-secondary)', label: 'var(--ws-text)', weight: 500 }
      : { circleBg: 'var(--ws-border-light)', circleColor: 'var(--ws-text-tertiary)', label: 'var(--ws-text-tertiary)', weight: 500 };

  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 12,
      padding: '8px 12px',
    }}>
      <span style={{
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        width: 22, height: 22, borderRadius: '50%',
        background: palette.circleBg, color: palette.circleColor,
        fontSize: 12, fontWeight: 600,
        flexShrink: 0,
      }}>
        {index}
      </span>
      <span style={{
        fontSize: 13, color: palette.label, fontWeight: palette.weight,
      }}>
        {label}
      </span>
    </div>
  );
}


// Step 0 (only when the model isn't live yet) — Runtime configuration.
// Scaling range; the wizard footer's "Start" deploys it. Shares the
// validation + clamping with DeploymentRuntimeConfigModal.
function StepRuntimeConfig({
  value, onChange, disabled,
}: {
  value: DeploymentRuntimeConfig;
  onChange: (v: DeploymentRuntimeConfig) => void;
  disabled: boolean;
}) {
  const { minInvalid, maxInvalid, rangeInvalid } = validateRuntimeConfig(value);
  const set = (key: 'min_replicas' | 'max_replicas', raw: string) => {
    if (raw === '') { onChange({ ...value, [key]: NaN }); return; }
    const n = Number(raw);
    if (Number.isFinite(n)) onChange({ ...value, [key]: clampReplicas(n) });
  };
  return (
    <>
      <h2 style={styleStepHeading}>Runtime configuration</h2>
      <p style={styleStepSubheading}>
        Specify the range of replicas to deploy, then start the deployment.
        Once it&rsquo;s live you can pick how to integrate.
      </p>
      <div style={styleRuntimeFieldRow}>
        <label style={styleRuntimeField}>
          <span style={styleRuntimeFieldLabel}>Minimum</span>
          <input
            type="number" min={0} max={REPLICA_HARD_CAP} step={1} disabled={disabled}
            value={Number.isFinite(value.min_replicas) ? value.min_replicas : ''}
            onChange={(e) => set('min_replicas', e.target.value)}
            style={{ ...styleRuntimeInput, borderColor: (minInvalid || rangeInvalid) ? 'var(--ws-accent-error)' : 'var(--ws-border-strong)' }}
          />
        </label>
        <label style={styleRuntimeField}>
          <span style={styleRuntimeFieldLabel}>Maximum</span>
          <input
            type="number" min={1} max={REPLICA_HARD_CAP} step={1} disabled={disabled}
            value={Number.isFinite(value.max_replicas) ? value.max_replicas : ''}
            onChange={(e) => set('max_replicas', e.target.value)}
            style={{ ...styleRuntimeInput, borderColor: (maxInvalid || rangeInvalid) ? 'var(--ws-accent-error)' : 'var(--ws-border-strong)' }}
          />
        </label>
      </div>
      {rangeInvalid && <p style={styleRuntimeError}>Maximum must be ≥ Minimum.</p>}
    </>
  );
}

const styleRuntimeFieldRow: React.CSSProperties = {
  display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginTop: 18, maxWidth: 420,
};
const styleRuntimeField: React.CSSProperties = {
  display: 'flex', flexDirection: 'column', gap: 6,
};
const styleRuntimeFieldLabel: React.CSSProperties = {
  fontSize: 12, fontWeight: 500, color: 'var(--ws-text)',
};
const styleRuntimeInput: React.CSSProperties = {
  width: '100%', height: 32, padding: '4px 8px', fontSize: 13,
  border: '1px solid var(--ws-border-strong)', borderRadius: 4,
  background: 'var(--ws-bg-elevated)', color: 'var(--ws-text)', boxSizing: 'border-box',
};
const styleRuntimeError: React.CSSProperties = {
  margin: '8px 0 0', fontSize: 12, color: 'var(--ws-accent-error)',
};


// ─────────────────────────────────────────────────────────────────
// Step 2 — Connection setup (Developer integration)
//
// Two paths inside this step:
//   · User-facing application — browser fetch using the user's Clerk
//     session cookie. No external setup required.
//   · Backend service        — server-to-server using a workspace
//     API key (`sk_live_…`) in the Authorization header. Needs key
//     generation in Workspace Settings + secure secret storage.
//
// The snippet language selector + raw-HTTP escape hatch only apply
// to the Backend path — User-facing is always browser JS.
// ─────────────────────────────────────────────────────────────────


function Step2ConnectionSetupDeveloper({
  appType, onAppTypeChange, language, onLanguageChange,
  modelName, aliasName,
}: {
  appType: DeveloperAppType;
  onAppTypeChange: (t: DeveloperAppType) => void;
  language: SnippetLanguage;
  onLanguageChange: (l: SnippetLanguage) => void;
  modelName: string | null;
  aliasName: string | null;
}) {
  return (
    <>
      <h2 style={styleStepHeading}>Select application type</h2>
      <div style={styleAppTypeCardsRow}>
        <AppTypeCard
          selected={appType === 'user-facing'}
          onSelect={() => onAppTypeChange('user-facing')}
          title="User-facing application"
          description="Authenticates end users through Node."
        />
        <AppTypeCard
          selected={appType === 'backend'}
          onSelect={() => onAppTypeChange('backend')}
          title="Backend service"
          description="Call the model using an API key, without a logged-in user."
        />
      </div>

      <h3 style={styleSubsectionHeading}>Connection set up</h3>
      <ol style={styleInstructionsList}>
        {(appType === 'user-facing' ? USER_FACING_STEPS : BACKEND_STEPS).map((line, i) => (
          <li key={i} style={styleInstructionItem}>{line}</li>
        ))}
      </ol>

      {appType === 'backend' && (
        <div style={{ marginBottom: 10 }}>
          <LanguageSelector value={language} onChange={onLanguageChange} />
        </div>
      )}

      <CodeSnippetBox
        code={buildSnippet({ appType, language, modelName, aliasName })}
      />

      <details style={styleNotUsingSdk}>
        <summary style={styleNotUsingSdkSummary}>Not using the SDK?</summary>
        <p style={{ margin: '10px 0 0', fontSize: 12.5, color: 'var(--ws-text-secondary)', lineHeight: 1.55 }}>
          {appType === 'user-facing'
            ? 'The snippet above is plain browser fetch — no SDK is required.'
            : 'Swap the SDK calls for a direct HTTPS POST to /api/ml/predict/<name>@<alias> with the Bearer token in the Authorization header. Same wire format.'}
        </p>
      </details>
    </>
  );
}


function AppTypeCard({
  selected, onSelect, title, description,
}: {
  selected: boolean;
  onSelect: () => void;
  title: string;
  description: string;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      style={{
        ...styleAppTypeCard,
        borderColor: selected ? 'var(--ws-accent-primary)' : 'var(--ws-border-light)',
        boxShadow: selected ? '0 0 0 1px var(--ws-accent-primary) inset' : 'none',
      }}
    >
      <span
        aria-hidden
        style={{
          ...styleRadioDot,
          borderColor: selected ? 'var(--ws-accent-primary)' : 'var(--ws-text-quaternary)',
        }}
      >
        {selected && <span style={styleRadioDotInner} />}
      </span>
      <span style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1, textAlign: 'left' }}>
        <span style={styleAppTypeTitle}>{title}</span>
        <span style={styleAppTypeDescription}>{description}</span>
      </span>
    </button>
  );
}


// Connection setup steps — diverge between user-facing and backend
// because backend has the extra burden of key + secret management.

const USER_FACING_STEPS: string[] = [
  'Use this from a logged-in browser session — your Node sign-in cookie authenticates the request automatically. No additional setup is required.',
  'The endpoint is workspace-scoped: only deployments in this workspace are addressable.',
  'Errors are surfaced as 4xx with a typed `error` code (e.g. DEPLOYMENT_NOT_READY) you can branch on.',
];


const BACKEND_STEPS: string[] = [
  'Generate an API key in Workspace Settings → API Keys.',
  'Store the key securely (env var or secret manager — never commit it to source control).',
  'Send it as Bearer in the Authorization header.',
  'The key is workspace-scoped; rotate or revoke it from the same UI.',
  'For batch inference, pass multiple objects in the `instances` array.',
];


function LanguageSelector({
  value, onChange,
}: {
  value: SnippetLanguage;
  onChange: (l: SnippetLanguage) => void;
}) {
  return (
    <div style={{ display: 'inline-flex' }}>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as SnippetLanguage)}
        style={styleLanguageSelect}
      >
        <option value="typescript">TypeScript</option>
        <option value="python">Python</option>
        <option value="curl">cURL</option>
      </select>
    </div>
  );
}


function CodeSnippetBox({ code }: { code: string }) {
  const [copied, setCopied] = React.useState(false);

  const copy = React.useCallback(async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API blocked — silent.
    }
  }, [code]);

  return (
    <div style={styleCodeBox}>
      <div style={styleCodeBoxHeader}>
        <span style={styleCodeBoxHeaderLabel}>Code snippet</span>
        <button
          type="button"
          onClick={copy}
          aria-label={copied ? 'Copied' : 'Copy code'}
          title={copied ? 'Copied' : 'Copy'}
          style={{
            ...styleCodeBoxBtn,
            color: copied ? 'var(--ws-accent-success)' : 'var(--ws-text-secondary)',
          }}
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
        </button>
      </div>
      <pre style={styleCodeBoxPre}>
        <code style={styleCodeBoxCode}>{code}</code>
      </pre>
    </div>
  );
}


// ── Snippet templates ────────────────────────────────────────────


function buildSnippet({
  appType, language, modelName, aliasName,
}: {
  appType: DeveloperAppType;
  language: SnippetLanguage;
  modelName: string | null;
  aliasName: string | null;
}): string {
  let template: string;
  if (appType === 'user-facing') {
    // Browser fetch — Clerk session cookie carries auth via
    // `credentials: 'include'`. Only one snippet form makes sense
    // here; the language selector is hidden in that branch.
    template = BROWSER_FETCH_SNIPPET;
  } else if (language === 'typescript') {
    template = BACKEND_TS_SNIPPET;
  } else if (language === 'python') {
    template = BACKEND_PY_SNIPPET;
  } else {
    template = BACKEND_CURL_SNIPPET;
  }
  // Leave the angle-bracket placeholder visible whenever we don't yet
  // know the real model/alias — keeps the snippet self-documenting in
  // pre-deploy states where the user hasn't picked an alias yet.
  return template
    .replace(/<MODEL_NAME>/g, modelName ?? '<MODEL_NAME>')
    .replace(/<ALIAS>/g, aliasName ?? '<ALIAS>');
}


const BROWSER_FETCH_SNIPPET = `// Browser — uses the current user's Node session cookie.
const res = await fetch('/api/ml/predict/<MODEL_NAME>@<ALIAS>', {
  method: 'POST',
  credentials: 'include',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    instances: [
      { /* one row matching the model's input signature */ },
    ],
  }),
});

if (!res.ok) {
  const { error, message } = await res.json();
  throw new Error(\`\${error}: \${message}\`);
}

const { predictions } = await res.json();
`;


const BACKEND_TS_SNIPPET = `// Server-to-server — Node API key in Authorization header.
const res = await fetch(
  \`\${process.env.NODE_BASE_URL}/api/ml/predict/<MODEL_NAME>@<ALIAS>\`,
  {
    method: 'POST',
    headers: {
      Authorization: \`Bearer \${process.env.NODE_API_KEY}\`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      instances: [
        { /* one row matching the model's input signature */ },
      ],
    }),
  },
);

if (!res.ok) {
  const { error, message } = await res.json();
  throw new Error(\`\${error}: \${message}\`);
}

const { predictions } = await res.json();
`;


const BACKEND_PY_SNIPPET = `# Server-to-server — Node API key in Authorization header.
import os
import requests

base_url = os.environ["NODE_BASE_URL"]
api_key  = os.environ["NODE_API_KEY"]

res = requests.post(
    f"{base_url}/api/ml/predict/<MODEL_NAME>@<ALIAS>",
    headers={
        "Authorization": f"Bearer {api_key}",
        "Content-Type":  "application/json",
    },
    json={
        "instances": [
            { },  # one row matching the model's input signature
        ],
    },
    timeout=30,
)
res.raise_for_status()

predictions = res.json()["predictions"]
`;


const BACKEND_CURL_SNIPPET = `# Server-to-server — Node API key in Authorization header.
curl -X POST "$NODE_BASE_URL/api/ml/predict/<MODEL_NAME>@<ALIAS>" \\
  -H "Authorization: Bearer $NODE_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"instances":[{}]}'
`;


// ── Step 2 styles ────────────────────────────────────────────────


const styleSubsectionHeading: React.CSSProperties = {
  margin: '24px 0 12px',
  fontSize: 14,
  fontWeight: 600,
  color: 'var(--ws-text)',
};


const styleAppTypeCardsRow: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  gap: 12,
  marginTop: 12,
};


const styleAppTypeCard: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  padding: '14px 16px',
  borderRadius: 6,
  border: '1.5px solid var(--ws-border-light)',
  background: 'var(--ws-bg-elevated)',
  cursor: 'pointer',
  textAlign: 'left',
  fontFamily: 'inherit',
};


const styleRadioDot: React.CSSProperties = {
  width: 14,
  height: 14,
  borderRadius: '50%',
  border: '1.5px solid var(--ws-text-quaternary)',
  background: 'var(--ws-bg-elevated)',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
};


const styleRadioDotInner: React.CSSProperties = {
  width: 6,
  height: 6,
  borderRadius: '50%',
  background: 'var(--ws-accent-primary)',
};


const styleAppTypeTitle: React.CSSProperties = {
  fontSize: 13.5,
  fontWeight: 600,
  color: 'var(--ws-text)',
};


const styleAppTypeDescription: React.CSSProperties = {
  fontSize: 12,
  color: 'var(--ws-text-secondary)',
  lineHeight: 1.45,
};


const styleInstructionsList: React.CSSProperties = {
  margin: '0 0 14px',
  paddingLeft: 22,
  fontSize: 12.5,
  color: 'var(--ws-text)',
  lineHeight: 1.6,
};


const styleInstructionItem: React.CSSProperties = {
  marginBottom: 4,
};


const styleLanguageSelect: React.CSSProperties = {
  fontFamily: 'inherit',
  fontSize: 12.5,
  padding: '4px 10px',
  borderRadius: 4,
  border: '1px solid var(--ws-border-strong)',
  background: 'var(--ws-bg-elevated)',
  color: 'var(--ws-text)',
  cursor: 'pointer',
};


const styleCodeBox: React.CSSProperties = {
  border: '1px solid var(--ws-border-light)',
  borderRadius: 6,
  overflow: 'hidden',
  background: 'var(--ws-bg-elevated)',
};


const styleCodeBoxHeader: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  padding: '6px 10px 6px 14px',
  background: 'var(--ws-bg-subtle)',
  borderBottom: '1px solid var(--ws-border-light)',
};


const styleCodeBoxHeaderLabel: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 500,
  color: 'var(--ws-text-secondary)',
};


const styleCodeBoxBtn: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 24,
  height: 24,
  padding: 0,
  border: '1px solid transparent',
  borderRadius: 3,
  background: 'transparent',
  cursor: 'pointer',
};


const styleCodeBoxPre: React.CSSProperties = {
  margin: 0,
  padding: '12px 14px',
  fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
  fontSize: 12,
  lineHeight: 1.55,
  color: 'var(--ws-text)',
  overflowX: 'auto',
  background: 'var(--ws-bg-elevated)',
};


const styleCodeBoxCode: React.CSSProperties = {
  whiteSpace: 'pre',
};


const styleNotUsingSdk: React.CSSProperties = {
  marginTop: 14,
  fontSize: 12.5,
  color: 'var(--ws-text-secondary)',
};


const styleNotUsingSdkSummary: React.CSSProperties = {
  cursor: 'pointer',
  color: 'var(--ws-text-secondary)',
  userSelect: 'none',
};


// ── Wizard styles ───────────────────────────────────────────────


const styleWizOverlay: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  background: 'var(--ws-overlay)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  zIndex: 1000,
};

const styleWizCard: React.CSSProperties = {
  background: 'var(--ws-bg-elevated)',
  borderRadius: 6,
  width: 'min(960px, 92vw)',
  maxHeight: '88vh',
  display: 'flex',
  flexDirection: 'column',
  boxShadow: '0 16px 40px var(--ws-shadow-heavy)',
  overflow: 'hidden',
};

const styleWizHeader: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  padding: '14px 20px',
  borderBottom: '1px solid var(--ws-border-light)',
};

const styleWizHeaderTitle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 10,
  fontSize: 14,
  fontWeight: 600,
  color: 'var(--ws-text)',
};

const styleWizCloseBtn: React.CSSProperties = {
  background: 'transparent',
  border: 'none',
  padding: 4,
  cursor: 'pointer',
  color: 'var(--ws-text-secondary)',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: 3,
};

const styleWizBody: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '220px 1fr',
  flex: 1,
  minHeight: 380,
  overflow: 'hidden',
};

const styleWizSidebar: React.CSSProperties = {
  borderRight: '1px solid var(--ws-border-light)',
  background: 'var(--ws-bg-subtle)',
  padding: '14px 0',
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
};

const styleWizContent: React.CSSProperties = {
  padding: '24px 28px',
  overflowY: 'auto',
};

const styleStepHeading: React.CSSProperties = {
  margin: 0,
  fontSize: 16,
  fontWeight: 600,
  color: 'var(--ws-text)',
};

const styleStepSubheading: React.CSSProperties = {
  margin: '6px 0 22px',
  fontSize: 13,
  color: 'var(--ws-text-secondary)',
};

const styleWizFooter: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  padding: '12px 20px',
  borderTop: '1px solid var(--ws-border-light)',
  background: 'var(--ws-bg-subtle)',
};

const styleWizBackBtn: React.CSSProperties = {
  padding: '7px 16px',
  borderRadius: 4,
  border: '1px solid var(--ws-border-strong)',
  background: 'var(--ws-bg-elevated)',
  color: 'var(--ws-text)',
  fontSize: 12.5,
  fontWeight: 500,
  cursor: 'pointer',
  fontFamily: 'inherit',
};

const styleWizNextBtn: React.CSSProperties = {
  padding: '7px 18px',
  borderRadius: 4,
  border: 'none',
  background: 'var(--ws-accent-primary)',
  color: 'var(--ws-text-on-accent)',
  fontSize: 12.5,
  fontWeight: 500,
  cursor: 'pointer',
  fontFamily: 'inherit',
};

const styleWizNextBtnDisabled: React.CSSProperties = {
  ...styleWizNextBtn,
  background: 'var(--ws-accent-primary-soft)',
  cursor: 'not-allowed',
};


// ── Wizard icons ────────────────────────────────────────────────


function CodeBracketsIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 4L2 8l4 4M10 4l4 4-4 4" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M3 3l10 10M13 3L3 13" />
    </svg>
  );
}

function ModelApiCard({
  modelApi, sourceKind,
}: {
  modelApi: ModelApi;
  sourceKind: 'native' | 'external';
}) {
  // External versions don't have the `input_df` / `output_df` dataset
  // wrapper concept — that's specific to the Python runner contract
  // for AutoGluon/sklearn (one dataset in, one dataset out). For
  // external the schema is whatever the user declared in
  // `signature.inputs/outputs` at connect time, or empty when they
  // skipped the declaration. Drift detection still works against
  // whatever was declared (EH-2.2), so rendering honestly here keeps
  // the operator from confusing "no schema declared" with
  // "declared-but-empty".
  if (sourceKind === 'external') {
    return (
      <section className={wiz.wizCard}>
        <h3 className={wiz.wizCardHeading}>Model API</h3>
        {modelApi.inputs.length === 0 && modelApi.outputs.length === 0 ? (
          <p style={styleApiUndeclaredHint}>
            Schema not declared at connect time. Your endpoint defines what it
            accepts and returns; declare a signature later to enable drift
            detection at the proxy.
          </p>
        ) : null}
        <div style={stylePairGrid}>
          <ExternalSchemaList
            title={`Inputs (${modelApi.inputs.length})`}
            cols={modelApi.inputs}
          />
          <ExternalSchemaList
            title={`Outputs (${modelApi.outputs.length})`}
            cols={modelApi.outputs}
          />
        </div>
      </section>
    );
  }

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


// External-shape variant of SchemaList: no Dataset Required parent
// row, just a flat list of declared fields. Empty state is honest
// ("no fields declared" rather than "(no columns)").
function ExternalSchemaList({
  title, cols,
}: {
  title: string;
  cols: { name: string; type: string; nullable?: boolean }[];
}) {
  return (
    <div>
      <div style={{ ...styleDetailLabel, fontSize: 12, marginBottom: 8 }}>{title}</div>
      <div style={styleSchemaCard}>
        {cols.length === 0 ? (
          <div style={styleApiEmptyRow}>(no fields declared)</div>
        ) : (
          cols.map((col, i) => (
            <div
              key={col.name}
              style={{
                ...styleSchemaChildRow,
                gridTemplateColumns: '1fr auto auto',
                paddingLeft: 14,
                borderBottom: i === cols.length - 1 ? 'none' : '1px solid var(--ws-border-light)',
              }}
            >
              <span>{col.name}</span>
              <span style={styleSchemaTypeMuted}>
                <span style={styleSchemaBullet} />
                <span>{col.type}</span>
              </span>
              <span style={styleRequired}>{col.nullable ? 'Optional' : 'Required'}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}


const styleApiUndeclaredHint: React.CSSProperties = {
  margin: '0 0 12px',
  padding: '8px 12px',
  background: 'var(--ws-bg-subtle)',
  border: '1px solid var(--ws-border-light)',
  borderRadius: 4,
  fontSize: 12,
  color: 'var(--ws-text-secondary)',
  lineHeight: 1.5,
};

const styleApiEmptyRow: React.CSSProperties = {
  padding: '12px 14px',
  color: 'var(--ws-text-tertiary)',
  fontSize: 12.5,
  fontStyle: 'italic',
};

function SchemaChevron({ expanded }: { expanded: boolean }) {
  return (
    <svg
      width="11" height="11" viewBox="0 0 16 16"
      fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.6"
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
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.4" aria-hidden="true">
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
            borderBottom: expanded && cols.length > 0 ? '1px solid var(--ws-border-light)' : 'none',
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
            <div style={{ padding: '10px 14px', color: 'var(--ws-text-tertiary)', fontSize: 12.5, fontStyle: 'italic' }}>
              (no columns)
            </div>
          ) : (
            cols.map((c, i) => (
              <div
                key={c.name}
                style={{
                  ...styleSchemaChildRow,
                  borderBottom: i === cols.length - 1 ? 'none' : '1px solid var(--ws-border-light)',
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

function StopIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <rect x="3" y="3" width="10" height="10" rx="1" />
    </svg>
  );
}

function SlidersIcon() {
  // Foundry-style runtime-configuration cog: 3 horizontal sliders.
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M2 4h7M11 4h3M2 8h3M7 8h7M2 12h9M13 12h1" />
      <circle cx="10" cy="4" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="6" cy="8" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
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
  /** Discriminated source. The parent (MLModelDetail) decides:
   *    · 'native' — there is a succeeded run; the panel pulls schema
   *      from its dataset snapshot
   *    · 'external' — no run; the user connected an endpoint by URL.
   *      Schema comes from the version's signature if declared. */
  source: DeploymentSource;
  /** Model context from the parent (typically `project_files.id` per
   *  the Studio paradigm). We resolve canonical `ml_registered_models.id`
   *  via the configurations endpoint, same pattern ExperimentsTab uses
   *  — `run.model_id` is unreliable when the run is orphaned or pre-v2. */
  modelNameOrId: string;
}

export default function LiveDeploymentPanel({ source, modelNameOrId }: Props) {
  // One hook owns the entire data-source decision (native vs external).
  // The panel stays declarative: pull a unified context, route loading /
  // error / ready states. Card components are unchanged — they consume
  // the same props they always did.
  const { context, isLoading, isError, error } = useDeploymentContext({
    source, modelNameOrId,
  });

  if (isLoading) {
    return (
      <div style={stylePanel}>
        <span style={styleDetailMuted}>
          {source.kind === 'native' ? 'Loading run…' : 'Loading endpoint…'}
        </span>
      </div>
    );
  }

  if (isError || !context || !context.modelId) {
    return (
      <div style={stylePanel}>
        <span style={{ color: 'var(--ws-accent-error)' }}>
          {error?.message ?? (
            source.kind === 'native'
              ? 'Failed to load run details.'
              : 'Failed to load endpoint details.'
          )}
        </span>
      </div>
    );
  }

  // currentAlias.alias is stored with the leading '@' (e.g. '@production')
  // because deploy/disable APIs use that wire format. The predict URL
  // uses the bare body, so we strip it for snippets — final form is
  // `<MODEL_NAME>@<ALIAS>` with exactly one `@`.
  const aliasName = context.currentAlias?.alias
    ? (context.currentAlias.alias.startsWith('@')
        ? context.currentAlias.alias.slice(1)
        : context.currentAlias.alias)
    : null;

  // Native-only props for DeploymentDetailsCard's auto-publish branch
  // (which copies a fresh run's artifact into the registry before the
  // first deploy). External versions are born already in the registry,
  // so these stay null and the auto-publish gate inside the card stays
  // dormant.
  const runIdForCard = source.kind === 'native' ? source.runId : null;
  const runIsSucceeded = context.runDetail?.run?.status === 'succeeded';

  return (
    <div style={stylePanel}>
      <DeploymentDetailsCard
        modelId={context.modelId}
        latestVersion={context.latestVersion}
        currentAlias={context.currentAlias}
        runId={runIdForCard}
        runIsSucceeded={runIsSucceeded}
      />
      <LiveInferenceCard
        modelApi={context.modelApi}
        modelName={context.modelName}
        aliasName={aliasName}
        modelId={context.modelId}
        latestVersion={context.latestVersion}
        currentAlias={context.currentAlias}
        runId={runIdForCard}
      />
      <ModelApiCard modelApi={context.modelApi} sourceKind={source.kind} />
    </div>
  );
}
