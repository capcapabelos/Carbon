// lib/nodes/aws/cognito/AwsCognito.node.ts
// Definición completa del nodo AWS Cognito para n8n
// v1.0: Gestionar User Pools, Users y Groups en AWS Cognito

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// 🔥 Importar SVG directamente
const cognitoIcon = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMjE0MCIgaGVpZ2h0PSIyNTAwIiB2aWV3Qm94PSIwIDAgMjU2IDI5OSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIiBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJ4TWlkWU1pZCI+PHBhdGggZD0iTTIwOC43NTIgNTguMDYxbDI1Ljc3MS02LjYzNi4xOTIuMjgzLjY1MSAxNTUuNjA3LS44NDMuODQ2LTUuMzEuMjI3LTIwLjE1OS0zLjEzOC0uMzAyLS43OTRWNTguMDYxTTU5LjcwNSAyMTguOTcxbC4wOTUuMDA3IDY4LjAyNyAxOS43NjcuMTczLjEzMy4yOTYuMjM2LS4wOTYgNTkuMjMyLS4yLjI1Mi02OC4yOTUtMzMuMTc4di00Ni40NDkiIGZpbGw9IiM3QTNFNjUiLz48cGF0aCBkPSJNMjA4Ljc1MiAyMDQuNDU2bC04MC42NCAxOS4zMTItNDAuNDg4LTkuNzczLTI3LjkxOSA0Ljk3NkwxMjggMjM4Ljg3OGwxMDUuNDA1LTI4LjUzNyAxLjExOC0yLjE4LTI1Ljc3MS0zLjcwNSIgZmlsbD0iI0NGQjJDMSIvPjxwYXRoIGQ9Ik0xOTYuMjk1IDc5LjYyNmwtLjY1Ny0uNzQ5LTY2LjkwNC0xOS40NC0uNzM0LjI4My0uNjcyLS4zNDNMMjIuMDUyIDg5LjczNGwtLjU3NS43MDMuODQ1LjQ2MyAyNC4wNzUgMy41My44NTEtLjI4OSA4MC42NC0xOS4zMTEgNDAuNDg4IDkuNzczIDI3LjkxOS00Ljk3NyIgZmlsbD0iIzUxMjg0MyIvPjxwYXRoIGQ9Ik00Ny4yNDggMjQwLjUzN2wtMjUuNzcxIDYuMjIxLS4wNDUtLjE0OS0xLjAxNS0xNTUuMDI2IDEuMDYtMS4xNDYgMjUuNzcxIDMuNzA0djE0Ni4zOTYiIGZpbGw9IiNDMTdCOUUiLz48cGF0aCBkPSJNODIuMDQgMTgwLjQwM2w0NS45NiA1LjM5MS4zNDUtLjUxNS4xODctNzEuODg3LS41MzItLjU4OS00NS45NiA1LjM5MnY2Mi4yMDgiIGZpbGw9IiM3QTNFNjUiLz48cGF0aCBkPSJNMTczLjk2IDE4MC40MDNMMTI4IDE4NS43OTR2LTcyLjk5MWw0NS45NiA1LjM5MnY2Mi4yMDhNMTk2LjI5NSA3OS42MjZMMTI4IDU5LjcyVjBsNjguMjk1IDMzLjE3N3Y0Ni40NDkiIGZpbGw9IiNDMTdCOUUiLz48cGF0aCBkPSJNMTI4IDBMMCA2MS43OTN2MTc1LjAxMWwyMS40NzcgOS45NTRWOTAuNDM3TDEyOCA1OS43MlYwIiBmaWxsPSIjN0EzRTY1Ii8+PHBhdGggZD0iTTIzNC41MjMgNTEuNDI1djE1Ni43MzZMMTI4IDIzOC44Nzh2NTkuNzJsMTI4LTYxLjc5NFY2MS43OTNsLTIxLjQ3Ny0xMC4zNjgiIGZpbGw9IiNDMTdCOUUiLz48L3N2Zz4=';

/**
 * AWS Cognito Node - Gestiona identidades y acceso en AWS Cognito
 * Resources: User Pool, User, Group
 * Auth: AWS IAM y AWS Assume Role
 */
