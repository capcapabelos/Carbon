// lib/nodes/aws/sqs/AwsSqs.node.ts
// Definición completa del nodo AWS SQS para n8n
// v1.0: Enviar mensajes a colas SQS (Standard y FIFO)

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

import sqsIcon from './sqs.svg';

/**
 * AWS SQS Node - Simple Queue Service
 * Operation: Send Message
 * Soporta: Standard queues y FIFO queues, message attributes (string, number, binary)
 * Auth: AWS IAM y AWS Assume Role
 */
export const awsSqsNode: INodeTypeDescription = {
  displayName: 'AWS SQS',
  name: 'n8n-nodes-base.awsSqs',
  icon: sqsIcon,
  iconColor: '#FF9900',
  group: ['output'],
  version: [1],
  defaultVersion: 1,
  subtitle: '={{$parameter["operation"]}}',
  description: 'Sends messages to AWS SQS',
  defaults: {
    name: 'AWS SQS',
  },

  credentials: [
    {
      name: 'aws',
      displayName: 'AWS',
      required: true,
      displayOptions: { show: { authentication: ['iam'] } },
    },
    {
      name: 'awsAssumeRole',
      displayName: 'AWS Assume Role',
      required: true,
      displayOptions: { show: { authentication: ['assumeRole'] } },
    },
  ],

  inputs: ['main'],
  outputs: ['main'],

  codex: {
    categories: ['Development', 'Communication'],
    alias: ['sqs', 'queue', 'message', 'fifo', 'aws', 'amazon'],
  },

  properties: [
    // ---------- Authentication ----------
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'options',
      options: [
        { name: 'IAM', value: 'iam', description: 'Use AWS IAM credentials' },
        { name: 'Assume Role', value: 'assumeRole', description: 'Assume an IAM role via STS' },
      ],
      default: 'iam',
    },

    // ---------- Operation ----------
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Send Message',
          value: 'sendMessage',
          description: 'Send a message to a queue',
          action: 'Send a message to a queue',
        },
      ],
      default: 'sendMessage',
    },

    // ---------- Queue ----------
    {
      displayName: 'Queue URL',
      name: 'queue',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. https://sqs.us-east-1.amazonaws.com/123456789012/my-queue',
      description: 'The URL of the SQS queue to send a message to',
      displayOptions: { show: { operation: ['sendMessage'] } },
    },

    // ---------- Queue Type ----------
    {
      displayName: 'Queue Type',
      name: 'queueType',
      type: 'options',
      options: [
        { name: 'FIFO', value: 'fifo', description: 'FIFO SQS queue' },
        { name: 'Standard', value: 'standard', description: 'Standard SQS queue' },
      ],
      default: 'standard',
    },

    // ---------- Message ----------
    {
      displayName: 'Send Input Data',
      name: 'sendInputData',
      type: 'boolean',
      default: true,
      description: 'Whether to send the data the node receives as JSON to SQS',
    },
    {
      displayName: 'Message',
      name: 'message',
      type: 'string',
      typeOptions: { rows: 4 },
      default: '',
      required: true,
      placeholder: 'Message to send to the queue',
      description: 'The message to send to the queue',
      displayOptions: {
        show: { operation: ['sendMessage'], sendInputData: [false] },
      },
    },

    // ---------- FIFO Fields ----------
    {
      displayName: 'Message Group ID',
      name: 'messageGroupId',
      type: 'string',
      default: '',
      required: true,
      description: 'Tag that specifies that a message belongs to a specific message group. Required for FIFO queues.',
      displayOptions: { show: { queueType: ['fifo'] } },
    },

    // ---------- Options ----------
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: { show: { operation: ['sendMessage'] } },
      options: [
        {
          displayName: 'Delay Seconds',
          name: 'delaySeconds',
          type: 'number',
          default: 0,
          description: 'How long, in seconds, to delay a message for (standard queues only)',
          typeOptions: { minValue: 0, maxValue: 900 },
          displayOptions: { show: { '/queueType': ['standard'] } },
        },
        {
          displayName: 'Message Deduplication ID',
          name: 'messageDeduplicationId',
          type: 'string',
          default: '',
          description: 'Token used for deduplication of sent messages (FIFO queues only)',
          displayOptions: { show: { '/queueType': ['fifo'] } },
        },
        {
          displayName: 'Message Attributes',
          name: 'messageAttributes',
          type: 'fixedCollection',
          placeholder: 'Add Attribute',
          typeOptions: { multipleValues: true },
          default: {},
          options: [
            {
              name: 'string',
              displayName: 'String',
              values: [
                { displayName: 'Name', name: 'name', type: 'string', default: '' },
                { displayName: 'Value', name: 'value', type: 'string', default: '' },
              ],
            },
            {
              name: 'number',
              displayName: 'Number',
              values: [
                { displayName: 'Name', name: 'name', type: 'string', default: '' },
                { displayName: 'Value', name: 'value', type: 'number', default: 0 },
              ],
            },
            {
              name: 'binary',
              displayName: 'Binary',
              values: [
                { displayName: 'Name', name: 'name', type: 'string', default: '' },
                { displayName: 'Property Name', name: 'dataPropertyName', type: 'string', default: 'data', description: 'Name of the binary property containing the data' },
              ],
            },
          ],
        },
      ],
    },
  ],
};

export default awsSqsNode;