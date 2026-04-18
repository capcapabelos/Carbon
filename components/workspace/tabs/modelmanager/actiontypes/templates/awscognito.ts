// ═══════════════════════════════════════════════════════════════════
// templates/awscognito.ts — Connector template for AWS Cognito
//
// 12 actions across 3 resources (User, Group, UserPool).  No fields
// are pre-seeded — the user decides which attributes travel in each
// direction via the "Add custom column" buttons.  User pool ID and
// connection config live in the connection step, not the mapping.
//
// Identity note: Cognito uses `username` as the canonical PK for users
// and `groupName` for groups.  The UI will enforce a PK identity
// anchor on read actions just like other services.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const awsCognitoTemplate: ConnectorTemplate = {
  service: 'awscognito',
  displayName: 'AWS Cognito',
  description: 'Manage users, groups and user pools in AWS Cognito identity directories',
  category: 'cloud',
  nodeNameForIcon: 'awscognito',

  actions: [
    // ─────────────────────────────────────────────────────────
    // USER
    // ─────────────────────────────────────────────────────────

    // ── 1. Create User ─────────────────────────────────────
    {
      resource: 'user',
      operation: 'create',
      displayName: 'Create a User',
      description: 'Provision a new user in the pool — add input columns for attributes to send, output columns for what to read back',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Delete User ─────────────────────────────────────
    {
      resource: 'user',
      operation: 'delete',
      displayName: 'Delete a User',
      description: 'Remove a user — add input columns if you need to drive the username from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 3. Get User ────────────────────────────────────────
    {
      resource: 'user',
      operation: 'get',
      displayName: 'Get a User',
      description: 'Fetch one user by username — add output columns for each attribute to read',
      direction: 'read',
      fields: [],
    },

    // ── 4. Get Many Users ──────────────────────────────────
    {
      resource: 'user',
      operation: 'getMany',
      displayName: 'Get Many Users',
      description: 'List users from the pool — add output columns for each attribute to capture',
      direction: 'read',
      fields: [],
    },

    // ── 5. Update User ─────────────────────────────────────
    {
      resource: 'user',
      operation: 'update',
      displayName: 'Update a User',
      description: 'Modify attributes on an existing user — add input columns for what to send, output columns for what to read back',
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
      description: 'Create a new authorization group — add input columns for what to send, output columns for what to read back',
      direction: 'readwrite',
      fields: [],
    },

    // ── 7. Delete Group ────────────────────────────────────
    {
      resource: 'group',
      operation: 'delete',
      displayName: 'Delete a Group',
      description: 'Remove a group — add input columns if you need to drive the group name from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 8. Get Group ───────────────────────────────────────
    {
      resource: 'group',
      operation: 'get',
      displayName: 'Get a Group',
      description: 'Fetch one group by name — add output columns for each field to read',
      direction: 'read',
      fields: [],
    },

    // ── 9. Get Many Groups ─────────────────────────────────
    {
      resource: 'group',
      operation: 'getMany',
      displayName: 'Get Many Groups',
      description: 'List groups in the pool — add output columns for each field to capture',
      direction: 'read',
      fields: [],
    },

    // ── 10. Update Group ───────────────────────────────────
    {
      resource: 'group',
      operation: 'update',
      displayName: 'Update a Group',
      description: 'Modify an existing group — add input columns for what to send, output columns for what to read back',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // USER POOL
    // ─────────────────────────────────────────────────────────

    // ── 11. Get User Pool ──────────────────────────────────
    {
      resource: 'userPool',
      operation: 'get',
      displayName: 'Get a User Pool',
      description: 'Describe a user pool — add output columns for each configuration field to capture',
      direction: 'read',
      fields: [],
    },

    // ── 12. Get Many User Pools ────────────────────────────
    {
      resource: 'userPool',
      operation: 'getMany',
      displayName: 'Get Many User Pools',
      description: 'List user pools in the account — add output columns for each field to capture',
      direction: 'read',
      fields: [],
    },
  ],
};
