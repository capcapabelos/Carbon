// ═══════════════════════════════════════════════════════════════════
// templates/awsiam.ts — Connector template for AWS IAM
//
// 12 actions across two resources: User and Group.  No fields are
// pre-seeded — the user decides which attributes travel in each
// direction via the "Add custom column" buttons.
//
// ── Nature of this service ──
// IAM is a *security governance* surface, not a data store.  The
// ObjectTypes that mirror IAM represent a security inventory:
// who exists, what groups they belong to, what paths segment them.
// Think "GRC audit sync", not "business domain CRUD".
//
// ── Identity ──
// Natural PKs are human-readable and unique within an account:
//   User  → UserName
//   Group → GroupName
// No composite keys.  User-group membership is a many-to-many
// relationship expressed via `user:addToGroup` / `removeFromGroup`;
// the current OT schema does not model it as a linkable entity so
// membership is captured by firing those actions imperatively.
//
// ── Direction rationale for update/add/remove ──
// Unlike Airtable/Supabase, IAM's `update`, `addToGroup` and
// `removeFromGroup` all return a bare `{updated|added|removed,…}`
// acknowledgement — there is no meaningful object to read back, so
// these are flagged `write` (Input section only).  `create` still
// returns a full User/Group and stays `readwrite`.
//
// ── Pagination caveat ──
// `user:getMany` / `group:getMany` do not yet follow IAM's
// `Marker`/`IsTruncated` tokens — this is addressed separately in
// the executor layer.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const awsIamTemplate: ConnectorTemplate = {
  service: 'awsiam',
  displayName: 'AWS IAM',
  description: 'Manage users, groups and group memberships in AWS IAM identity directories',
  category: 'cloud',
  nodeNameForIcon: 'awsiam',

  actions: [
    // ─────────────────────────────────────────────────────────
    // USER
    // ─────────────────────────────────────────────────────────

    // ── 1. Create User ─────────────────────────────────────
    {
      resource: 'user',
      operation: 'create',
      displayName: 'Create a User',
      description: 'Provision a new IAM user — add input columns for what to send, output columns to capture the UserId/ARN/CreateDate',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Delete User ─────────────────────────────────────
    {
      resource: 'user',
      operation: 'delete',
      displayName: 'Delete a User',
      description: 'Remove an IAM user by name — add input columns if you need to drive the username from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 3. Get User ────────────────────────────────────────
    {
      resource: 'user',
      operation: 'get',
      displayName: 'Get a User',
      description: 'Fetch one user by name — add output columns for each attribute to read',
      direction: 'read',
      fields: [],
    },

    // ── 4. Get Many Users ──────────────────────────────────
    {
      resource: 'user',
      operation: 'getMany',
      displayName: 'Get Many Users',
      description: 'List users in the account — add output columns for each attribute to capture into your inventory OT',
      direction: 'read',
      fields: [],
    },

    // ── 5. Update User ─────────────────────────────────────
    {
      resource: 'user',
      operation: 'update',
      displayName: 'Update a User',
      description: 'Rename a user or change its path — add input columns to drive the username and new values',
      direction: 'write',
      fields: [],
    },

    // ── 6. Add User To Group ───────────────────────────────
    {
      resource: 'user',
      operation: 'addToGroup',
      displayName: 'Add a User to a Group',
      description: 'Attach a user to a group — add input columns to drive the username and group name',
      direction: 'write',
      fields: [],
    },

    // ── 7. Remove User From Group ──────────────────────────
    {
      resource: 'user',
      operation: 'removeFromGroup',
      displayName: 'Remove a User from a Group',
      description: 'Detach a user from a group — add input columns to drive the username and group name',
      direction: 'write',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // GROUP
    // ─────────────────────────────────────────────────────────

    // ── 8. Create Group ────────────────────────────────────
    {
      resource: 'group',
      operation: 'create',
      displayName: 'Create a Group',
      description: 'Provision a new IAM group — add input columns for what to send, output columns to capture the GroupId/ARN/CreateDate',
      direction: 'readwrite',
      fields: [],
    },

    // ── 9. Delete Group ────────────────────────────────────
    {
      resource: 'group',
      operation: 'delete',
      displayName: 'Delete a Group',
      description: 'Remove an IAM group by name — add input columns if you need to drive the group name from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 10. Get Group ──────────────────────────────────────
    {
      resource: 'group',
      operation: 'get',
      displayName: 'Get a Group',
      description: 'Fetch one group by name — add output columns for each field to read',
      direction: 'read',
      fields: [],
    },

    // ── 11. Get Many Groups ────────────────────────────────
    {
      resource: 'group',
      operation: 'getMany',
      displayName: 'Get Many Groups',
      description: 'List groups in the account — add output columns for each field to capture into your inventory OT',
      direction: 'read',
      fields: [],
    },

    // ── 12. Update Group ───────────────────────────────────
    {
      resource: 'group',
      operation: 'update',
      displayName: 'Update a Group',
      description: 'Rename a group or change its path — add input columns to drive the group name and new values',
      direction: 'write',
      fields: [],
    },
  ],
};
