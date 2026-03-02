// lib/nodes/aws/iam/AwsIam.node.ts
// Definición completa del nodo AWS IAM para n8n
// v1.0: Gestionar Users y Groups en AWS IAM

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

import iamIcon from './AwsIam.svg';

/**
 * AWS IAM Node - Identity and Access Management
 * Resources: User (create, delete, get, getMany, update, addToGroup, removeFromGroup)
 *            Group (create, delete, get, getMany, update)
 * Auth: AWS IAM
 */
export const awsIamNode: INodeTypeDescription = {
  displayName: 'AWS IAM',
  name: 'n8n-nodes-base.awsIam',
  icon: iamIcon,
  iconColor: '#FF9900',
  group: ['output'],
  version: [1],
  defaultVersion: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Interacts with Amazon IAM',
  defaults: {
    name: 'AWS IAM',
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
    categories: ['Development'],
    alias: ['iam', 'identity', 'access', 'user', 'group', 'policy', 'aws', 'amazon'],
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

    // ---------- Resource ----------
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'User',
          value: 'user',
          description: 'Manage IAM users',
        },
        {
          name: 'Group',
          value: 'group',
          description: 'Manage IAM groups',
        },
      ],
      default: 'user',
    },

    // ============================================================================
    // USER OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['user'] } },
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
        {
          name: 'Add to Group',
          value: 'addToGroup',
          description: 'Add a user to a group',
          action: 'Add a user to a group',
        },
        {
          name: 'Remove from Group',
          value: 'removeFromGroup',
          description: 'Remove a user from a group',
          action: 'Remove a user from a group',
        },
      ],
      default: 'getMany',
    },

    // ============================================================================
    // GROUP OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['group'] } },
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
    // USER FIELDS
    // ============================================================================

    // Username (create, get, delete, update, addToGroup, removeFromGroup)
    {
      displayName: 'Username',
      name: 'userName',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. john.doe',
      description: 'The name of the IAM user',
      displayOptions: {
        show: {
          resource: ['user'],
          operation: ['create', 'get', 'delete', 'update', 'addToGroup', 'removeFromGroup'],
        },
      },
    },

    // Group Name for addToGroup / removeFromGroup
    {
      displayName: 'Group Name',
      name: 'groupName',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. Developers',
      description: 'The name of the IAM group',
      displayOptions: {
        show: {
          resource: ['user'],
          operation: ['addToGroup', 'removeFromGroup'],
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
          displayName: 'Path',
          name: 'path',
          type: 'string',
          default: '/',
          placeholder: 'e.g. /division_abc/subdivision_xyz/',
          description: 'The path for the user name',
        },
        {
          displayName: 'Permissions Boundary',
          name: 'permissionsBoundary',
          type: 'string',
          default: '',
          placeholder: 'e.g. arn:aws:iam::123456789012:policy/MyBoundary',
          description: 'The ARN of the managed policy to use as a permissions boundary',
        },
        {
          displayName: 'Tags',
          name: 'tags',
          type: 'fixedCollection',
          placeholder: 'Add Tag',
          default: {},
          typeOptions: { multipleValues: true },
          options: [
            {
              name: 'tagValues',
              displayName: 'Tag',
              values: [
                { displayName: 'Key', name: 'key', type: 'string', default: '' },
                { displayName: 'Value', name: 'value', type: 'string', default: '' },
              ],
            },
          ],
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
          displayName: 'New Username',
          name: 'newUserName',
          type: 'string',
          default: '',
          description: 'The new name for the user',
        },
        {
          displayName: 'New Path',
          name: 'newPath',
          type: 'string',
          default: '',
          description: 'The new path for the user',
        },
      ],
    },

    // ============================================================================
    // GROUP FIELDS
    // ============================================================================

    // Group Name (create, get, delete, update)
    {
      displayName: 'Group Name',
      name: 'groupName',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. Administrators',
      description: 'The name of the IAM group',
      displayOptions: {
        show: {
          resource: ['group'],
          operation: ['create', 'get', 'delete', 'update'],
        },
      },
    },

    // Group Create Options
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          resource: ['group'],
          operation: ['create'],
        },
      },
      options: [
        {
          displayName: 'Path',
          name: 'path',
          type: 'string',
          default: '/',
          placeholder: 'e.g. /division_abc/',
          description: 'The path for the group',
        },
      ],
    },

    // Group Update Fields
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
          displayName: 'New Group Name',
          name: 'newGroupName',
          type: 'string',
          default: '',
          description: 'The new name for the group',
        },
        {
          displayName: 'New Path',
          name: 'newPath',
          type: 'string',
          default: '',
          description: 'The new path for the group',
        },
      ],
    },

    // ============================================================================
    // GET MANY SHARED
    // ============================================================================
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      description: 'Whether to return all results or only up to a given limit',
      displayOptions: {
        show: { operation: ['getMany'] },
      },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      description: 'Max number of results to return',
      typeOptions: { minValue: 1, maxValue: 1000 },
      displayOptions: {
        show: { operation: ['getMany'], returnAll: [false] },
      },
    },
  ],
};

export default awsIamNode;