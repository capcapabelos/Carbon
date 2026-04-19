// ═══════════════════════════════════════════════════════════════════
// templates/hubspot.ts — Connector template for HubSpot
//
// 30 actions across six resources — Contact, Company, Deal, Ticket,
// Form and Engagement.  No fields are pre-seeded — the user decides
// which attributes travel in each direction via the "Add custom
// column" buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const hubspotTemplate: ConnectorTemplate = {
  service: 'hubspot',
  displayName: 'HubSpot',
  description: 'Read and write CRM contacts, companies, deals, tickets, forms and engagements',
  category: 'crm',
  nodeNameForIcon: 'hubspot',

  actions: [
    // ─────────────────────────────────────────────────────────
    // CONTACT
    // ─────────────────────────────────────────────────────────

    // ── 1. Create Contact ──────────────────────────────────
    {
      resource: 'contact',
      operation: 'create',
      displayName: 'Create a Contact',
      description: 'Create a new CRM contact — add input columns for email/firstname/lastname and any custom properties, output columns to capture the returned id and timestamps',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Delete Contact ──────────────────────────────────
    {
      resource: 'contact',
      operation: 'delete',
      displayName: 'Delete a Contact',
      description: 'Archive a contact by id — add input columns to drive the contactId from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 3. Get Contact ─────────────────────────────────────
    {
      resource: 'contact',
      operation: 'get',
      displayName: 'Get a Contact',
      description: 'Fetch a single contact by id or email — add output columns for each property field to read',
      direction: 'read',
      fields: [],
    },

    // ── 4. Get Many Contacts ───────────────────────────────
    {
      resource: 'contact',
      operation: 'getAll',
      displayName: 'Get Many Contacts',
      description: 'List contacts with cursor pagination — add output columns per contact field to feed a customer-directory OT keyed on id',
      direction: 'read',
      fields: [],
    },

    // ── 5. Search Contacts ─────────────────────────────────
    {
      resource: 'contact',
      operation: 'search',
      displayName: 'Search Contacts',
      description: 'Full-text + filter search over contacts — add input columns for the query and filters, output columns per contact field',
      direction: 'read',
      fields: [],
    },

    // ── 6. Update Contact ──────────────────────────────────
    {
      resource: 'contact',
      operation: 'update',
      displayName: 'Update a Contact',
      description: 'Modify properties of an existing contact — add input columns to drive the changes, output columns to capture the refreshed contact',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // COMPANY
    // ─────────────────────────────────────────────────────────

    // ── 7. Create Company ──────────────────────────────────
    {
      resource: 'company',
      operation: 'create',
      displayName: 'Create a Company',
      description: 'Create a new CRM company — add input columns for name/domain/industry and custom properties, output columns to capture the returned id',
      direction: 'readwrite',
      fields: [],
    },

    // ── 8. Delete Company ──────────────────────────────────
    {
      resource: 'company',
      operation: 'delete',
      displayName: 'Delete a Company',
      description: 'Archive a company by id — add input columns to drive the companyId from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 9. Get Company ─────────────────────────────────────
    {
      resource: 'company',
      operation: 'get',
      displayName: 'Get a Company',
      description: 'Fetch a single company by id — add output columns for each property field to read',
      direction: 'read',
      fields: [],
    },

    // ── 10. Get Many Companies ─────────────────────────────
    {
      resource: 'company',
      operation: 'getAll',
      displayName: 'Get Many Companies',
      description: 'List companies with cursor pagination — add output columns per company field to feed an account-registry OT',
      direction: 'read',
      fields: [],
    },

    // ── 11. Search Companies ───────────────────────────────
    {
      resource: 'company',
      operation: 'search',
      displayName: 'Search Companies',
      description: 'Full-text + filter search over companies — add input columns for the query and filters, output columns per company field',
      direction: 'read',
      fields: [],
    },

    // ── 12. Update Company ─────────────────────────────────
    {
      resource: 'company',
      operation: 'update',
      displayName: 'Update a Company',
      description: 'Modify properties of an existing company — add input columns to drive the changes, output columns to capture the refreshed company',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // DEAL
    // ─────────────────────────────────────────────────────────

    // ── 13. Create Deal ────────────────────────────────────
    {
      resource: 'deal',
      operation: 'create',
      displayName: 'Create a Deal',
      description: 'Create a new sales deal — add input columns for dealname/stage/amount/closedate and custom properties, output columns to capture the returned id',
      direction: 'readwrite',
      fields: [],
    },

    // ── 14. Delete Deal ────────────────────────────────────
    {
      resource: 'deal',
      operation: 'delete',
      displayName: 'Delete a Deal',
      description: 'Archive a deal by id — add input columns to drive the dealId from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 15. Get Deal ───────────────────────────────────────
    {
      resource: 'deal',
      operation: 'get',
      displayName: 'Get a Deal',
      description: 'Fetch a single deal by id — add output columns for each property field to read',
      direction: 'read',
      fields: [],
    },

    // ── 16. Get Many Deals ─────────────────────────────────
    {
      resource: 'deal',
      operation: 'getAll',
      displayName: 'Get Many Deals',
      description: 'List deals with cursor pagination — add output columns per deal field to feed a pipeline-tracking OT',
      direction: 'read',
      fields: [],
    },

    // ── 17. Search Deals ───────────────────────────────────
    {
      resource: 'deal',
      operation: 'search',
      displayName: 'Search Deals',
      description: 'Full-text + filter search over deals — add input columns for the query and filters, output columns per deal field',
      direction: 'read',
      fields: [],
    },

    // ── 18. Update Deal ────────────────────────────────────
    {
      resource: 'deal',
      operation: 'update',
      displayName: 'Update a Deal',
      description: 'Modify properties of an existing deal (stage change, amount, closedate) — add input columns to drive the changes, output columns to capture the refreshed deal',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // TICKET
    // ─────────────────────────────────────────────────────────

    // ── 19. Create Ticket ──────────────────────────────────
    {
      resource: 'ticket',
      operation: 'create',
      displayName: 'Create a Ticket',
      description: 'Create a new support ticket — add input columns for ticketName/pipelineId/stageId/priority and custom properties, output columns to capture the returned id',
      direction: 'readwrite',
      fields: [],
    },

    // ── 20. Delete Ticket ──────────────────────────────────
    {
      resource: 'ticket',
      operation: 'delete',
      displayName: 'Delete a Ticket',
      description: 'Archive a ticket by id — add input columns to drive the ticketId from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 21. Get Ticket ─────────────────────────────────────
    {
      resource: 'ticket',
      operation: 'get',
      displayName: 'Get a Ticket',
      description: 'Fetch a single ticket by id — add output columns for each property field to read',
      direction: 'read',
      fields: [],
    },

    // ── 22. Get Many Tickets ───────────────────────────────
    {
      resource: 'ticket',
      operation: 'getAll',
      displayName: 'Get Many Tickets',
      description: 'List tickets with cursor pagination — add output columns per ticket field to feed a support-inventory OT',
      direction: 'read',
      fields: [],
    },

    // ── 23. Update Ticket ──────────────────────────────────
    {
      resource: 'ticket',
      operation: 'update',
      displayName: 'Update a Ticket',
      description: 'Modify properties of an existing ticket (stage, priority, assignee) — add input columns to drive the changes, output columns to capture the refreshed ticket',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // FORM
    // ─────────────────────────────────────────────────────────

    // ── 24. Get Form ───────────────────────────────────────
    {
      resource: 'form',
      operation: 'get',
      displayName: 'Get a Form',
      description: 'Fetch a single form definition by id — add output columns for name/fields/formType to read',
      direction: 'read',
      fields: [],
    },

    // ── 25. Get Many Forms ─────────────────────────────────
    {
      resource: 'form',
      operation: 'getAll',
      displayName: 'Get Many Forms',
      description: 'List forms in the portal — add output columns per form field to feed a forms-inventory OT',
      direction: 'read',
      fields: [],
    },

    // ── 26. Get Form Submissions ───────────────────────────
    {
      resource: 'form',
      operation: 'getSubmissions',
      displayName: 'Get Form Submissions',
      description: 'Fetch submission entries for a form — add output columns per submission field to feed a lead-capture OT',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // ENGAGEMENT
    // ─────────────────────────────────────────────────────────

    // ── 27. Create Engagement ──────────────────────────────
    {
      resource: 'engagement',
      operation: 'create',
      displayName: 'Create an Engagement',
      description: 'Log an activity (email/call/meeting/note/task) on a contact/company/deal — add input columns for type/metadata/associationIds, output columns to capture the returned id',
      direction: 'readwrite',
      fields: [],
    },

    // ── 28. Delete Engagement ──────────────────────────────
    {
      resource: 'engagement',
      operation: 'delete',
      displayName: 'Delete an Engagement',
      description: 'Remove an engagement by id — add input columns to drive the engagementId from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 29. Get Engagement ─────────────────────────────────
    {
      resource: 'engagement',
      operation: 'get',
      displayName: 'Get an Engagement',
      description: 'Fetch a single engagement by id — add output columns for type/metadata/associations/timestamps',
      direction: 'read',
      fields: [],
    },

    // ── 30. Get Many Engagements ───────────────────────────
    {
      resource: 'engagement',
      operation: 'getAll',
      displayName: 'Get Many Engagements',
      description: 'List engagement timeline events — add output columns per engagement field to feed an activity-log OT',
      direction: 'read',
      fields: [],
    },
  ],
};
