// lib/nodes/copper/CopperTrigger.node.ts
// Copper Trigger Node — Trigger workflows on Copper webhook events
// Based on n8n-nodes-base.copperTrigger

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const copperTriggerNode: INodeTypeDescription = {
  displayName: 'Copper Trigger',
  name: 'n8n-nodes-base.copperTrigger',
  group: ['trigger'],
  version: 1,
  description: 'Starts the workflow when Copper events occur',
  defaults: { name: 'Copper Trigger' },
  icon: 'fa:gem',
  iconColor: 'orange',
  inputs: [],
  outputs: ['main'],
  credentials: [{ name: 'copperApi', required: true }],
  webhooks: [
    { name: 'default', httpMethod: 'POST', responseMode: 'onReceived', path: 'webhook' },
  ],
  properties: [
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      required: true,
      options: [
        { name: 'Company', value: 'company' },
        { name: 'Lead', value: 'lead' },
        { name: 'Opportunity', value: 'opportunity' },
        { name: 'Person', value: 'person' },
        { name: 'Project', value: 'project' },
        { name: 'Task', value: 'task' },
      ],
      default: 'person',
    },
    {
      displayName: 'Event',
      name: 'event',
      type: 'options',
      required: true,
      options: [
        { name: 'New', value: 'new', description: 'Triggers when a new record is created' },
        { name: 'Update', value: 'update', description: 'Triggers when a record is updated' },
        { name: 'Delete', value: 'delete', description: 'Triggers when a record is deleted' },
      ],
      default: 'new',
    },
  ],
  codex: {
    categories: ['Sales'],
    subcategories: { Sales: ['CRM'] },
    alias: ['Copper', 'Trigger', 'Webhook', 'CRM Event'],
    resources: { primaryDocumentation: [{ url: 'https://docs.n8n.io/integrations/builtin/trigger-nodes/n8n-nodes-base.coppertrigger/' }] },
  },
};
