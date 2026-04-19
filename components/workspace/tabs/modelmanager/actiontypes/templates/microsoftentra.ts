// ═══════════════════════════════════════════════════════════════════
// templates/microsoftentra.ts — Connector template for Microsoft Entra ID
//
// 10 actions across two resources — User and Group — via Microsoft
// Graph API.  No fields are pre-seeded — the user decides which
// attributes travel in each direction via the "Add custom column"
// buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const microsoftEntraTemplate: ConnectorTemplate = {
  service: 'entra',
  displayName: 'Microsoft Entra ID',
  description: 'Read and write users and groups in Microsoft Entra ID (formerly Azure AD) via Microsoft Graph',
  category: 'cloud',
  nodeNameForIcon: 'entra',

  actions: [
    // ─────────────────────────────────────────────────────────
    // USER
    // ─────────────────────────────────────────────────────────

    // ── 1. Create User ─────────────────────────────────────
    {
      resource: 'user',
      operation: 'create',
      displayName: 'Create a User',
      description: 'Provision a new Entra user — add input columns for displayName/userPrincipalName/password/givenName/surname and any directory attributes, output columns to capture the returned id (GUID) and profile',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Delete User ─────────────────────────────────────
    {
      resource: 'user',
      operation: 'delete',
      displayName: 'Delete a User',
      description: 'Soft-delete a user (moved to recycle bin for 30 days) — add input columns to drive the userId (GUID or userPrincipalName) from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 3. Get User ────────────────────────────────────────
    {
      resource: 'user',
      operation: 'get',
      displayName: 'Get a User',
      description: 'Fetch a single user by id or userPrincipalName — add output columns for each Graph profile field to read',
      direction: 'read',
      fields: [],
    },

    // ── 4. Get Many Users ──────────────────────────────────
    {
      resource: 'user',
      operation: 'getAll',
      displayName: 'Get Many Users',
      description: 'List users with Graph `@odata.nextLink` pagination and optional $filter/$select — add output columns per user field to feed an employee-directory OT keyed on id (GUID)',
      direction: 'read',
      fields: [],
    },

    // ── 5. Update User ─────────────────────────────────────
    {
      resource: 'user',
      operation: 'update',
      displayName: 'Update a User',
      description: 'Modify a user\'s profile (displayName/department/jobTitle/officeLocation/accountEnabled…) — add input columns to drive the changes, output columns to capture the refreshed user',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // GROUP
    // ─────────────────────────────────────────────────────────

    // ── 6. Create Group ────────────────────────────────────
    {
      resource: 'group',
      operation: 'create',
      displayName: 'Create a Group',
      description: 'Provision a new Entra group (security or Microsoft 365) — add input columns for displayName/groupType/mailNickname/description/visibility, output columns to capture the returned id (GUID)',
      direction: 'readwrite',
      fields: [],
    },

    // ── 7. Delete Group ────────────────────────────────────
    {
      resource: 'group',
      operation: 'delete',
      displayName: 'Delete a Group',
      description: 'Soft-delete a group (recycle bin for 30 days) — add input columns to drive the groupId from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 8. Get Group ───────────────────────────────────────
    {
      resource: 'group',
      operation: 'get',
      displayName: 'Get a Group',
      description: 'Fetch a single group by id — add output columns for each Graph field to read',
      direction: 'read',
      fields: [],
    },

    // ── 9. Get Many Groups ─────────────────────────────────
    {
      resource: 'group',
      operation: 'getAll',
      displayName: 'Get Many Groups',
      description: 'List groups with Graph `@odata.nextLink` pagination — add output columns per group field to feed a security-group-inventory OT',
      direction: 'read',
      fields: [],
    },

    // ── 10. Update Group ───────────────────────────────────
    {
      resource: 'group',
      operation: 'update',
      displayName: 'Update a Group',
      description: 'Modify a group\'s attributes (displayName/description/mailEnabled/visibility) — add input columns to drive the changes, output columns to capture the refreshed group',
      direction: 'readwrite',
      fields: [],
    },
  ],
};
