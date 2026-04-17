// lib/nodes/aws/sns/AwsSns.node.ts
// Definición completa del nodo AWS SNS para n8n
// v1.0: Crear, eliminar y publicar en topics SNS

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// 🔥 Importar SVG directamente
const snsIcon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyNDkwIiBoZWlnaHQ9IjI1MDAiIHByZXNlcnZlQXNwZWN0UmF0aW89InhNaWRZTWlkIiB2aWV3Qm94PSIwIDAgMjU2IDI1NyI+PHBhdGggZmlsbD0iIzk5NUI4MCIgZD0ibTk4Ljg3NSAyMzIuMDMzLTI2LjQzMy03LjQwOC0yNS4wMDEtMjguNTA4IDMxLjI3Mi0uODYzem0tNjEuMTI1LTE4LjgtMTQuODc1LTQuMTY2LTE0LjA1OC0xNi4wMzQgMTcuMDgyLTIuODA5eiIvPjxwYXRoIGZpbGw9IiM3QjNGNjUiIGQ9Im0wIDE5MS4wMTcgMTUuMjA0IDMuMDkxIDIuMjA3LTMuODgyVjU4LjUwM2wtMi4yMDctMi41NjFMMCA2NC42eiIvPjxwYXRoIGZpbGw9IiNDMTdCOUQiIGQ9Ik03My45MzMgNjkuNzA4IDE1LjIwOCA1NS45NDJ2MTM4LjE2Nmw4Ljc5OC0uODE4IDEzLjc0NCAxOS45NDMgMTAuNi0yMi4yMDUgMjUuNTgzLTIuMzc4eiIvPjxwYXRoIGZpbGw9IiM3QjNGNjUiIGQ9Im0zMy45NTggMTk4LjEzMyAyNi4wNjMgNS4yNSAxLjcxNi00LjA0NVYzNy40NGwtMS43MTYtMy42NjUtMjYuMDYzIDEzLjIwOHoiLz48cGF0aCBmaWxsPSIjQzE3QjlEIiBkPSJNMjA4LjczNCA4MS41MTYgNjAuMDIxIDMzLjc3NXYxNjkuNjEybDE3LjIyMS0yLjIxNiAyMS42MzMgMzAuODYyIDE3LjEyNi0zNS44NSA5Mi43MzMtMTEuOTMzeiIvPjxwYXRoIGZpbGw9IiM5OTVCODAiIGQ9Im0xODEuODMzIDI1Ni40OTItMzcuNTY2LTEwLjUyNS0zNS41MDktNDAuNSA0Ni4wMzMtLjQ2OHoiLz48cGF0aCBmaWxsPSIjN0IzRjY1IiBkPSJtODkuNTkxIDIwOC45NSAzOC4zMyA3LjQxNyAyLjk3Ny0yLjU2NlY0LjExN0wxMjcuOTIxIDBsLTM4LjMzIDE5LjE1OHoiLz48cGF0aCBmaWxsPSIjQzE3QjlEIiBkPSJNMjU2IDY0LjAzMyAxMjcuOTI1IDB2MjE2LjM2N2wyMi41OTctNC41MjggMzEuMzExIDQ0LjY1MyAyNi45MDEtNTYuMzA5LS4wMTctLjAwMkwyNTYgMTkwLjcwOHoiLz48L3N2Zz4=';

/**
 * AWS SNS Node - Envía datos a AWS Simple Notification Service
 * Soporta: Create topic, Delete topic, Publish message
 * Auth: AWS IAM y AWS Assume Role
 */
export const awsSnsNode: INodeTypeDescription = {
  displayName: 'AWS SNS',
  name: 'n8n-nodes-base.awsSns',
  icon: snsIcon,
  iconColor: '#FF9900',
  group: ['output'],
  version: [1],
  defaultVersion: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Sends data to AWS SNS',
  defaults: {
    name: 'AWS SNS',
  },

  // ============================================================================
  // CREDENTIALS
  // ============================================================================
  credentials: [
    {
      name: 'aws',
      displayName: 'AWS',
      required: true,
      displayOptions: {
        show: {
          authentication: ['iam'],
        },
      },
    },
    {
      name: 'awsAssumeRole',
      displayName: 'AWS Assume Role',
      required: true,
      displayOptions: {
        show: {
          authentication: ['assumeRole'],
        },
      },
    },
  ],

  inputs: ['main'],
  outputs: ['main'],

  codex: {
    categories: ['Development', 'Communication'],
    alias: ['sns', 'notification', 'pubsub', 'aws', 'amazon'],
  },

  // ============================================================================
  // PROPERTIES
  // ============================================================================
  properties: [
    // ---------- Authentication ----------
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'options',
      options: [
        {
          name: 'IAM',
          value: 'iam',
          description: 'Use AWS IAM credentials (Access Key + Secret)',
        },
        {
          name: 'Assume Role',
          value: 'assumeRole',
          description: 'Assume an IAM role via STS',
        },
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
          name: 'Create',
          value: 'create',
          description: 'Create a topic',
          action: 'Create a topic',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a topic',
          action: 'Delete a topic',
        },
        {
          name: 'Publish',
          value: 'publish',
          description: 'Publish a message to a topic',
          action: 'Publish a message to a topic',
        },
      ],
      default: 'publish',
    },

    // ============================================================================
    // CREATE FIELDS
    // ============================================================================
    {
      displayName: 'Topic Name',
      name: 'name',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. my-topic',
      description: 'Name of the new SNS topic',
      displayOptions: {
        show: {
          operation: ['create'],
        },
      },
    },

    // Create Options
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          operation: ['create'],
        },
      },
      options: [
        {
          displayName: 'Display Name',
          name: 'displayName',
          type: 'string',
          default: '',
          description: 'The display name to use for a topic with SMS subscriptions',
        },
        {
          displayName: 'FIFO Topic',
          name: 'fifoTopic',
          type: 'boolean',
          default: false,
          description:
            'Whether the topic you want to create is a FIFO (first-in-first-out) topic',
        },
      ],
    },

    // ============================================================================
    // PUBLISH / DELETE FIELDS
    // ============================================================================

    // Topic ARN (for publish and delete)
    {
      displayName: 'Topic ARN',
      name: 'topic',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. arn:aws:sns:us-east-1:123456789012:my-topic',
      description: 'The ARN of the SNS topic',
      displayOptions: {
        show: {
          operation: ['publish', 'delete'],
        },
      },
    },

    // Subject (for publish)
    {
      displayName: 'Subject',
      name: 'subject',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. Notification Subject',
      description: 'Subject when the message is delivered to email endpoints',
      displayOptions: {
        show: {
          operation: ['publish'],
        },
      },
    },

    // Message (for publish)
    {
      displayName: 'Message',
      name: 'message',
      type: 'string',
      typeOptions: {
        rows: 4,
      },
      default: '',
      required: true,
      placeholder: 'The message content to publish',
      description: 'The message you want to send',
      displayOptions: {
        show: {
          operation: ['publish'],
        },
      },
    },
  ],
};

export default awsSnsNode;
