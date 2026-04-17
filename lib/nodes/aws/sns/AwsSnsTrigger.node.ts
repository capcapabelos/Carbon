// lib/nodes/aws/sns/AwsSnsTrigger.node.ts
// Definición completa del nodo AWS SNS Trigger para n8n
// v1.0: Recibe eventos de AWS SNS via webhook

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// 🔥 Reutilizar el mismo icono de SNS
const snsIcon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyNDkwIiBoZWlnaHQ9IjI1MDAiIHByZXNlcnZlQXNwZWN0UmF0aW89InhNaWRZTWlkIiB2aWV3Qm94PSIwIDAgMjU2IDI1NyI+PHBhdGggZmlsbD0iIzk5NUI4MCIgZD0ibTk4Ljg3NSAyMzIuMDMzLTI2LjQzMy03LjQwOC0yNS4wMDEtMjguNTA4IDMxLjI3Mi0uODYzem0tNjEuMTI1LTE4LjgtMTQuODc1LTQuMTY2LTE0LjA1OC0xNi4wMzQgMTcuMDgyLTIuODA5eiIvPjxwYXRoIGZpbGw9IiM3QjNGNjUiIGQ9Im0wIDE5MS4wMTcgMTUuMjA0IDMuMDkxIDIuMjA3LTMuODgyVjU4LjUwM2wtMi4yMDctMi41NjFMMCA2NC42eiIvPjxwYXRoIGZpbGw9IiNDMTdCOUQiIGQ9Ik03My45MzMgNjkuNzA4IDE1LjIwOCA1NS45NDJ2MTM4LjE2Nmw4Ljc5OC0uODE4IDEzLjc0NCAxOS45NDMgMTAuNi0yMi4yMDUgMjUuNTgzLTIuMzc4eiIvPjxwYXRoIGZpbGw9IiM3QjNGNjUiIGQ9Im0zMy45NTggMTk4LjEzMyAyNi4wNjMgNS4yNSAxLjcxNi00LjA0NVYzNy40NGwtMS43MTYtMy42NjUtMjYuMDYzIDEzLjIwOHoiLz48cGF0aCBmaWxsPSIjQzE3QjlEIiBkPSJNMjA4LjczNCA4MS41MTYgNjAuMDIxIDMzLjc3NXYxNjkuNjEybDE3LjIyMS0yLjIxNiAyMS42MzMgMzAuODYyIDE3LjEyNi0zNS44NSA5Mi43MzMtMTEuOTMzeiIvPjxwYXRoIGZpbGw9IiM5OTVCODAiIGQ9Im0xODEuODMzIDI1Ni40OTItMzcuNTY2LTEwLjUyNS0zNS41MDktNDAuNSA0Ni4wMzMtLjQ2OHoiLz48cGF0aCBmaWxsPSIjN0IzRjY1IiBkPSJtODkuNTkxIDIwOC45NSAzOC4zMyA3LjQxNyAyLjk3Ny0yLjU2NlY0LjExN0wxMjcuOTIxIDBsLTM4LjMzIDE5LjE1OHoiLz48cGF0aCBmaWxsPSIjQzE3QjlEIiBkPSJNMjU2IDY0LjAzMyAxMjcuOTI1IDB2MjE2LjM2N2wyMi41OTctNC41MjggMzEuMzExIDQ0LjY1MyAyNi45MDEtNTYuMzA5LS4wMTctLjAwMkwyNTYgMTkwLjcwOHoiLz48L3N2Zz4=';

/**
 * AWS SNS Trigger Node - Recibe eventos SNS via webhooks
 * Maneja: SubscriptionConfirmation, UnsubscribeConfirmation, y Notification
 * Auth: AWS IAM y AWS Assume Role
 */
export const awsSnsTriggerNode: INodeTypeDescription = {
  displayName: 'AWS SNS Trigger',
  name: 'n8n-nodes-base.awsSnsTrigger',
  icon: snsIcon,
  iconColor: '#FF9900',
  group: ['trigger'],
  version: [1],
  defaultVersion: 1,
  subtitle: '={{$parameter["topic"]}}',
  description: 'Handle AWS SNS events via webhooks',
  defaults: {
    name: 'AWS SNS Trigger',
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

  // Trigger: no inputs, solo output
  inputs: [],
  outputs: ['main'],

  // Webhook config
  webhooks: [
    {
      name: 'default',
      httpMethod: 'POST',
      responseMode: 'onReceived',
      path: 'webhook',
    },
  ],

  codex: {
    categories: ['Development', 'Communication'],
    alias: ['sns', 'trigger', 'notification', 'aws', 'amazon', 'webhook'],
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

    // ---------- Topic ----------
    {
      displayName: 'Topic ARN',
      name: 'topic',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. arn:aws:sns:us-east-1:123456789012:my-topic',
      description: 'The ARN of the SNS topic to subscribe to',
    },
  ],
};

export default awsSnsTriggerNode;
