// lib/nodes/zendesk/ZendeskTrigger.node.ts
// Zendesk Trigger Node — Trigger workflows on Zendesk events
// Based on n8n-nodes-base.zendeskTrigger

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const zendeskTriggerNode: INodeTypeDescription = {
  displayName: 'Zendesk Trigger',
  name: 'n8n-nodes-base.zendeskTrigger',
  group: ['trigger'],
  version: 1,
  description: 'Starts the workflow when Zendesk events occur',
  subtitle: '={{$parameter["event"]}}',
  defaults: { name: 'Zendesk Trigger' },
  icon: 'fa:life-ring',
  iconColor: 'green',
  inputs: [],
  outputs: ['main'],
  credentials: [
    { name: 'zendeskApi', displayOptions: { show: { authentication: ['apiToken'] } } },
    { name: 'zendeskOAuth2Api', displayOptions: { show: { authentication: ['oAuth2'] } } },
  ],
  webhooks: [
    { name: 'default', httpMethod: 'POST', responseMode: 'onReceived', path: 'webhook' },
  ],
  properties: [
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'options',
      options: [
        { name: 'API Token', value: 'apiToken' },
        { name: 'OAuth2', value: 'oAuth2' },
      ],
      default: 'apiToken',
    },
    {
      displayName: 'Service',
      name: 'service',
      type: 'options',
      options: [
        { name: 'Support', value: 'support', description: 'Triggers for Zendesk Support events' },
      ],
      default: 'support',
      required: true,
    },
    {
      displayName: 'Event',
      name: 'event',
      type: 'options',
      displayOptions: { show: { service: ['support'] } },
      options: [
        { name: 'Ticket Created', value: 'ticketCreated', description: 'Triggers when a new ticket is created' },
        { name: 'Ticket Solved', value: 'ticketSolved', description: 'Triggers when a ticket is solved' },
        { name: 'Ticket Updated', value: 'ticketUpdated', description: 'Triggers when a ticket is updated' },
        { name: 'Ticket Commented', value: 'ticketCommented', description: 'Triggers when a comment is added to a ticket' },
      ],
      default: 'ticketCreated',
      required: true,
    },
    {
      displayName: 'Conditions',
      name: 'conditions',
      type: 'collection',
      placeholder: 'Add Condition',
      default: {},
      options: [
        { displayName: 'Ticket Group', name: 'ticketGroup', type: 'string', default: '', description: 'Only trigger for tickets in this group' },
        { displayName: 'Ticket Priority', name: 'ticketPriority', type: 'options', options: [{ name: 'Any', value: '' }, { name: 'Low', value: 'low' }, { name: 'Normal', value: 'normal' }, { name: 'High', value: 'high' }, { name: 'Urgent', value: 'urgent' }], default: '' },
      ],
    },
  ],
  codex: {
    categories: ['Communication'],
    subcategories: { Communication: ['Help Desk'] },
    alias: ['Zendesk', 'Trigger', 'Webhook', 'Support', 'Ticket Event'],
    resources: {
      primaryDocumentation: [{ url: 'https://docs.n8n.io/integrations/builtin/trigger-nodes/n8n-nodes-base.zendesktrigger/' }],
    },
  },
};
