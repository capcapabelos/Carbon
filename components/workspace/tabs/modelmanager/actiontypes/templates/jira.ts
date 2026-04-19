// ═══════════════════════════════════════════════════════════════════
// templates/jira.ts — Connector template for Jira Software
//
// 20 actions across four resources — Issue, IssueAttachment,
// IssueComment and User.  No fields are pre-seeded — the user
// decides which attributes (including custom fields
// `customfield_XXXXX`) travel in each direction via the "Add
// custom column" buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const jiraTemplate: ConnectorTemplate = {
  service: 'jira',
  displayName: 'Jira Software',
  description: 'Read, create and update issues, comments and attachments in Jira Cloud / Server / Data Center',
  category: 'project_management',
  nodeNameForIcon: 'jira',

  actions: [
    // ─────────────────────────────────────────────────────────
    // ISSUE
    // ─────────────────────────────────────────────────────────

    // ── 1. Create Issue ────────────────────────────────────
    {
      resource: 'issue',
      operation: 'create',
      displayName: 'Create an Issue',
      description: 'Create a new Jira issue — add input columns for project/issueType/summary/description/assignee/labels and custom fields, output columns to capture the returned id/key/self',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Delete Issue ────────────────────────────────────
    {
      resource: 'issue',
      operation: 'delete',
      displayName: 'Delete an Issue',
      description: 'Remove an issue by key — add input columns to drive the issueKey from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 3. Get Issue ───────────────────────────────────────
    {
      resource: 'issue',
      operation: 'get',
      displayName: 'Get an Issue',
      description: 'Fetch a single issue by key — add output columns for each field to read (standard + customfield_*)',
      direction: 'read',
      fields: [],
    },

    // ── 4. Get Many Issues ─────────────────────────────────
    {
      resource: 'issue',
      operation: 'getAll',
      displayName: 'Get Many Issues (JQL)',
      description: 'Search issues with a JQL query — add input columns for the jql/fields/expand, output columns per issue field to feed an inventory OT keyed on id',
      direction: 'read',
      fields: [],
    },

    // ── 5. Update Issue ────────────────────────────────────
    {
      resource: 'issue',
      operation: 'update',
      displayName: 'Update an Issue',
      description: 'Modify fields of an existing issue (including status via transition id) — add input columns to drive the changes, output columns to capture the refreshed issue',
      direction: 'readwrite',
      fields: [],
    },

    // ── 6. Get Issue Changelog ─────────────────────────────
    {
      resource: 'issue',
      operation: 'changelog',
      displayName: 'Get Issue Changelog',
      description: 'Fetch the history of an issue — add output columns per change entry to feed an audit OT',
      direction: 'read',
      fields: [],
    },

    // ── 7. Get Available Transitions ───────────────────────
    {
      resource: 'issue',
      operation: 'transitions',
      displayName: 'Get Available Transitions',
      description: 'List available status transitions for an issue — add output columns for transitionId/name/targetStatus to feed a lookup OT used by subsequent update actions',
      direction: 'read',
      fields: [],
    },

    // ── 8. Notify Watchers ─────────────────────────────────
    {
      resource: 'issue',
      operation: 'notify',
      displayName: 'Notify Watchers',
      description: 'Send a notification about an issue — add input columns to drive issueKey/subject/message/recipients from upstream data',
      direction: 'write',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // ISSUE ATTACHMENT
    // ─────────────────────────────────────────────────────────

    // ── 9. Add Attachment ──────────────────────────────────
    {
      resource: 'issueAttachment',
      operation: 'add',
      displayName: 'Add an Attachment',
      description: 'Attach a file to an issue — add input columns for issueKey and binary content, output columns to capture the returned attachment metadata',
      direction: 'readwrite',
      fields: [],
    },

    // ── 10. Get Attachment ─────────────────────────────────
    {
      resource: 'issueAttachment',
      operation: 'get',
      displayName: 'Get an Attachment',
      description: 'Fetch attachment metadata by attachmentId — add output columns for filename/size/content/author',
      direction: 'read',
      fields: [],
    },

    // ── 11. Get Many Attachments ───────────────────────────
    {
      resource: 'issueAttachment',
      operation: 'getAll',
      displayName: 'Get Many Attachments',
      description: 'List attachments embedded in an issue — add output columns per attachment field to feed an attachments OT',
      direction: 'read',
      fields: [],
    },

    // ── 12. Remove Attachment ──────────────────────────────
    {
      resource: 'issueAttachment',
      operation: 'remove',
      displayName: 'Remove an Attachment',
      description: 'Delete an attachment by id — add input columns to drive the attachmentId from upstream data',
      direction: 'write',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // ISSUE COMMENT
    // ─────────────────────────────────────────────────────────

    // ── 13. Add Comment ────────────────────────────────────
    {
      resource: 'issueComment',
      operation: 'add',
      displayName: 'Add a Comment',
      description: 'Post a comment on an issue — add input columns for issueKey/comment, output columns to capture the comment id/author/created timestamps',
      direction: 'readwrite',
      fields: [],
    },

    // ── 14. Get Comment ────────────────────────────────────
    {
      resource: 'issueComment',
      operation: 'get',
      displayName: 'Get a Comment',
      description: 'Fetch a single comment by issueKey + commentId — add output columns for each field to read',
      direction: 'read',
      fields: [],
    },

    // ── 15. Get Many Comments ──────────────────────────────
    {
      resource: 'issueComment',
      operation: 'getAll',
      displayName: 'Get Many Comments',
      description: 'List comments on an issue — add output columns per comment field to feed a conversation-timeline OT',
      direction: 'read',
      fields: [],
    },

    // ── 16. Remove Comment ─────────────────────────────────
    {
      resource: 'issueComment',
      operation: 'remove',
      displayName: 'Remove a Comment',
      description: 'Delete a comment by issueKey + commentId — add input columns to drive both from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 17. Update Comment ─────────────────────────────────
    {
      resource: 'issueComment',
      operation: 'update',
      displayName: 'Update a Comment',
      description: 'Edit an existing comment — add input columns for issueKey/commentId/comment, output columns to capture the refreshed comment',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // USER
    // ─────────────────────────────────────────────────────────

    // ── 18. Create User ────────────────────────────────────
    {
      resource: 'user',
      operation: 'create',
      displayName: 'Create a User',
      description: 'Provision a new Jira user — add input columns for email/displayName/username, output columns to capture the returned accountId',
      direction: 'readwrite',
      fields: [],
    },

    // ── 19. Get User ───────────────────────────────────────
    {
      resource: 'user',
      operation: 'get',
      displayName: 'Get a User',
      description: 'Fetch a user by accountId — add output columns for displayName/emailAddress/active/timeZone',
      direction: 'read',
      fields: [],
    },

    // ── 20. Delete User ────────────────────────────────────
    {
      resource: 'user',
      operation: 'delete',
      displayName: 'Delete a User',
      description: 'Remove a user by accountId — add input columns to drive the accountId from upstream data',
      direction: 'write',
      fields: [],
    },
  ],
};
