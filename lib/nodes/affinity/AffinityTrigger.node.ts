// lib/nodes/affinity/AffinityTrigger.node.ts
// Affinity Trigger Node — Trigger workflows on Affinity webhook events
// Based on n8n-nodes-base.affinityTrigger

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const affinityTriggerNode: INodeTypeDescription = {
  displayName: 'Affinity Trigger',
  name: 'n8n-nodes-base.affinityTrigger',
  group: ['trigger'],
  version: 1,
  description: 'Starts the workflow when Affinity events occur',
  defaults: { name: 'Affinity Trigger' },
  icon: 'fa:users',
  iconColor: 'blue',
  inputs: [],
  outputs: ['main'],
  credentials: [{ name: 'affinityApi', required: true }],
  webhooks: [
    { name: 'default', httpMethod: 'POST', responseMode: 'onReceived', path: 'webhook' },
  ],
  properties: [
    {
      displayName: 'Events',
      name: 'events',
      type: 'multiOptions',
      required: true,
      options: [
        { name: 'Field Value Changed', value: 'field_value.changed' },
        { name: 'File Created', value: 'file.created' },
        { name: 'File Deleted', value: 'file.deleted' },
        { name: 'List Entry Created', value: 'list_entry.created' },
        { name: 'List Entry Deleted', value: 'list_entry.deleted' },
        { name: 'Note Created', value: 'note.created' },
        { name: 'Note Deleted', value: 'note.deleted' },
        { name: 'Organization Created', value: 'organization.created' },
        { name: 'Organization Deleted', value: 'organization.deleted' },
        { name: 'Person Created', value: 'person.created' },
        { name: 'Person Deleted', value: 'person.deleted' },
      ],
      default: [],
      description: 'The events to listen to',
    },
  ],
  codex: {
    categories: ['Sales'],
    subcategories: { Sales: ['CRM'] },
    alias: ['Affinity', 'Trigger', 'Webhook', 'CRM Event'],
    resources: { primaryDocumentation: [{ url: 'https://docs.n8n.io/integrations/builtin/trigger-nodes/n8n-nodes-base.affinitytrigger/' }] },
  },
};
