// lib/nodes/wait/Wait.node.ts
// Wait Node - Pauses workflow execution and resumes on a condition
// Based on n8n-nodes-base.wait

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const waitNode: INodeTypeDescription = {
  displayName: 'Wait',
  name: 'n8n-nodes-base.wait',
  group: ['organization'],
  version: [1, 1.1],
  defaultVersion: 1.1,
  description: 'Wait before continuing with execution',
  defaults: {
    name: 'Wait',
    color: '#804050',
  },
  icon: 'fa:pause-circle',
  iconColor: 'dark-purple',
  inputs: ['main'],
  outputs: ['main'],
  webhooks: [
    {
      name: 'default',
      httpMethod: '={{$parameter["httpMethod"]}}',
      responseMode: '={{$parameter["responseMode"]}}',
      path: '={{$parameter["options"]?.["webhookSuffix"] || ""}}',
      isFullPath: true,
      isForm: false,
      restartWebhook: true,
    },
  ],
  properties: [
    // Resume
    {
      displayName: 'Resume',
      name: 'resume',
      type: 'options',
      options: [
        {
          name: 'After Time Interval',
          value: 'timeInterval',
          description: 'Waits for a certain amount of time',
        },
        {
          name: 'At Specified Time',
          value: 'specificTime',
          description: 'Waits until a specific date and time to continue',
        },
        {
          name: 'On Webhook Call',
          value: 'webhook',
          description: 'Waits for a webhook call before continuing',
        },
      ],
      default: 'timeInterval',
      description: 'Determines the wait condition before the workflow continues',
    },
    // Time Interval Amount
    {
      displayName: 'Wait Amount',
      name: 'amount',
      type: 'number',
      displayOptions: {
        show: {
          resume: ['timeInterval'],
        },
      },
      typeOptions: {
        minValue: 0,
        numberPrecision: 2,
      },
      default: 1,
      description: 'The time to wait',
    },
    // Time Interval Unit
    {
      displayName: 'Wait Unit',
      name: 'unit',
      type: 'options',
      displayOptions: {
        show: {
          resume: ['timeInterval'],
        },
      },
      options: [
        { name: 'Seconds', value: 'seconds' },
        { name: 'Minutes', value: 'minutes' },
        { name: 'Hours', value: 'hours' },
        { name: 'Days', value: 'days' },
      ],
      default: 'hours',
      description: 'The unit of the wait amount',
    },
    // Specific Time
    {
      displayName: 'Date & Time',
      name: 'dateTime',
      type: 'dateTime',
      displayOptions: {
        show: {
          resume: ['specificTime'],
        },
      },
      default: '',
      description: 'The date and time to wait for before continuing',
    },
    // Limit Wait Time
    {
      displayName: 'Limit Wait Time',
      name: 'limitWaitTime',
      type: 'boolean',
      default: false,
      description: 'Whether the node should timeout if it has been waiting for a certain amount of time',
      displayOptions: {
        show: {
          resume: ['webhook'],
        },
      },
    },
    // Limit Type
    {
      displayName: 'Limit Type',
      name: 'limitType',
      type: 'options',
      default: 'afterTimeInterval',
      description: 'Sets the condition for the execution to resume. Can be a specified date or after a time interval.',
      displayOptions: {
        show: {
          resume: ['webhook'],
          limitWaitTime: [true],
        },
      },
      options: [
        {
          name: 'After Time Interval',
          value: 'afterTimeInterval',
          description: 'Sets a limit on the duration of time to wait for a webhook',
        },
        {
          name: 'At Specified Time',
          value: 'afterSpecifiedTime',
          description: 'Sets the maximum date and time to wait for a webhook',
        },
      ],
    },
    // Webhook: HTTP Method
    {
      displayName: 'HTTP Method',
      name: 'httpMethod',
      type: 'options',
      displayOptions: {
        show: {
          resume: ['webhook'],
        },
      },
      options: [
        { name: 'DELETE', value: 'DELETE' },
        { name: 'GET', value: 'GET' },
        { name: 'HEAD', value: 'HEAD' },
        { name: 'PATCH', value: 'PATCH' },
        { name: 'POST', value: 'POST' },
        { name: 'PUT', value: 'PUT' },
      ],
      default: 'GET',
      description: 'The HTTP method to listen for',
    },
    // Webhook: Response Mode
    {
      displayName: 'Respond',
      name: 'responseMode',
      type: 'options',
      displayOptions: {
        show: {
          resume: ['webhook'],
        },
      },
      options: [
        {
          name: 'Immediately',
          value: 'onReceived',
          description: 'As soon as the webhook is received',
        },
        {
          name: 'When Last Node Finishes',
          value: 'lastNode',
          description: 'Returns data of the last-executed node',
        },
        {
          name: 'Using "Respond to Webhook" Node',
          value: 'responseNode',
          description: 'Response defined in that node',
        },
      ],
      default: 'onReceived',
      description: 'When and how to respond to the webhook',
    },
    // Options
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'Webhook Suffix',
          name: 'webhookSuffix',
          type: 'string',
          default: '',
          placeholder: 'e.g. webhook',
          description: 'A suffix to add to the webhook URL',
          displayOptions: {
            show: {
              '/resume': ['webhook'],
            },
          },
        },
        {
          displayName: 'Binary Property',
          name: 'binaryPropertyName',
          type: 'string',
          default: 'data',
          description: 'Name of the binary property to write the request body',
          displayOptions: {
            show: {
              '/resume': ['webhook'],
            },
          },
        },
      ],
    },
  ],
  codex: {
    categories: ['Core Nodes'],
    subcategories: {
      'Core Nodes': ['Flow'],
    },
    alias: ['Pause', 'Delay', 'Sleep', 'Timeout', 'Hold'],
    resources: {
      primaryDocumentation: [
        {
          url: 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.wait/',
        },
      ],
    },
  },
};
