// lib/n8n/registry/definitions/triggers.ts
// Definiciones de nodos Trigger basados en n8n

import type { INodeTypeDescription } from '../../types';
import { NodeConnectionTypes } from '../../types';

// ============================================================================
// MANUAL TRIGGER
// ============================================================================

export const manualTrigger: INodeTypeDescription = {
  displayName: 'Manual Trigger',
  name: 'n8n-nodes-base.manualTrigger',
  icon: 'fa:play',
  iconColor: 'gray',
  group: ['trigger'],
  description: 'Runs the workflow manually by clicking a button',
  version: 1,
  defaults: {
    name: 'When clicking "Test workflow"',
  },
  inputs: [],
  outputs: [NodeConnectionTypes.Main],
  properties: [],
};

// ============================================================================
// SCHEDULE TRIGGER
// ============================================================================

export const scheduleTrigger: INodeTypeDescription = {
  displayName: 'Schedule Trigger',
  name: 'n8n-nodes-base.scheduleTrigger',
  icon: 'fa:clock',
  iconColor: 'light-green',
  group: ['trigger', 'schedule'],
  description: 'Triggers the workflow on a schedule',
  documentationUrl: 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.scheduletrigger/',
  version: [1, 1.1, 1.2],
  defaults: {
    name: 'Schedule Trigger',
  },
  inputs: [],
  outputs: [NodeConnectionTypes.Main],
  properties: [
    {
      displayName: 'Trigger Interval',
      name: 'rule',
      type: 'options',
      default: 'everyMinute',
      options: [
        { name: 'Every Minute', value: 'everyMinute' },
        { name: 'Every Hour', value: 'everyHour' },
        { name: 'Every Day', value: 'everyDay' },
        { name: 'Every Week', value: 'everyWeek' },
        { name: 'Every Month', value: 'everyMonth' },
        { name: 'Custom (Cron)', value: 'cron' },
      ],
    },
    {
      displayName: 'Cron Expression',
      name: 'cronExpression',
      type: 'string',
      default: '0 * * * *',
      displayOptions: {
        show: {
          rule: ['cron'],
        },
      },
      description: 'The cron expression to use',
    },
  ],
  codex: {
    categories: ['Core Nodes'],
    subcategories: {
      'Core Nodes': ['Flow'],
    },
    alias: ['cron', 'interval', 'schedule', 'timer'],
  },
};

// ============================================================================
// WEBHOOK TRIGGER
// ============================================================================

export const webhookTrigger: INodeTypeDescription = {
  displayName: 'Webhook',
  name: 'n8n-nodes-base.webhook',
  icon: 'file:webhook.svg',
  iconColor: 'purple',
  group: ['trigger'],
  description: 'Starts the workflow when a webhook is called',
  documentationUrl: 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/',
  version: [1, 1.1, 2],
  defaults: {
    name: 'Webhook',
  },
  inputs: [],
  outputs: [NodeConnectionTypes.Main],
  webhooks: [
    {
      name: 'default',
      httpMethod: '={{$parameter["httpMethod"]}}',
      path: '={{$parameter["path"]}}',
      responseMode: '={{$parameter["responseMode"]}}',
    },
  ],
  properties: [
    {
      displayName: 'HTTP Method',
      name: 'httpMethod',
      type: 'options',
      default: 'GET',
      options: [
        { name: 'DELETE', value: 'DELETE' },
        { name: 'GET', value: 'GET' },
        { name: 'HEAD', value: 'HEAD' },
        { name: 'PATCH', value: 'PATCH' },
        { name: 'POST', value: 'POST' },
        { name: 'PUT', value: 'PUT' },
      ],
      description: 'The HTTP method to listen to',
    },
    {
      displayName: 'Path',
      name: 'path',
      type: 'string',
      default: '',
      placeholder: 'webhook-path',
      required: true,
      description: 'The path to listen to',
    },
    {
      displayName: 'Response Mode',
      name: 'responseMode',
      type: 'options',
      default: 'onReceived',
      options: [
        { name: 'When Received', value: 'onReceived', description: 'Respond immediately' },
        { name: 'When Last Node Finishes', value: 'lastNode', description: 'Wait for workflow to complete' },
        { name: 'Using Respond Node', value: 'responseNode', description: 'Use a Respond to Webhook node' },
      ],
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'Binary Property',
          name: 'binaryPropertyName',
          type: 'string',
          default: 'data',
          description: 'Name of the binary property to write the data of the request to',
        },
        {
          displayName: 'Raw Body',
          name: 'rawBody',
          type: 'boolean',
          default: false,
          description: 'Whether to return the raw body instead of parsing it',
        },
      ],
    },
  ],
  codex: {
    categories: ['Core Nodes'],
    subcategories: {
      'Core Nodes': ['Flow'],
    },
    alias: ['http', 'api', 'endpoint'],
  },
};

// ============================================================================
// EMAIL TRIGGER (IMAP)
// ============================================================================

export const emailTrigger: INodeTypeDescription = {
  displayName: 'Email Trigger (IMAP)',
  name: 'n8n-nodes-base.emailReadImap',
  icon: 'fa:envelope',
  iconColor: 'blue',
  group: ['trigger'],
  description: 'Triggers when a new email is received',
  documentationUrl: 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.emailreadimap/',
  version: [1, 2],
  defaults: {
    name: 'Email Trigger',
  },
  inputs: [],
  outputs: [NodeConnectionTypes.Main],
  credentials: [
    {
      name: 'imap',
      required: true,
    },
  ],
  properties: [
    {
      displayName: 'Mailbox Name',
      name: 'mailbox',
      type: 'string',
      default: 'INBOX',
      description: 'The mailbox to monitor',
    },
    {
      displayName: 'Action',
      name: 'postProcessAction',
      type: 'options',
      default: 'nothing',
      options: [
        { name: 'Mark as Read', value: 'read' },
        { name: 'Nothing', value: 'nothing' },
      ],
    },
    {
      displayName: 'Download Attachments',
      name: 'downloadAttachments',
      type: 'boolean',
      default: false,
      description: 'Whether to download email attachments',
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'Custom Email Rules',
          name: 'customEmailConfig',
          type: 'string',
          default: '',
          description: 'Custom rules for email filtering',
        },
      ],
    },
  ],
  codex: {
    categories: ['Communication'],
    subcategories: {
      Communication: ['Email'],
    },
    alias: ['email', 'imap', 'mail'],
  },
};

// ============================================================================
// EXPORTS
// ============================================================================

export const triggerNodes: INodeTypeDescription[] = [
  manualTrigger,
  scheduleTrigger,
  webhookTrigger,
  emailTrigger,
];