// ═══════════════════════════════════════════════════════════════════
// templates/awselb.ts — Connector template for AWS ELB (v2)
//
// 7 actions across two resources: Load Balancer and Listener
// Certificate.  No fields are pre-seeded — the user decides which
// attributes travel in each direction via the "Add custom column"
// buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const awsElbTemplate: ConnectorTemplate = {
  service: 'awselb',
  displayName: 'AWS ELB',
  description: 'Provision, inspect and retire Elastic Load Balancers and their listener certificates',
  category: 'cloud',
  nodeNameForIcon: 'awselb',

  actions: [
    // ─────────────────────────────────────────────────────────
    // LOAD BALANCER
    // ─────────────────────────────────────────────────────────

    // ── 1. Create Load Balancer ────────────────────────────
    {
      resource: 'loadBalancer',
      operation: 'create',
      displayName: 'Create a Load Balancer',
      description: 'Provision a new ALB/NLB — add input columns for name/type/subnets, output columns to capture the created ARN and DNS name',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Delete Load Balancer ────────────────────────────
    {
      resource: 'loadBalancer',
      operation: 'delete',
      displayName: 'Delete a Load Balancer',
      description: 'Retire a load balancer by ARN — add input columns if you need to drive the ARN from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 3. Get Load Balancer ───────────────────────────────
    {
      resource: 'loadBalancer',
      operation: 'get',
      displayName: 'Get a Load Balancer',
      description: 'Describe a single load balancer by ARN — add output columns for each attribute to read',
      direction: 'read',
      fields: [],
    },

    // ── 4. Get Many Load Balancers ─────────────────────────
    {
      resource: 'loadBalancer',
      operation: 'getMany',
      displayName: 'Get Many Load Balancers',
      description: 'List load balancers in the account — add output columns for each attribute to capture into your inventory OT',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // LISTENER CERTIFICATE
    // ─────────────────────────────────────────────────────────

    // ── 5. Add Listener Certificate ────────────────────────
    {
      resource: 'listenerCertificate',
      operation: 'add',
      displayName: 'Add a Listener Certificate',
      description: 'Attach an ACM certificate to a listener — add input columns for the listener and certificate ARNs',
      direction: 'write',
      fields: [],
    },

    // ── 6. Get Many Listener Certificates ──────────────────
    {
      resource: 'listenerCertificate',
      operation: 'getMany',
      displayName: 'Get Many Listener Certificates',
      description: 'List certificates attached to a listener — add output columns for each certificate field to capture',
      direction: 'read',
      fields: [],
    },

    // ── 7. Remove Listener Certificate ─────────────────────
    {
      resource: 'listenerCertificate',
      operation: 'remove',
      displayName: 'Remove a Listener Certificate',
      description: 'Detach a certificate from a listener — add input columns if you need to drive the ARNs from upstream data',
      direction: 'write',
      fields: [],
    },
  ],
};
