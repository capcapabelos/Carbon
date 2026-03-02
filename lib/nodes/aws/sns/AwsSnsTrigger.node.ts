// lib/nodes/aws/sns/AwsSnsTrigger.node.ts
// Definición completa del nodo AWS SNS Trigger para n8n
// v1.0: Recibe eventos de AWS SNS via webhook

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// 🔥 Reutilizar el mismo icono de SNS
import snsIcon from './sns.svg';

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