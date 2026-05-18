// components/workspace/tabs/jupyter/side-panel/MLPanel.tsx
//
// ML side-panel entry point — assembles the three zones:
//
//   1. Recent Runs   — last 5 runs with live status + auto-refresh
//   2. Models        — registry cards with predict snippet action
//   3. Wizard CTA    — "Train new model" in the header activates
//                      the 4-step wizard (Phase 3/4)
//
// workspaceId is obtained from the Clerk user claim (sub-claim:
// workspace_id injected by the ClerkAuthenticator). The panel falls
// back gracefully when it is not yet resolvable.

'use client';

import React, { useState } from 'react';
import { useUser } from '@clerk/nextjs';
import { useHubBridge } from './_ml/hooks/useHubBridge';
import { useMLRecentRuns } from './_ml/hooks/useMLRecentRuns';
import { RecentRunsSection } from './_ml/MLPanel.recent';
import { ModelsSection } from './_ml/MLPanel.models';
import { MLWizard } from './_ml/wizard/MLWizard';
import sp from './sidePanel.module.css';
import type { RailPanelBodyProps } from './panels';

// ─────────────────────────────────────────────────────────────────
// Panel header — "Train new model" CTA + kernel status badge
// ─────────────────────────────────────────────────────────────────

function PanelHeaderML({
  onTrainNew,
  kernelReady,
  kernelStatus,
}: {
  onTrainNew: () => void;
  kernelReady: boolean;
  kernelStatus: string;
}) {
  const statusColour =
    kernelStatus === 'running' ? '#22c55e' :
    kernelStatus === 'starting' ? '#f59e0b' :
    'var(--ws-text-secondary)';

  return (
    <div
      style={{
        padding: '10px 12px 8px',
        borderBottom: '1px solid rgba(255,255,255,0.06)',
      }}
    >
      {/* Title row */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text)' }}>
            ML
          </div>
          <div style={{ fontSize: 11, color: 'var(--ws-text-secondary)' }}>
            Train + register models
          </div>
        </div>
        {/* Kernel status badge */}
        <span
          style={{
            fontSize: 10,
            fontWeight: 600,
            color: statusColour,
            background: 'rgba(255,255,255,0.05)',
            borderRadius: 4,
            padding: '2px 6px',
            textTransform: 'capitalize',
          }}
        >
          {kernelStatus}
        </span>
      </div>

      {/* CTA button */}
      <button
        type="button"
        onClick={onTrainNew}
        disabled={!kernelReady}
        title={kernelReady ? undefined : 'Start your kernel first to train a model'}
        style={{
          width: '100%',
          padding: '6px 12px',
          fontSize: 12,
          fontWeight: 600,
          borderRadius: 6,
          border: 'none',
          cursor: kernelReady ? 'pointer' : 'not-allowed',
          opacity: kernelReady ? 1 : 0.45,
          background: kernelReady
            ? 'var(--ws-accent-primary, #4B83F0)'
            : 'rgba(255,255,255,0.08)',
          color: kernelReady ? '#fff' : 'var(--ws-text-secondary)',
          transition: 'opacity 0.15s ease, background 0.15s ease',
        }}
      >
        + Train new model
      </button>
    </div>
  );
}

// WizardPlaceholder removed — replaced by real MLWizard (Phase 3).

// ─────────────────────────────────────────────────────────────────
// MLPanel — root component
// ─────────────────────────────────────────────────────────────────

export default function MLPanel({ notebookId }: RailPanelBodyProps) {
  const { user } = useUser();
  const [wizardActive, setWizardActive] = useState(false);

  // workspaceId is stored in Clerk's public metadata by the platform.
  // Fall back to empty string — hooks will show empty states gracefully.
  const workspaceId =
    (user?.publicMetadata?.workspaceId as string | undefined) ?? '';

  const bridge = useHubBridge(notebookId);

  // Get the latest publishedVersionId from recent runs to wire
  // surgical model-list invalidation (see useMLModels internals).
  const { latestPublishedVersionId } = useMLRecentRuns(workspaceId);

  return (
    <div className={sp.tabRoot}>
      <PanelHeaderML
        onTrainNew={() => setWizardActive(true)}
        kernelReady={bridge.ready}
        kernelStatus={bridge.status}
      />

      {wizardActive ? (
        <MLWizard
          notebookId={notebookId}
          workspaceId={workspaceId}
          bridge={bridge}
          onClose={() => setWizardActive(false)}
        />
      ) : (
        <>
          <RecentRunsSection workspaceId={workspaceId} />
          <ModelsSection
            workspaceId={workspaceId}
            bridge={bridge}
            watchPublishedVersionId={latestPublishedVersionId}
          />
        </>
      )}
    </div>
  );
}
