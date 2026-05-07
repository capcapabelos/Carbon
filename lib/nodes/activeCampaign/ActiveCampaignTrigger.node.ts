// lib/nodes/activeCampaign/ActiveCampaignTrigger.node.ts
// ActiveCampaign Trigger Node — Trigger workflows on ActiveCampaign webhook events
// Based on n8n-nodes-base.activeCampaignTrigger

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const activeCampaignTriggerNode: INodeTypeDescription = {
  displayName: 'ActiveCampaign Trigger',
  name: 'n8n-nodes-base.activeCampaignTrigger',
  group: ['trigger'],
  version: 1,
  description: 'Starts the workflow when ActiveCampaign events occur',
  defaults: { name: 'ActiveCampaign Trigger' },
  icon: 'fa:envelope-open-text',
  iconColor: 'blue',
  inputs: [],
  outputs: ['main'],
  credentials: [
    { name: 'activeCampaignApi', required: true },
  ],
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
        { name: 'Contact Added', value: 'subscribe', description: 'Triggers when a contact subscribes to a list' },
        { name: 'Contact Removed', value: 'unsubscribe', description: 'Triggers when a contact unsubscribes from a list' },
        { name: 'Deal Added', value: 'deal_add', description: 'Triggers when a new deal is created' },
        { name: 'Deal Updated', value: 'deal_update', description: 'Triggers when a deal is updated' },
        { name: 'Deal Note Added', value: 'deal_note_add', description: 'Triggers when a note is added to a deal' },
        { name: 'Deal Pipeline Added', value: 'deal_pipeline_add', description: 'Triggers when a deal enters a pipeline' },
        { name: 'Deal Stage Changed', value: 'deal_stage_add', description: 'Triggers when a deal stage changes' },
        { name: 'Deal Task Added', value: 'deal_task_add', description: 'Triggers when a task is added to a deal' },
        { name: 'Deal Task Completed', value: 'deal_tasktype_add', description: 'Triggers when a deal task is completed' },
        { name: 'Email Bounced', value: 'bounce', description: 'Triggers when an email bounces' },
        { name: 'Email Opened', value: 'open', description: 'Triggers when an email is opened' },
        { name: 'Email Replied', value: 'reply', description: 'Triggers when an email is replied to' },
        { name: 'Link Clicked', value: 'click', description: 'Triggers when a link in an email is clicked' },
        { name: 'List Added', value: 'list_add', description: 'Triggers when a new list is created' },
        { name: 'SMS Reply', value: 'sms_reply', description: 'Triggers when an SMS is replied to' },
        { name: 'SMS Sent', value: 'sms_sent', description: 'Triggers when an SMS is sent' },
      ],
      default: [],
      description: 'The events to listen to',
    },
    {
      displayName: 'List ID',
      name: 'listId',
      type: 'string',
      default: '',
      description: 'Optional list ID to filter events for a specific list',
    },
  ],
  codex: {
    categories: ['Marketing & Content'],
    subcategories: { 'Marketing & Content': ['Email'] },
    alias: ['ActiveCampaign', 'Trigger', 'Webhook', 'Email', 'Marketing Event'],
    resources: {
      primaryDocumentation: [{ url: 'https://docs.n8n.io/integrations/builtin/trigger-nodes/n8n-nodes-base.activecampaigntrigger/' }],
    },
  },
};
