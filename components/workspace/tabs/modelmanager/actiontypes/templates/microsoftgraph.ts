// ═══════════════════════════════════════════════════════════════════
// templates/microsoftgraph.ts — Connector template for Microsoft
// Graph Security (SecureScore + SecureScoreControlProfile)
//
// 5 actions across two resources.  No fields are pre-seeded — the
// user decides which attributes travel in each direction via the
// "Add custom column" buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const microsoftGraphSecurityTemplate: ConnectorTemplate = {
  service: 'graphsecurity',
  displayName: 'Microsoft Graph Security',
  description: 'Read tenant security posture scores and control-profile catalogs across the Microsoft security stack (Defender, Cloud App Security, ATP, Intune)',
  category: 'cloud',
  nodeNameForIcon: 'graphsecurity',

  actions: [
    // ─────────────────────────────────────────────────────────
    // SECURE SCORE — daily tenant posture snapshots
    // ─────────────────────────────────────────────────────────

    // ── 1. Get Secure Score ────────────────────────────────
    {
      resource: 'secureScore',
      operation: 'get',
      displayName: 'Get a Secure Score',
      description: 'Fetch a single secure score by id (date-based) — add output columns for currentScore/maxScore/activeUserCount/createdDateTime/controlScores to feed a posture OT',
      direction: 'read',
      fields: [],
    },

    // ── 2. Get Many Secure Scores ──────────────────────────
    {
      resource: 'secureScore',
      operation: 'getAll',
      displayName: 'Get Many Secure Scores',
      description: 'List secure scores over time with OData $filter and Graph pagination — add output columns per score field to feed a time-series posture OT (trend analytics, score-over-days dashboards)',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // SECURE SCORE CONTROL PROFILE — compliance control catalog
    // ─────────────────────────────────────────────────────────

    // ── 3. Get Control Profile ─────────────────────────────
    {
      resource: 'secureScoreControlProfile',
      operation: 'get',
      displayName: 'Get a Control Profile',
      description: 'Fetch a single control-profile definition by id — add output columns for title/controlCategory/tier/maxScore/threats/remediation',
      direction: 'read',
      fields: [],
    },

    // ── 4. Get Many Control Profiles ───────────────────────
    {
      resource: 'secureScoreControlProfile',
      operation: 'getAll',
      displayName: 'Get Many Control Profiles',
      description: 'List security control profiles with OData $filter and Graph pagination — add output columns per profile field to feed a security-control catalog OT',
      direction: 'read',
      fields: [],
    },

    // ── 5. Update Control Profile ──────────────────────────
    {
      resource: 'secureScoreControlProfile',
      operation: 'update',
      displayName: 'Update a Control Profile',
      description: 'Update a control profile\'s assignment and state (Default/Ignored/ThirdParty) plus tenantNote/comment — add input columns for the changes. Natural trigger to log compliance exceptions in an audit OT',
      direction: 'write',
      fields: [],
    },
  ],
};