export const awsCognitoNode: INodeTypeDescription = {
  displayName: 'AWS Cognito',
  name: 'n8n-nodes-base.awsCognito',
  icon: cognitoIcon,
  iconColor: '#FF9900',
  group: ['output'],
  version: [1],
  defaultVersion: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Sends data to AWS Cognito',
  defaults: {
    name: 'AWS Cognito',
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
    alias: ['cognito', 'identity', 'auth', 'user pool', 'aws', 'amazon'],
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

    // ---------- Resource ----------
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Group',
          value: 'group',
          description: 'Manage groups in a user pool',
        },
        {
          name: 'User',
          value: 'user',
          description: 'Manage users in a user pool',
        },
        {
          name: 'User Pool',
          value: 'userPool',
          description: 'Manage Cognito user pools',
        },
      ],
      default: 'user',
    },

    // ============================================================================
    // GROUP OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['group'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Create a group',
          action: 'Create a group',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a group',
          action: 'Delete a group',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a group',
          action: 'Get a group',
        },
        {
          name: 'Get Many',
          value: 'getMany',
          description: 'Get many groups',
          action: 'Get many groups',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update a group',
          action: 'Update a group',
        },
      ],
      default: 'getMany',
    },

    // ============================================================================
    // USER OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['user'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Create a user',
          action: 'Create a user',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a user',
          action: 'Delete a user',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a user',
          action: 'Get a user',
        },
        {
          name: 'Get Many',
          value: 'getMany',
          description: 'Get many users',
          action: 'Get many users',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update a user',
          action: 'Update a user',
        },
      ],
      default: 'getMany',
    },

    // ============================================================================
    // USER POOL OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['userPool'],
        },
      },
      options: [
        {
          name: 'Get',
          value: 'get',
          description: 'Get a user pool',
          action: 'Get a user pool',
        },
        {
          name: 'Get Many',
          value: 'getMany',
          description: 'Get many user pools',
          action: 'Get many user pools',
        },
      ],
      default: 'getMany',
    },

    // ============================================================================
    // COMMON FIELDS
    // ============================================================================

    // User Pool ID (needed for most operations)
    {
      displayName: 'User Pool ID',
      name: 'userPoolId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. us-east-1_AbCdEfGhI',
      description: 'The ID of the Cognito user pool',
      displayOptions: {
        show: {
          resource: ['group', 'user'],
        },
      },
    },

    // User Pool ID for userPool:get
    {
      displayName: 'User Pool ID',
      name: 'userPoolId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. us-east-1_AbCdEfGhI',
      description: 'The ID of the Cognito user pool',
      displayOptions: {
        show: {
          resource: ['userPool'],
          operation: ['get'],
        },
      },
    },

    // ============================================================================
    // GROUP FIELDS
    // ============================================================================

    // Group Name (for create, get, delete, update)
    {
      displayName: 'Group Name',
      name: 'groupName',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. Admins',
      description: 'The name of the group',
      displayOptions: {
        show: {
          resource: ['group'],
          operation: ['create', 'get', 'delete', 'update'],
        },
      },
    },

    // Group Description (for create)
    {
      displayName: 'Description',
      name: 'description',
      type: 'string',
      default: '',
      placeholder: 'e.g. Administrator group',
      description: 'A description for the group',
      displayOptions: {
        show: {
          resource: ['group'],
          operation: ['create'],
        },
      },
    },

    // Group Precedence (for create)
    {
      displayName: 'Precedence',
      name: 'precedence',
      type: 'number',
      default: 0,
      description:
        'A non-negative integer value that specifies the precedence of this group relative to other groups. Lower values indicate higher precedence.',
      displayOptions: {
        show: {
          resource: ['group'],
          operation: ['create'],
        },
      },
    },

    // Group Role ARN (for create)
    {
      displayName: 'Role ARN',
      name: 'roleArn',
      type: 'string',
      default: '',
      placeholder: 'e.g. arn:aws:iam::123456789012:role/CognitoGroupRole',
      description: 'The role ARN for the group',
      displayOptions: {
        show: {
          resource: ['group'],
          operation: ['create'],
        },
      },
    },

    // Group Update Options
    {
      displayName: 'Update Fields',
      name: 'updateFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['group'],
          operation: ['update'],
        },
      },
      options: [
        {
          displayName: 'Description',
          name: 'description',
          type: 'string',
          default: '',
          description: 'A new description for the group',
        },
        {
          displayName: 'Precedence',
          name: 'precedence',
          type: 'number',
          default: 0,
          description: 'The new precedence value for the group',
        },
        {
          displayName: 'Role ARN',
          name: 'roleArn',
          type: 'string',
          default: '',
          description: 'The new role ARN for the group',
        },
      ],
    },

    // ============================================================================
    // USER FIELDS
    // ============================================================================

    // Username (for create, get, delete, update)
    {
      displayName: 'Username',
      name: 'username',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. john.doe',
      description: 'The username of the user',
      displayOptions: {
        show: {
          resource: ['user'],
          operation: ['create', 'get', 'delete', 'update'],
        },
      },
    },

    // Temporary Password (for create)
    {
      displayName: 'Temporary Password',
      name: 'temporaryPassword',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      placeholder: 'Temporary password for the user',
      description: 'The temporary password for the new user. If not set, Cognito will generate one.',
      displayOptions: {
        show: {
          resource: ['user'],
          operation: ['create'],
        },
      },
    },

    // User Create Options
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          resource: ['user'],
          operation: ['create'],
        },
      },
      options: [
        {
          displayName: 'Email',
          name: 'email',
          type: 'string',
          default: '',
          placeholder: 'e.g. john@example.com',
          description: 'The email address of the user',
        },
        {
          displayName: 'Email Verified',
          name: 'emailVerified',
          type: 'boolean',
          default: false,
          description: 'Whether to mark the email as verified',
        },
        {
          displayName: 'Phone Number',
          name: 'phoneNumber',
          type: 'string',
          default: '',
          placeholder: 'e.g. +1234567890',
          description: 'The phone number of the user (E.164 format)',
        },
        {
          displayName: 'Phone Number Verified',
          name: 'phoneNumberVerified',
          type: 'boolean',
          default: false,
          description: 'Whether to mark the phone number as verified',
        },
        {
          displayName: 'Message Action',
          name: 'messageAction',
          type: 'options',
          options: [
            {
              name: 'Send Invitation',
              value: 'RESEND',
              description: 'Send a welcome message with temporary credentials',
            },
            {
              name: 'Suppress',
              value: 'SUPPRESS',
              description: 'Do not send any invitation message',
            },
          ],
          default: 'RESEND',
          description: 'Whether to send an invitation message to the new user',
        },
        {
          displayName: 'Force Alias Creation',
          name: 'forceAliasCreation',
          type: 'boolean',
          default: false,
          description:
            'Whether to set this as an alias attribute. Only relevant if user pool allows email/phone as alias.',
        },
      ],
    },

    // User Update Fields
    {
      displayName: 'Update Fields',
      name: 'updateFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['user'],
          operation: ['update'],
        },
      },
      options: [
        {
          displayName: 'Email',
          name: 'email',
          type: 'string',
          default: '',
          description: 'The new email address',
        },
        {
          displayName: 'Email Verified',
          name: 'emailVerified',
          type: 'boolean',
          default: false,
          description: 'Whether to mark the email as verified',
        },
        {
          displayName: 'Enabled',
          name: 'enabled',
          type: 'boolean',
          default: true,
          description: 'Whether the user account is enabled',
        },
        {
          displayName: 'Phone Number',
          name: 'phoneNumber',
          type: 'string',
          default: '',
          description: 'The new phone number (E.164 format)',
        },
        {
          displayName: 'Phone Number Verified',
          name: 'phoneNumberVerified',
          type: 'boolean',
          default: false,
          description: 'Whether to mark the phone number as verified',
        },
      ],
    },

    // ============================================================================
    // GET MANY SHARED FIELDS
    // ============================================================================

    // Return All
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      description: 'Whether to return all results or only up to a given limit',
      displayOptions: {
        show: {
          operation: ['getMany'],
        },
      },
    },

    // Limit
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      description: 'Max number of results to return',
      typeOptions: {
        minValue: 1,
        maxValue: 60,
      },
      displayOptions: {
        show: {
          operation: ['getMany'],
          returnAll: [false],
        },
      },
    },

    // Filter for user:getMany
    {
      displayName: 'Filter',
      name: 'filter',
      type: 'string',
      default: '',
      placeholder: 'e.g. email = "john@example.com"',
      description:
        'A filter string to search users. Supports attributes like email, phone_number, name, username, status, etc.',
      displayOptions: {
        show: {
          resource: ['user'],
          operation: ['getMany'],
        },
      },
    },
  ],
};

export default awsCognitoNode;
