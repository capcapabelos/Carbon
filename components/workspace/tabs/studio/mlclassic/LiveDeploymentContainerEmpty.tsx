'use client';

import React from 'react';
import c from './containerImages.module.css';

// ─────────────────────────────────────────────────────────────────────
// LiveDeploymentContainerEmpty — shown in the Live deployment tab when
// the model is sourced from a container BUT no version has been
// pushed yet. Visual scaffolding only — matches the final layout so
// the user understands what's coming once they push an image:
//
//   • Deployment details (status / Deployment RID / Build RID) with a
//     disabled toggle in the top-right that flips to "auto-deploy" once
//     a build exists.
//   • Live Inference — loading spinner while the deployment is being
//     provisioned. Will become the inference console post-push.
//   • Replicas / Logs / Usage — collapsed accordions, ready to surface
//     real data once the first replica boots.
//
// No data fetching here; this component is purely presentational. The
// container build/deploy pipeline isn't wired yet, so wiring it later
// is just a matter of swapping these blocks for live data.
// ─────────────────────────────────────────────────────────────────────

export default function LiveDeploymentContainerEmpty() {
  return (
    <div className={c.deployTab}>

      {/* ── Deployment details ── */}
      <div className={c.deployCard}>
        <div className={c.deployCardHeader}>
          <span className={c.deployCardTitle}>
            Deployment details
            <InfoIcon />
          </span>
          <span className={c.toggleTrack} aria-hidden="true" />
        </div>
        <div className={c.deployCardBody}>
          <div className={c.detailGrid}>
            <span className={c.detailLabel}>Deployment status</span>
            <span className={c.detailValue}></span>

            <span className={c.detailLabel}>Deployment RID</span>
            <span className={c.detailValue}><span className={c.skel} /></span>

            <span className={c.detailLabel}>Build RID</span>
            <span className={c.detailValue}><span className={c.skel} /></span>
          </div>
        </div>
      </div>

      {/* ── Live Inference (loading) ── */}
      <div className={c.deployCard}>
        <div className={c.deployCardHeader}>
          <span className={c.deployCardTitle}>Live Inference</span>
        </div>
        <div className={c.inferenceCenter}>
          <div className={c.spinner} role="status" aria-label="Loading live inference" />
          <span className={c.inferenceLabel}>Loading</span>
        </div>
      </div>

      {/* ── Replicas / Logs / Usage (collapsed) ── */}
      <CollapsedSection title="Replicas" />
      <CollapsedSection title="Logs" />
      <CollapsedSection title="Usage" />

    </div>
  );
}


function CollapsedSection({ title }: { title: string }) {
  return (
    <details className={c.accordion}>
      <summary className={c.accordionSummary}>
        <span>{title}</span>
        <ChevronDown />
      </summary>
      <div className={c.accordionBody}>
        Nothing to show yet — appears once your container is deployed.
      </div>
    </details>
  );
}

function InfoIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={c.deployCardInfoIcon}
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="6.5" />
      <line x1="8" y1="11" x2="8" y2="7.5" />
      <circle cx="8" cy="5" r="0.5" fill="currentColor" />
    </svg>
  );
}

function ChevronDown() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={c.accordionChevron}
      aria-hidden="true"
    >
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}
