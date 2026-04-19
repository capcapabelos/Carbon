// ═══════════════════════════════════════════════════════════════════
// templates/cortex.ts — Connector template for Cortex (TheHive Project)
//
// 4 actions across three resources — analyzer, job and responder.
// No fields are pre-seeded — the user decides which attributes
// travel in each direction via the "Add custom column" buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const cortexTemplate: ConnectorTemplate = {
  service: 'cortex',
  displayName: 'Cortex',
  description: 'Enrich observables (IPs, URLs, hashes, domains…) with Cortex analyzers and execute responders for SOC workflows',
  category: 'analytics',
  nodeNameForIcon: 'cortex',

  actions: [
    // ── 1. Execute Analyzer ────────────────────────────────
    {
      resource: 'analyzer',
      operation: 'execute',
      displayName: 'Execute an Analyzer',
      description: 'Run a Cortex analyzer on an observable — add input columns for the observable type/value/TLP, output columns to capture the job ID and (if timeout > 0) the resolved report taxonomies and verdict',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Get Job ─────────────────────────────────────────
    {
      resource: 'job',
      operation: 'get',
      displayName: 'Get a Job',
      description: 'Fetch job metadata (status, timestamps, analyzer ID) by job ID — add output columns for each field to read',
      direction: 'read',
      fields: [],
    },

    // ── 3. Get Job Report ──────────────────────────────────
    {
      resource: 'job',
      operation: 'report',
      displayName: 'Get a Job Report',
      description: 'Fetch the structured report (taxonomies, summary, full) for a completed job — add output columns to capture whichever sections matter for your OT',
      direction: 'read',
      fields: [],
    },

    // ── 4. Execute Responder ───────────────────────────────
    {
      resource: 'responder',
      operation: 'execute',
      displayName: 'Execute a Responder',
      description: 'Run a Cortex responder to take action on an entity (block IP, disable user, file ticket…) — add input columns for the responder name and entity payload, output columns to capture the returned job ID for audit',
      direction: 'readwrite',
      fields: [],
    },
  ],
};
