// ═══════════════════════════════════════════════════════════════════
// templates/salesforce.ts — Connector template for Salesforce CRM
//
// 65 actions across twelve resources — Lead, Contact, Account,
// Case, Opportunity, Task, Attachment, User, CustomObject, Document,
// Flow and Search.  The richest integration in the catalogue.  No
// fields are pre-seeded — the user decides which attributes travel
// in each direction via the "Add custom column" buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const salesforceTemplate: ConnectorTemplate = {
  service: 'salesforce',
  displayName: 'Salesforce',
  description: 'Read and write Leads, Contacts, Accounts, Opportunities, Cases, Tasks, Custom Objects and more — the enterprise CRM standard with SOQL query, Flow invocation and schema introspection',
  category: 'crm',
  nodeNameForIcon: 'salesforce',

  actions: [
    // ─────────────────────────────────────────────────────────
    // LEAD (9) — unqualified prospects
    // ─────────────────────────────────────────────────────────
    { resource: 'lead', operation: 'create', displayName: 'Create a Lead', description: 'Create a new lead — add input columns for Company/LastName/Email/Phone/LeadSource, output columns to capture the returned Id', direction: 'readwrite', fields: [] },
    { resource: 'lead', operation: 'upsert', displayName: 'Upsert a Lead', description: 'Create or update a lead by external id (idempotent) — add input columns for externalIdField/externalId + properties', direction: 'readwrite', fields: [] },
    { resource: 'lead', operation: 'update', displayName: 'Update a Lead', description: 'Modify an existing lead — add input columns for leadId + fields to change', direction: 'readwrite', fields: [] },
    { resource: 'lead', operation: 'get', displayName: 'Get a Lead', description: 'Fetch a single lead by Id — add output columns per field to read', direction: 'read', fields: [] },
    { resource: 'lead', operation: 'getAll', displayName: 'Get Many Leads', description: 'Query leads via SOQL with pagination — feed a prospect-funnel OT keyed on Id', direction: 'read', fields: [] },
    { resource: 'lead', operation: 'delete', displayName: 'Delete a Lead', description: 'Remove a lead by Id — add input columns for leadId', direction: 'write', fields: [] },
    { resource: 'lead', operation: 'getSummary', displayName: 'Describe Lead Schema', description: 'Fetch lead object metadata (field list + types) — add output columns per schema field for dynamic form generation', direction: 'read', fields: [] },
    { resource: 'lead', operation: 'addNote', displayName: 'Add a Note to a Lead', description: 'Attach a note to a lead — add input columns for leadId/title/body, output columns to capture the new Note Id', direction: 'readwrite', fields: [] },
    { resource: 'lead', operation: 'addToCampaign', displayName: 'Add Lead to a Campaign', description: 'Create a CampaignMember linking lead → campaign — add input columns for leadId/campaignId', direction: 'write', fields: [] },

    // ─────────────────────────────────────────────────────────
    // CONTACT (9)
    // ─────────────────────────────────────────────────────────
    { resource: 'contact', operation: 'create', displayName: 'Create a Contact', description: 'Create a contact linked to an Account — add input columns for LastName/Email/AccountId + fields, output to capture Id', direction: 'readwrite', fields: [] },
    { resource: 'contact', operation: 'upsert', displayName: 'Upsert a Contact', description: 'Create or update a contact by external id (idempotent)', direction: 'readwrite', fields: [] },
    { resource: 'contact', operation: 'update', displayName: 'Update a Contact', description: 'Modify an existing contact — add input columns for contactId + fields', direction: 'readwrite', fields: [] },
    { resource: 'contact', operation: 'get', displayName: 'Get a Contact', description: 'Fetch a single contact by Id — add output columns per field', direction: 'read', fields: [] },
    { resource: 'contact', operation: 'getAll', displayName: 'Get Many Contacts', description: 'Query contacts via SOQL with pagination — feed a customer-directory OT keyed on Id', direction: 'read', fields: [] },
    { resource: 'contact', operation: 'delete', displayName: 'Delete a Contact', description: 'Remove a contact by Id', direction: 'write', fields: [] },
    { resource: 'contact', operation: 'getSummary', displayName: 'Describe Contact Schema', description: 'Fetch contact object metadata', direction: 'read', fields: [] },
    { resource: 'contact', operation: 'addNote', displayName: 'Add a Note to a Contact', description: 'Attach a note to a contact — output columns capture the new Note Id', direction: 'readwrite', fields: [] },
    { resource: 'contact', operation: 'addToCampaign', displayName: 'Add Contact to a Campaign', description: 'Create CampaignMember linking contact → campaign', direction: 'write', fields: [] },

    // ─────────────────────────────────────────────────────────
    // ACCOUNT (8)
    // ─────────────────────────────────────────────────────────
    { resource: 'account', operation: 'create', displayName: 'Create an Account', description: 'Create a company/organization record — add input columns for Name/BillingStreet/Phone/Website + fields, output to capture Id', direction: 'readwrite', fields: [] },
    { resource: 'account', operation: 'upsert', displayName: 'Upsert an Account', description: 'Create or update an account by external id (idempotent)', direction: 'readwrite', fields: [] },
    { resource: 'account', operation: 'update', displayName: 'Update an Account', description: 'Modify an existing account', direction: 'readwrite', fields: [] },
    { resource: 'account', operation: 'get', displayName: 'Get an Account', description: 'Fetch a single account by Id', direction: 'read', fields: [] },
    { resource: 'account', operation: 'getAll', displayName: 'Get Many Accounts', description: 'Query accounts via SOQL with pagination — feed an account-registry OT keyed on Id', direction: 'read', fields: [] },
    { resource: 'account', operation: 'delete', displayName: 'Delete an Account', description: 'Remove an account by Id', direction: 'write', fields: [] },
    { resource: 'account', operation: 'getSummary', displayName: 'Describe Account Schema', description: 'Fetch account object metadata', direction: 'read', fields: [] },
    { resource: 'account', operation: 'addNote', displayName: 'Add a Note to an Account', description: 'Attach a note to an account — output columns capture the new Note Id', direction: 'readwrite', fields: [] },

    // ─────────────────────────────────────────────────────────
    // OPPORTUNITY (8) — sales deals
    // ─────────────────────────────────────────────────────────
    { resource: 'opportunity', operation: 'create', displayName: 'Create an Opportunity', description: 'Create a sales deal — add input columns for Name/AccountId/StageName/CloseDate/Amount, output to capture Id', direction: 'readwrite', fields: [] },
    { resource: 'opportunity', operation: 'upsert', displayName: 'Upsert an Opportunity', description: 'Create or update an opportunity by external id (idempotent)', direction: 'readwrite', fields: [] },
    { resource: 'opportunity', operation: 'update', displayName: 'Update an Opportunity', description: 'Modify an existing opportunity (stage transitions, amount updates)', direction: 'readwrite', fields: [] },
    { resource: 'opportunity', operation: 'get', displayName: 'Get an Opportunity', description: 'Fetch a single opportunity by Id', direction: 'read', fields: [] },
    { resource: 'opportunity', operation: 'getAll', displayName: 'Get Many Opportunities', description: 'Query opportunities via SOQL with pagination — feed a pipeline OT for revenue forecasting', direction: 'read', fields: [] },
    { resource: 'opportunity', operation: 'delete', displayName: 'Delete an Opportunity', description: 'Remove an opportunity by Id', direction: 'write', fields: [] },
    { resource: 'opportunity', operation: 'getSummary', displayName: 'Describe Opportunity Schema', description: 'Fetch opportunity object metadata', direction: 'read', fields: [] },
    { resource: 'opportunity', operation: 'addNote', displayName: 'Add a Note to an Opportunity', description: 'Attach a note to an opportunity — output columns capture the new Note Id', direction: 'readwrite', fields: [] },

    // ─────────────────────────────────────────────────────────
    // CASE (7) — support tickets
    // ─────────────────────────────────────────────────────────
    { resource: 'case', operation: 'create', displayName: 'Create a Case', description: 'Open a support case — add input columns for ContactId/AccountId/Subject/Priority/Status, output to capture Id and CaseNumber', direction: 'readwrite', fields: [] },
    { resource: 'case', operation: 'update', displayName: 'Update a Case', description: 'Modify a case (status, priority, owner)', direction: 'readwrite', fields: [] },
    { resource: 'case', operation: 'get', displayName: 'Get a Case', description: 'Fetch a single case by Id', direction: 'read', fields: [] },
    { resource: 'case', operation: 'getAll', displayName: 'Get Many Cases', description: 'Query cases via SOQL with pagination — feed a support-inventory OT', direction: 'read', fields: [] },
    { resource: 'case', operation: 'delete', displayName: 'Delete a Case', description: 'Remove a case by Id', direction: 'write', fields: [] },
    { resource: 'case', operation: 'getSummary', displayName: 'Describe Case Schema', description: 'Fetch case object metadata', direction: 'read', fields: [] },
    { resource: 'case', operation: 'addComment', displayName: 'Add a Comment to a Case', description: 'Append a CaseComment — add input columns for caseId/body, output columns capture the new CaseComment Id', direction: 'readwrite', fields: [] },

    // ─────────────────────────────────────────────────────────
    // TASK (6) — activities: calls, emails, meetings
    // ─────────────────────────────────────────────────────────
    { resource: 'task', operation: 'create', displayName: 'Create a Task', description: 'Log an activity — add input columns for Subject/Type/ActivityDate/WhoId/WhatId/Status, output to capture Id', direction: 'readwrite', fields: [] },
    { resource: 'task', operation: 'update', displayName: 'Update a Task', description: 'Modify a task (status transitions, reassignment)', direction: 'readwrite', fields: [] },
    { resource: 'task', operation: 'get', displayName: 'Get a Task', description: 'Fetch a single task by Id', direction: 'read', fields: [] },
    { resource: 'task', operation: 'getAll', displayName: 'Get Many Tasks', description: 'Query tasks via SOQL — feed an activity-timeline OT linking calls/emails/meetings to Contacts and Opportunities', direction: 'read', fields: [] },
    { resource: 'task', operation: 'delete', displayName: 'Delete a Task', description: 'Remove a task by Id', direction: 'write', fields: [] },
    { resource: 'task', operation: 'getSummary', displayName: 'Describe Task Schema', description: 'Fetch task object metadata', direction: 'read', fields: [] },

    // ─────────────────────────────────────────────────────────
    // ATTACHMENT (6) — files attached to records
    // ─────────────────────────────────────────────────────────
    { resource: 'attachment', operation: 'create', displayName: 'Create an Attachment', description: 'Attach a file to a record — add input columns for Name/ParentId/Body/ContentType, output to capture Id', direction: 'readwrite', fields: [] },
    { resource: 'attachment', operation: 'update', displayName: 'Update an Attachment', description: 'Modify attachment metadata', direction: 'readwrite', fields: [] },
    { resource: 'attachment', operation: 'get', displayName: 'Get an Attachment', description: 'Fetch a single attachment by Id', direction: 'read', fields: [] },
    { resource: 'attachment', operation: 'getAll', displayName: 'Get Many Attachments', description: 'Query attachments via SOQL — feed a file-inventory OT linked to parent records', direction: 'read', fields: [] },
    { resource: 'attachment', operation: 'delete', displayName: 'Delete an Attachment', description: 'Remove an attachment by Id', direction: 'write', fields: [] },
    { resource: 'attachment', operation: 'getSummary', displayName: 'Describe Attachment Schema', description: 'Fetch attachment object metadata', direction: 'read', fields: [] },

    // ─────────────────────────────────────────────────────────
    // USER (2) — platform users, read-only
    // ─────────────────────────────────────────────────────────
    { resource: 'user', operation: 'get', displayName: 'Get a User', description: 'Fetch a Salesforce platform user by Id — add output columns for Username/Email/Name/IsActive', direction: 'read', fields: [] },
    { resource: 'user', operation: 'getAll', displayName: 'Get Many Users', description: 'Query users via SOQL — feed an Owner directory OT for record-ownership analytics', direction: 'read', fields: [] },

    // ─────────────────────────────────────────────────────────
    // CUSTOM OBJECT (6) — tenant-defined schemas (`__c`)
    // ─────────────────────────────────────────────────────────
    { resource: 'customObject', operation: 'create', displayName: 'Create a Custom Object Record', description: 'Create a record in a tenant-custom object (ending `__c`) — add input columns for customObject name + record fields, output to capture Id', direction: 'readwrite', fields: [] },
    { resource: 'customObject', operation: 'upsert', displayName: 'Upsert a Custom Object Record', description: 'Create or update by external id on a custom object', direction: 'readwrite', fields: [] },
    { resource: 'customObject', operation: 'update', displayName: 'Update a Custom Object Record', description: 'Modify an existing custom object record', direction: 'readwrite', fields: [] },
    { resource: 'customObject', operation: 'get', displayName: 'Get a Custom Object Record', description: 'Fetch a single custom object record by Id', direction: 'read', fields: [] },
    { resource: 'customObject', operation: 'getAll', displayName: 'Get Many Custom Object Records', description: 'Query a tenant-defined object via SOQL — OT mapping depends on the org\'s custom schema', direction: 'read', fields: [] },
    { resource: 'customObject', operation: 'delete', displayName: 'Delete a Custom Object Record', description: 'Remove a custom object record by Id', direction: 'write', fields: [] },

    // ─────────────────────────────────────────────────────────
    // DOCUMENT (1) — upload to ContentVersion
    // ─────────────────────────────────────────────────────────
    { resource: 'document', operation: 'upload', displayName: 'Upload a Document', description: 'Upload a file to ContentVersion — add input columns for Title/PathOnClient/VersionData, output to capture the ContentDocument Id', direction: 'readwrite', fields: [] },

    // ─────────────────────────────────────────────────────────
    // FLOW (2) — auto-launched flow invocation
    // ─────────────────────────────────────────────────────────
    { resource: 'flow', operation: 'getAll', displayName: 'Get Many Flows', description: 'List available auto-launched flows — feed a flow-catalog OT', direction: 'read', fields: [] },
    { resource: 'flow', operation: 'invoke', displayName: 'Invoke a Flow', description: 'Execute an auto-launched Salesforce flow with inputs — output columns capture flow-returned variables (server-side computed values)', direction: 'readwrite', fields: [] },

    // ─────────────────────────────────────────────────────────
    // SEARCH (1) — raw SOQL query (unique in catalogue)
    // ─────────────────────────────────────────────────────────
    { resource: 'search', operation: 'query', displayName: 'Run a SOQL Query', description: 'Execute raw SOQL (Salesforce Object Query Language) — the power-user path for joins, aggregates, complex filters. Add input columns for the query string, output columns per projected field',
      direction: 'read', fields: [] },
  ],
};
