// lib/nodes/aws/sqs/AwsSqs.node.ts
// Definición completa del nodo AWS SQS para n8n
// v1.0: Enviar mensajes a colas SQS (Standard y FIFO)

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

const sqsIcon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHhtbG5zOnhsaW5rPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5L3hsaW5rIiBmaWxsPSIjZmZmIiBmaWxsLXJ1bGU9ImV2ZW5vZGQiIHN0cm9rZT0iIzAwMCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIiB2aWV3Qm94PSItNSAwIDg1IDg1Ij48dXNlIHhsaW5rOmhyZWY9IiNhIiB4PSIyLjE4OCIgeT0iMi41Ii8+PHN5bWJvbCBpZD0iYSIgb3ZlcmZsb3c9InZpc2libGUiPjxnIGZpbGw9IiM4NzY5MjkiIHN0cm9rZT0ibm9uZSI+PHBhdGggZD0iTTAgMjUuOTM4LjAyMSA2My40NCAzNSA4MGwzNC45OC0xNi41NnYtOS4zNjhsLTI5Ljc0NS0zLjUwOC4wMi0yMS4xMjdMNzAgMjUuOTQ4VjE2LjU3TDM1IDAgMCAxNi41NnoiLz48cGF0aCBkPSJtLjAyMSA1NC4wNjIgMzQuOTggOS45NDJWODBMLjAyMSA2My40NHoiLz48cGF0aCBkPSJNNC40NjUgNjUuNTQ5IDAgNjMuNDMxVjE2LjU2bDQuNDc1LTIuMTA5eiIvPjwvZz48cGF0aCBmaWxsPSIjZDlhNzQxIiBzdHJva2U9Im5vbmUiIGQ9Im00MC4yNTUgNTAuNTY0LTM1Ljc5IDQuNzYyLjAxLTMwLjY2MSAzNS43OCA0Ljc3MnpNNzAgMjUuOTQ4bC0zNS05Ljk1MVYwbDM1IDE2LjU3em0tLjAyIDI4LjEyNEwzNSA2NC4wMDRWODBsMzQuOTgtMTYuNTZ6Ii8+PHBhdGggZmlsbD0iIzg3NjkyOSIgc3Ryb2tlPSJub25lIiBkPSJtMjIuMTA5IDQ4LjU4MSAxMi44OTIgMS41MjZWMjkuODE1TDIyLjEwOSAzMS4zNnpNOS4xMjUgNDcuMDY1bDguMzY1Ljk4MlYzMS45MjRsLTguMzY1IDEuMDAxeiIvPjxwYXRoIGZpbGw9IiM2MjRhMWUiIHN0cm9rZT0ibm9uZSIgZD0iTTQuNDc1IDI0LjY2NSAzNSAxNS45OTZsMzUgOS45NTEtMjkuNzQ1IDMuNDg5eiIvPjxwYXRoIGZpbGw9IiNmYWQ3OTEiIHN0cm9rZT0ibm9uZSIgZD0iTTQuNDY1IDU1LjMyNiAzNSA2NC4wMDRsMzQuOTgtOS45MzItMjkuNzI0LTMuNTA4eiIvPjxwYXRoIGZpbGw9IiNkOWE3NDEiIHN0cm9rZT0ibm9uZSIgZD0iTTY5Ljk4IDQ1LjkxOCAzNSA1MC4xMDdWMjkuODE1bDM0Ljk4IDQuMjE4eiIvPjwvc3ltYm9sPjwvc3ZnPg==';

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
