// lib/nodes/aws/lambda/AwsLambda.node.ts
// Definición completa del nodo AWS Lambda para n8n
// v1.0: Invocar funciones Lambda

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// 🔥 Importar SVG directamente
const lambdaIcon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyNDQzIiBoZWlnaHQ9IjI1MDAiIHZpZXdCb3g9Ii0zLjAyMyAtMC4yMiA0MjAuOTIzIDQzMy41NCI+PHBhdGggZmlsbD0iI2ZhN2UxNCIgZD0iTTIwOC40NSAyMjcuODljLTEuNTkgMi4yNi0yLjkzIDQuMTItNC4yMiA2cS0zMC44NiA0NS40Mi02MS43IDkwLjgzLTI4LjY5IDQyLjI0LTU3LjQ0IDg0LjQzYTMuODggMy44OCAwIDAgMS0yLjczIDEuNTlxLTQwLjU5LS4zNS04MS4xNi0uODhjLS4zIDAtLjYxLS4wOS0xLjItLjE4YTE0IDE0IDAgMCAxIC43Ni0xLjY1cTI4LjMxLTQzLjg5IDU2LjYyLTg3Ljc2IDI1LjExLTM4Ljg4IDUwLjI1LTc3Ljc0IDI3Ljg2LTQzLjE4IDU1LjY5LTg2LjQyYzIuNzQtNC4yNSA1LjU5LTguNDIgOC4xOS0xMi43NWE1LjI2IDUuMjYgMCAwIDAgLjU2LTMuODNjLTUtMTUuOTQtMTAuMS0zMS44NC0xNS4xOS00Ny43NC0yLjE4LTYuODEtNC40Ni0xMy41OC02LjUtMjAuNDMtLjY2LTIuMi0xLjc1LTIuODctNC0yLjg2LTE3IC4wNy0zMy45LjA1LTUwLjg1LjA1LTMuMjIgMC0zLjIzIDAtMy4yMy0zLjE4IDAtMjAuODQgMC00MS42OC0uMDYtNjIuNTIgMC0yLjMyLjc2LTIuODQgMi45NC0yLjg0cTUxLjE5LjA5IDEwMi40IDBhMy4yOSAzLjI5IDAgMCAxIDMuNiAyLjQzcTI3IDY3LjkxIDU0IDEzNS43NyAzMS41IDc5LjE0IDYzIDE1OC4zYzYuNTIgMTYuMzggMTMuMDkgMzIuNzUgMTkuNTQgNDkuMTcuNzcgMiAxLjU3IDIuMzggMy41OSAxLjc2IDE3Ljg5LTUuNTMgMzUuODItMTAuOTEgNTMuNy0xNi40NSAyLjI1LS43IDMuMDctLjIzIDMuNzcgMiA2LjEgMTkuMTcgMTIuMzIgMzguMyAxOC41IDU3LjQ1LjIxLjY2LjM3IDEuMzMuNjIgMi4yNS0xLjI4LjQ3LTIuNDggMS0zLjcxIDEuMzRxLTYxIDE5LjMzLTEyMS45MyAzOC42OGMtMS45NC42MS0yLjUyLS4wNS0zLjE3LTEuNjhxLTE4LjYxLTQ3LjE2LTM3LjMxLTk0LjI4LTE4LjI5LTQ2LjE0LTM2LjYtOTIuMjhjLTEuODMtNC42Mi0zLjYzLTkuMjYtNS40Ni0xMy44OC0uMjktLjc5LS42OS0xLjQ4LTEuMjctMi43Ii8+PC9zdmc+';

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
