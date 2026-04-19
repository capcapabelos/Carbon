// ═══════════════════════════════════════════════════════════════════
// templates/linear.ts — Connector template for Linear
//
// 7 actions across two resources — Issue and Comment.  No fields
// are pre-seeded — the user decides which attributes travel in
// each direction via the "Add custom column" buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const linearTemplate: ConnectorTemplate = {
  service: 'linear',
  displayName: 'Linear',
  description: 'Read, create and update issues and comments in Linear — GraphQL-native, UUID-keyed, no custom fields',
  category: 'project_management',
  nodeNameForIcon: 'linear',

  actions: [
    // ─────────────────────────────────────────────────────────
    // ISSUE
    // ─────────────────────────────────────────────────────────

    // ── 1. Create Issue ────────────────────────────────────
    {
      resource: 'issue',
      operation: 'create',
      displayName: 'Create an Issue',
      description: 'Create a new Linear issue — add input columns for teamId/title/description/assigneeId/priority/stateId, output columns to capture the returned id/identifier/url',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Delete Issue ────────────────────────────────────
    {
      resource: 'issue',
      operation: 'delete',
      displayName: 'Delete an Issue',
      description: 'Remove an issue by id — add input columns to drive the issueId from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 3. Get Issue ───────────────────────────────────────
    {
      resource: 'issue',
      operation: 'get',
      displayName: 'Get an Issue',
      description: 'Fetch a single issue by id (includes nested state, assignee, team, labels) — add output columns for each field to read',
      direction: 'read',
      fields: [],
    },

    // ── 4. Get Many Issues ─────────────────────────────────
    {
      resource: 'issue',
      operation: 'getAll',
      displayName: 'Get Many Issues',
      description: 'List issues with GraphQL cursor pagination — add output columns per issue field to feed an inventory OT keyed on id (UUID, globally stable)',
      direction: 'read',
      fields: [],
    },

    // ── 5. Update Issue ────────────────────────────────────
    {
      resource: 'issue',
      operation: 'update',
      displayName: 'Update an Issue',
      description: 'Modify fields of an existing issue (title/description/assignee/priority/state/team) — add input columns to drive the changes, output columns to capture the refreshed issue',
      direction: 'readwrite',
      fields: [],
    },

    // ── 6. Add Link to Issue ───────────────────────────────
    {
      resource: 'issue',
      operation: 'addLink',
      displayName: 'Add a Link to an Issue',
      description: 'Attach a URL link to an issue — add input columns for issueId and link URL, output columns to capture the returned attachment metadata',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // COMMENT
    // ─────────────────────────────────────────────────────────

    // ── 7. Add Comment ─────────────────────────────────────
    {
      resource: 'comment',
      operation: 'addComment',
      displayName: 'Add a Comment',
      description: 'Post a comment on an issue (optional parentId for threaded replies) — add input columns for issueId/comment body/parentId, output columns to capture the returned comment id and timestamps',
      direction: 'readwrite',
      fields: [],
    },
  ],
};
