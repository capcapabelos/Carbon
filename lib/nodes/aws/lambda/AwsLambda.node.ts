// lib/nodes/aws/lambda/AwsLambda.node.ts
// Definición completa del nodo AWS Lambda para n8n
// v1.0: Invocar funciones Lambda

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// 🔥 Importar SVG directamente
import lambdaIcon from './lambda.svg';

/**
 * AWS Lambda Node - Invoca funciones en AWS Lambda
 * Soporta: AWS IAM y AWS Assume Role
 */
export const awsLambdaNode: INodeTypeDescription = {
  displayName: 'AWS Lambda',
  name: 'n8n-nodes-base.awsLambda',
  icon: lambdaIcon,
  iconColor: '#FF9900',
  group: ['output'],
  version: [1],
  defaultVersion: 1,
  subtitle: '={{$parameter["function"]}}',
  description: 'Invoke functions on AWS Lambda',
  defaults: {
    name: 'AWS Lambda',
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
    categories: ['Development'],
    alias: ['lambda', 'serverless', 'function', 'aws'],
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
          name: 'Invoke',
          value: 'invoke',
          description: 'Invoke a function',
          action: 'Invoke a function',
        },
      ],
      default: 'invoke',
    },

    // ---------- Function ----------
    {
      displayName: 'Function',
      name: 'function',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. my-function or arn:aws:lambda:us-east-1:123456789:function:my-function',
      description: 'The name or ARN of the Lambda function to invoke',
      displayOptions: {
        show: {
          operation: ['invoke'],
        },
      },
    },

    // ---------- Qualifier ----------
    {
      displayName: 'Qualifier',
      name: 'qualifier',
      type: 'string',
      default: '$LATEST',
      required: true,
      placeholder: '$LATEST',
      description: 'Specify a version or alias to invoke a published version of the function',
      displayOptions: {
        show: {
          operation: ['invoke'],
        },
      },
    },

    // ---------- Invocation Type ----------
    {
      displayName: 'Invocation Type',
      name: 'invocationType',
      type: 'options',
      options: [
        {
          name: 'Wait for Results',
          value: 'RequestResponse',
          description: 'Invoke the function synchronously and wait for the response',
        },
        {
          name: 'Continue Workflow',
          value: 'Event',
          description: 'Invoke the function and immediately continue the workflow',
        },
      ],
      default: 'RequestResponse',
      description: 'Specify if the workflow should wait for the function to return the results',
      displayOptions: {
        show: {
          operation: ['invoke'],
        },
      },
    },

    // ---------- JSON Input / Payload ----------
    {
      displayName: 'JSON Input',
      name: 'payload',
      type: 'string',
      typeOptions: {
        rows: 5,
      },
      default: '',
      placeholder: '{"key": "value"}',
      description: 'The JSON that you want to provide to your Lambda function as input',
      displayOptions: {
        show: {
          operation: ['invoke'],
        },
      },
    },
  ],
};

export default awsLambdaNode;