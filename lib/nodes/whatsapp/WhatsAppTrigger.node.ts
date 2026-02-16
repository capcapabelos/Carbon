// lib/nodes/whatsapp/WhatsAppTrigger.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const whatsappTriggerNode: INodeTypeDescription = {
  displayName: 'WhatsApp Trigger',
  name: 'n8n-nodes-base.whatsAppTrigger',
  icon: 'file:whatsapp.svg',
  group: ['trigger'],
  version: 1,
  subtitle: '={{$parameter["event"]}}',
  description: 'Handle WhatsApp events via webhooks',
  defaults: {
    name: 'WhatsApp Trigger',
  },
  inputs: [],
  outputs: ['main'],
  credentials: [
    {
      name: 'whatsAppTriggerApi',
      required: true,
    },
  ],
  webhooks: [
    {
      name: 'setup',
      httpMethod: 'GET',
      responseMode: 'onReceived',
      path: 'webhook',
    },
    {
      name: 'default',
      httpMethod: 'POST',
      responseMode: 'onReceived',
      path: 'webhook',
    },
  ],
  properties: [
    {
      displayName: 'Due to Facebook API limitations, you can use just one WhatsApp trigger for each Facebook App',
      name: 'whatsAppNotice',
      type: 'notice',
      default: '',
    },
    {
      displayName: 'Trigger On',
      name: 'updates',
      type: 'multiOptions',
      required: true,
      default: [],
      options: [
        { name: 'Account Review Update', value: 'account_review_update' },
        { name: 'Account Update', value: 'account_update' },
        { name: 'Business Capability Update', value: 'business_capability_update' },
        { name: 'Message Template Quality Update', value: 'message_template_quality_update' },
        { name: 'Message Template Status Update', value: 'message_template_status_update' },
        { name: 'Messages', value: 'messages' },
        { name: 'Phone Number Name Update', value: 'phone_number_name_update' },
        { name: 'Phone Number Quality Update', value: 'phone_number_quality_update' },
        { name: 'Security', value: 'security' },
        { name: 'Template Category Update', value: 'template_category_update' },
      ],
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      default: {},
      placeholder: 'Add option',
      options: [
        {
          displayName: 'Receive Message Status Updates',
          name: 'messageStatusUpdates',
          type: 'multiOptions',
          default: ['all'],
          description: 'WhatsApp sends notifications when the status of a message changes',
          options: [
            { name: 'All', value: 'all' },
            { name: 'Deleted', value: 'deleted' },
            { name: 'Delivered', value: 'delivered' },
            { name: 'Failed', value: 'failed' },
            { name: 'Read', value: 'read' },
            { name: 'Sent', value: 'sent' },
          ],
        },
      ],
    },
  ],
  codex: {
    categories: ['Communication'],
    resources: {
      primaryDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/trigger-nodes/n8n-nodes-base.whatsapptrigger/' },
      ],
      credentialDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/credentials/whatsapp/' },
      ],
    },
  },
};

export default whatsappTriggerNode;