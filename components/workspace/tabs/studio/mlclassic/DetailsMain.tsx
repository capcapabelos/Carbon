'use client';

import React, { useState } from 'react';
import e from './experimentsDetails.module.css';

// ─────────────────────────────────────────────────────────────────────
// DetailsMain — main pane of the Details top-tab. Shares the
// About/Schedules sidebar with the Overview tab (rendered by the
// parent MLModelDetail), so this component only owns the right pane.
//
// Two cards stacked:
//   • Resource usage metrics — outer card with date range + external
//     link, hosting two empty inner panels (Transforms, Live
//     deployments).
//   • Job spec — collapsible accordion at the bottom (collapsed by
//     default to keep the surface tidy).
//
// Empty-state only — wired to live data once the resource-management
// + job-spec backends are in place.
// ─────────────────────────────────────────────────────────────────────

export default function DetailsMain() {
  return (
    <div className={e.detMain}>
      <ResourceUsageMetricsCard />
      <JobSpecAccordion />
    </div>
  );
}


function ResourceUsageMetricsCard() {
  const [collapsed, setCollapsed] = useState(false);

  return (
    <div className={e.detResourceCard}>
      <div className={e.detResourceHeader}>
        <span className={e.detResourceTitle}>Resource usage metrics</span>
        <div className={e.detResourceActions}>
          <button type="button" className={e.detDateRangePill}>
            <CalendarIcon /> Last 7 days <ChevronDown />
          </button>
          <a
            className={e.detResourceLink}
            href="#"
            onClick={(ev) => ev.preventDefault()}
          >
            View in Resource Management <ExternalLinkIcon />
          </a>
          <button
            type="button"
            className={e.detResourceCollapseBtn}
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? 'Expand' : 'Collapse'}
          >
            {collapsed ? <ChevronDown /> : <ChevronUp />}
          </button>
        </div>
      </div>
      {!collapsed && (
        <div className={e.detResourceBody}>
          <ResourcePanel title="Transforms" />
          <ResourcePanel title="Live deployments" />
        </div>
      )}
    </div>
  );
}


function ResourcePanel({ title }: { title: string }) {
  return (
    <div className={e.detPanel}>
      <div className={e.detPanelHeader}>
        {title}
        <InfoIcon className={e.detPanelHeaderInfo} />
      </div>
      <div className={e.detPanelEmpty}>
        <ChartEmptyIcon className={e.detPanelEmptyIcon} />
        <h4 className={e.detPanelEmptyTitle}>No usage in time range</h4>
        <p className={e.detPanelEmptyDesc}>
          Expand the time range to view usage for this model.
        </p>
      </div>
    </div>
  );
}


function JobSpecAccordion() {
  return (
    <details className={e.detJobAcc}>
      <summary className={e.detJobAccSummary}>
        <span className={e.detJobAccLeft}>
          Job spec
          <InfoIcon className={e.detJobAccLeftInfo} />
        </span>
        <span className={e.detJobAccRight}>
          <ClipboardIcon />
          <span className={e.detJobAccChevron}><ChevronDown /></span>
        </span>
      </summary>
      <div className={e.detJobAccBody}>
        The job spec for this model will appear once a training run produces one.
      </div>
    </details>
  );
}


// ─────────────────────────────────────────────────────────────────────
// Icons
// ─────────────────────────────────────────────────────────────────────

function CalendarIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.5" y="3.5" width="11" height="10" rx="1" />
      <path d="M2.5 6h11M5 2v3M11 2v3" />
    </svg>
  );
}

function ChevronDown() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

function ChevronUp() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 10l4-4 4 4" />
    </svg>
  );
}

function ExternalLinkIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 13L13 3M7 3h6v6" />
    </svg>
  );
}

function InfoIcon({ className }: { className?: string }) {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="8" cy="8" r="6.5" />
      <line x1="8" y1="11" x2="8" y2="7.5" />
      <circle cx="8" cy="5" r="0.5" fill="currentColor" />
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

function ChartEmptyIcon({ className }: { className?: string }) {
  // Stylised line-chart silhouette used as the "no data" placeholder.
  return (
    <svg width="56" height="44" viewBox="0 0 64 50" fill="currentColor" className={className} aria-hidden="true">
      <path d="M4 38 V16 h3 v22z M11 38 V20 h3 v18z M18 38 V10 h3 v28z M25 38 V22 h3 v16z M32 38 V6 h3 v32z M39 38 V18 h3 v20z M46 38 V14 h3 v24z M53 38 V24 h3 v14z" opacity="0.85" />
      <path d="M2 42 h60 v2 H2z" opacity="0.5" />
    </svg>
  );
}
