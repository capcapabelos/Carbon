// ═══════════════════════════════════════════════════════════════════
// templates/mailchimp.ts — Connector template for Mailchimp
//
// 14 actions across four resources — Member, MemberTag, ListGroup
// and Campaign.  No fields are pre-seeded — the user decides which
// attributes travel in each direction via the "Add custom column"
// buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const mailchimpTemplate: ConnectorTemplate = {
  service: 'mailchimp',
  displayName: 'Mailchimp',
  description: 'Sync audiences/members, manage tags and dispatch campaigns for email marketing workflows',
  category: 'marketing',
  nodeNameForIcon: 'mailchimp',

  actions: [
    // ─────────────────────────────────────────────────────────
    // MEMBER
    // ─────────────────────────────────────────────────────────

    // ── 1. Create Member ───────────────────────────────────
    {
      resource: 'member',
      operation: 'create',
      displayName: 'Create a Member',
      description: 'Add a subscriber to a list — add input columns for list/email/status and merge fields, output columns to capture the returned id/subscriber_hash/web_id',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Delete Member ───────────────────────────────────
    {
      resource: 'member',
      operation: 'delete',
      displayName: 'Delete a Member',
      description: 'Archive a member by email (soft delete — sets status to cleaned; reversible via update). Add input columns to drive list/email from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 3. Get Member ──────────────────────────────────────
    {
      resource: 'member',
      operation: 'get',
      displayName: 'Get a Member',
      description: 'Fetch a single member by list + email — add output columns for each field to read (email/status/merge_fields/tags/stats)',
      direction: 'read',
      fields: [],
    },

    // ── 4. Get Many Members ────────────────────────────────
    {
      resource: 'member',
      operation: 'getAll',
      displayName: 'Get Many Members',
      description: 'List members of an audience with offset pagination — add output columns per member field to feed a subscriber-directory OT. Composite identity is (list_id, subscriber_hash); use a synthetic column or single-list scope as the OT PK',
      direction: 'read',
      fields: [],
    },

    // ── 5. Update Member ───────────────────────────────────
    {
      resource: 'member',
      operation: 'update',
      displayName: 'Update a Member',
      description: 'Modify a member by list + email (status transitions, merge fields, vip, language) — add input columns to drive the changes, output columns to capture the refreshed member',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // MEMBER TAG
    // ─────────────────────────────────────────────────────────

    // ── 6. Add Tags to Member ──────────────────────────────
    {
      resource: 'memberTag',
      operation: 'create',
      displayName: 'Add Tags to a Member',
      description: 'Apply one or more tags to a member — add input columns for list/email/tags array',
      direction: 'write',
      fields: [],
    },

    // ── 7. Remove Tags from Member ─────────────────────────
    {
      resource: 'memberTag',
      operation: 'delete',
      displayName: 'Remove Tags from a Member',
      description: 'Remove one or more tags from a member — add input columns for list/email/tags array',
      direction: 'write',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // LIST GROUP
    // ─────────────────────────────────────────────────────────

    // ── 8. Get Many List Groups ────────────────────────────
    {
      resource: 'listGroup',
      operation: 'getAll',
      displayName: 'Get Many List Groups',
      description: 'List interest-group entries within an interest category on a list — add input columns for list/groupCategory, output columns per group to feed a segmentation OT',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // CAMPAIGN
    // ─────────────────────────────────────────────────────────

    // ── 9. Delete Campaign ─────────────────────────────────
    {
      resource: 'campaign',
      operation: 'delete',
      displayName: 'Delete a Campaign',
      description: 'Remove a campaign by id — add input columns to drive the campaignId from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 10. Get Campaign ───────────────────────────────────
    {
      resource: 'campaign',
      operation: 'get',
      displayName: 'Get a Campaign',
      description: 'Fetch a single campaign by id — add output columns for each field to read (status/type/recipients/settings/send_time)',
      direction: 'read',
      fields: [],
    },

    // ── 11. Get Many Campaigns ─────────────────────────────
    {
      resource: 'campaign',
      operation: 'getAll',
      displayName: 'Get Many Campaigns',
      description: 'List campaigns with offset pagination and status/date filters — add output columns per campaign field to feed a marketing-inventory OT',
      direction: 'read',
      fields: [],
    },

    // ── 12. Replicate Campaign ─────────────────────────────
    {
      resource: 'campaign',
      operation: 'replicate',
      displayName: 'Replicate a Campaign',
      description: 'Duplicate an existing campaign — add input columns to drive the source campaignId, output columns to capture the returned new campaign id',
      direction: 'readwrite',
      fields: [],
    },

    // ── 13. Resend Campaign ────────────────────────────────
    {
      resource: 'campaign',
      operation: 'resend',
      displayName: 'Resend a Campaign',
      description: 'Create and send a re-send version of a sent campaign (to unopened / non-clickers) — add input columns to drive the source campaignId, output columns to capture the new resend campaign id',
      direction: 'readwrite',
      fields: [],
    },

    // ── 14. Send Campaign ──────────────────────────────────
    {
      resource: 'campaign',
      operation: 'send',
      displayName: 'Send a Campaign',
      description: 'Trigger the send of a prepared campaign — add input columns to drive the campaignId from upstream data',
      direction: 'write',
      fields: [],
    },
  ],
};
