// ═══════════════════════════════════════════════════════════════════
// templates/n8n.ts — Connector template for n8n (remote admin)
//
// 14 actions across four resources — Workflow, Execution, Credential
// and Audit.  No fields are pre-seeded — the user decides which
// attributes travel in each direction via the "Add custom column"
// buttons.
//
// Ontology guidance: this node is n8n *admin / observability* — it
// manages workflows and audits execution history on remote n8n
// instances.  It does NOT expose a "run this workflow now" endpoint
// (n8n's REST API has none — workflows fire via their own triggers
// like webhooks and schedules).  Use this for: multi-tenant n8n
// governance, compliance execution-log ingestion, and bulk
// credential / activation management.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const n8nTemplate: ConnectorTemplate = {
  service: 'n8n',
  displayName: 'n8n',
  description: 'Manage workflows, audit executions and provision credentials on remote n8n instances via the REST API',
  category: 'other',
  nodeNameForIcon: 'n8n',

  actions: [
    // ─────────────────────────────────────────────────────────
    // WORKFLOW — management ops
    // ─────────────────────────────────────────────────────────

    // ── 1. Activate Workflow ───────────────────────────────
    {
      resource: 'workflow',
      operation: 'activate',
      displayName: 'Activate a Workflow',
      description: 'Turn a workflow ON so its triggers become live — add input columns to drive workflowId from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 2. Create Workflow ─────────────────────────────────
    {
      resource: 'workflow',
      operation: 'create',
      displayName: 'Create a Workflow',
      description: 'Provision a new workflow (nodes + connections JSON) — add input columns for the definition, output columns to capture the returned workflow id',
      direction: 'readwrite',
      fields: [],
    },

    // ── 3. Deactivate Workflow ─────────────────────────────
    {
      resource: 'workflow',
      operation: 'deactivate',
      displayName: 'Deactivate a Workflow',
      description: 'Turn a workflow OFF — add input columns to drive workflowId from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 4. Delete Workflow ─────────────────────────────────
    {
      resource: 'workflow',
      operation: 'delete',
      displayName: 'Delete a Workflow',
      description: 'Remove a workflow by id — add input columns to drive the workflowId from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 5. Get Workflow ────────────────────────────────────
    {
      resource: 'workflow',
      operation: 'get',
      displayName: 'Get a Workflow',
      description: 'Fetch a single workflow definition by id — add output columns for name/active/nodes/tags',
      direction: 'read',
      fields: [],
    },

    // ── 6. Get Many Workflows ──────────────────────────────
    {
      resource: 'workflow',
      operation: 'getAll',
      displayName: 'Get Many Workflows',
      description: 'List workflows with cursor pagination and filters (active/tags) — add output columns per workflow field to feed a workflow-catalog OT for multi-instance governance',
      direction: 'read',
      fields: [],
    },

    // ── 7. Update Workflow ─────────────────────────────────
    {
      resource: 'workflow',
      operation: 'update',
      displayName: 'Update a Workflow',
      description: 'Modify a workflow\'s definition — add input columns to drive the changes, output columns to capture the refreshed workflow',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // EXECUTION — audit / observability
    // ─────────────────────────────────────────────────────────

    // ── 8. Delete Execution ────────────────────────────────
    {
      resource: 'execution',
      operation: 'delete',
      displayName: 'Delete an Execution',
      description: 'Remove an execution record by id — add input columns to drive executionId from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 9. Get Execution ───────────────────────────────────
    {
      resource: 'execution',
      operation: 'get',
      displayName: 'Get an Execution',
      description: 'Fetch a single execution record by id — add output columns for workflowId/mode/status/startedAt/finishedAt/data',
      direction: 'read',
      fields: [],
    },

    // ── 10. Get Many Executions ────────────────────────────
    {
      resource: 'execution',
      operation: 'getAll',
      displayName: 'Get Many Executions',
      description: 'List execution history with filters (workflowId/status) and cursor pagination — primary feed for a compliance / SOC2 execution-log OT',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // CREDENTIAL — remote provisioning
    // ─────────────────────────────────────────────────────────

    // ── 11. Create Credential ──────────────────────────────
    {
      resource: 'credential',
      operation: 'create',
      displayName: 'Create a Credential',
      description: 'Provision a new credential on the remote n8n instance — add input columns for name/type/data, output columns to capture the returned credential id',
      direction: 'readwrite',
      fields: [],
    },

    // ── 12. Delete Credential ──────────────────────────────
    {
      resource: 'credential',
      operation: 'delete',
      displayName: 'Delete a Credential',
      description: 'Remove a credential by id — add input columns to drive the credentialId from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 13. Get Credential Schema ──────────────────────────
    {
      resource: 'credential',
      operation: 'getSchema',
      displayName: 'Get Credential Schema',
      description: 'Fetch the schema of a credential type (required fields, secrets) — add input columns for credentialType, output columns per schema field',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // AUDIT — security scan
    // ─────────────────────────────────────────────────────────

    // ── 14. Generate Audit ─────────────────────────────────
    {
      resource: 'audit',
      operation: 'generate',
      displayName: 'Generate an Audit',
      description: 'Run a security audit on the n8n instance (categories: credentials/database/filesystem/instance/nodes) — add input columns to select categories, output columns per audit finding to feed a security-findings OT',
      direction: 'read',
      fields: [],
    },
  ],
};
