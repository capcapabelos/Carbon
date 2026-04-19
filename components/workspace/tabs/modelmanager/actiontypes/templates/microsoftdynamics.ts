// ═══════════════════════════════════════════════════════════════════
// templates/microsoftdynamics.ts — Connector template for Microsoft
// Dynamics 365 CRM
//
// 5 actions on the Account resource (the only resource the current
// node exposes).  No fields are pre-seeded — the user decides which
// attributes (including publisher-prefixed custom fields
// `new_*`) travel in each direction via the "Add custom column"
// buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const microsoftDynamicsTemplate: ConnectorTemplate = {
  service: 'dynamics',
  displayName: 'Microsoft Dynamics CRM',
  description: 'Read and write Accounts in Microsoft Dynamics 365 CRM via Dataverse Web API (Azure AD OAuth2)',
  category: 'crm',
  nodeNameForIcon: 'dynamics',

  actions: [
    // ─────────────────────────────────────────────────────────
    // ACCOUNT
    // ─────────────────────────────────────────────────────────

    // ── 1. Create Account ──────────────────────────────────
    {
      resource: 'account',
      operation: 'create',
      displayName: 'Create an Account',
      description: 'Create a new Account in Dynamics — add input columns for name/accountnumber/revenue/industrycode/addresses and custom fields, output columns to capture the returned accountid (GUID) and full record',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Delete Account ──────────────────────────────────
    {
      resource: 'account',
      operation: 'delete',
      displayName: 'Delete an Account',
      description: 'Remove an Account by accountid — add input columns to drive the GUID from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 3. Get Account ─────────────────────────────────────
    {
      resource: 'account',
      operation: 'get',
      displayName: 'Get an Account',
      description: 'Fetch a single Account by accountid (supports OData $select/$expand) — add output columns for each field to read',
      direction: 'read',
      fields: [],
    },

    // ── 4. Get Many Accounts ───────────────────────────────
    {
      resource: 'account',
      operation: 'getAll',
      displayName: 'Get Many Accounts',
      description: 'List Accounts with OData $filter/$select/$expand and @odata.nextLink pagination — add output columns per field to feed an enterprise-account-registry OT keyed on accountid',
      direction: 'read',
      fields: [],
    },

    // ── 5. Update Account ──────────────────────────────────
    {
      resource: 'account',
      operation: 'update',
      displayName: 'Update an Account',
      description: 'Modify fields of an existing Account (standard + custom publisher-prefixed) — add input columns to drive the changes, output columns to capture the refreshed record',
      direction: 'readwrite',
      fields: [],
    },
  ],
};
