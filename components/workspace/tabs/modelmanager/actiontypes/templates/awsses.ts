// ═══════════════════════════════════════════════════════════════════
// templates/awsses.ts — Connector template for AWS SES
//
// 13 actions across three resources — Email, Template and
// Custom Verification Email.  No fields are pre-seeded — the user
// decides which attributes travel in each direction via the
// "Add custom column" buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const awsSesTemplate: ConnectorTemplate = {
  service: 'awsses',
  displayName: 'AWS SES',
  description: 'Send transactional emails and manage SES templates and custom verification flows',
  category: 'communication',
  nodeNameForIcon: 'awsses',

  actions: [
    // ─────────────────────────────────────────────────────────
    // EMAIL
    // ─────────────────────────────────────────────────────────

    // ── 1. Send Email ──────────────────────────────────────
    {
      resource: 'email',
      operation: 'send',
      displayName: 'Send an Email',
      description: 'Send a transactional email — add input columns for from/to/subject/body, output columns if you want to capture the returned MessageId for audit logging',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Send Templated Email ────────────────────────────
    {
      resource: 'email',
      operation: 'sendTemplate',
      displayName: 'Send a Templated Email',
      description: 'Send an email rendered from a SES template — add input columns for from/to/templateName/templateData, output columns to capture the MessageId',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // TEMPLATE
    // ─────────────────────────────────────────────────────────

    // ── 3. Create Template ─────────────────────────────────
    {
      resource: 'template',
      operation: 'create',
      displayName: 'Create a Template',
      description: 'Create a new SES template — add input columns for templateName/subjectPart/htmlPart/textPart',
      direction: 'write',
      fields: [],
    },

    // ── 4. Delete Template ─────────────────────────────────
    {
      resource: 'template',
      operation: 'delete',
      displayName: 'Delete a Template',
      description: 'Remove a SES template by name — add input columns to drive the template name from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 5. Get Template ────────────────────────────────────
    {
      resource: 'template',
      operation: 'get',
      displayName: 'Get a Template',
      description: 'Fetch a SES template by name — add output columns for each field (subjectPart, htmlPart, textPart) to read',
      direction: 'read',
      fields: [],
    },

    // ── 6. Get Many Templates ──────────────────────────────
    {
      resource: 'template',
      operation: 'getAll',
      displayName: 'Get Many Templates',
      description: 'List SES templates in the account — add output columns for Name/CreatedTimestamp to feed an inventory OT',
      direction: 'read',
      fields: [],
    },

    // ── 7. Update Template ─────────────────────────────────
    {
      resource: 'template',
      operation: 'update',
      displayName: 'Update a Template',
      description: 'Modify an existing SES template — add input columns for templateName and the parts to update',
      direction: 'write',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // CUSTOM VERIFICATION EMAIL
    // ─────────────────────────────────────────────────────────

    // ── 8. Create Custom Verification Email ────────────────
    {
      resource: 'customVerificationEmail',
      operation: 'create',
      displayName: 'Create a Custom Verification Email',
      description: 'Create a custom verification email template — add input columns for templateName/fromEmail/subject/success and failure URLs',
      direction: 'write',
      fields: [],
    },

    // ── 9. Delete Custom Verification Email ────────────────
    {
      resource: 'customVerificationEmail',
      operation: 'delete',
      displayName: 'Delete a Custom Verification Email',
      description: 'Remove a custom verification email template — add input columns to drive the template name from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 10. Get Custom Verification Email ──────────────────
    {
      resource: 'customVerificationEmail',
      operation: 'get',
      displayName: 'Get a Custom Verification Email',
      description: 'Fetch a custom verification email template by name — add output columns for each field to read',
      direction: 'read',
      fields: [],
    },

    // ── 11. Get Many Custom Verification Emails ────────────
    {
      resource: 'customVerificationEmail',
      operation: 'getAll',
      displayName: 'Get Many Custom Verification Emails',
      description: 'List custom verification email templates — add output columns to feed an inventory OT',
      direction: 'read',
      fields: [],
    },

    // ── 12. Send Custom Verification Email ─────────────────
    {
      resource: 'customVerificationEmail',
      operation: 'send',
      displayName: 'Send a Custom Verification Email',
      description: 'Trigger a custom verification email to an address — add input columns for email/templateName, output columns to capture the MessageId',
      direction: 'readwrite',
      fields: [],
    },

    // ── 13. Update Custom Verification Email ───────────────
    {
      resource: 'customVerificationEmail',
      operation: 'update',
      displayName: 'Update a Custom Verification Email',
      description: 'Modify an existing custom verification email template — add input columns for templateName and the fields to update',
      direction: 'write',
      fields: [],
    },
  ],
};
