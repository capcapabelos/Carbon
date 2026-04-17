// lib/nodes/aws/iam/AwsIam.node.ts
// Definición completa del nodo AWS IAM para n8n
// v1.0: Gestionar Users y Groups en AWS IAM

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

const iamIcon = 'data:image/svg+xml;base64,PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0iVVRGLTgiPz4NCjxzdmcgd2lkdGg9IjgwcHgiIGhlaWdodD0iODBweCIgdmlld0JveD0iMCAwIDgwIDgwIiB2ZXJzaW9uPSIxLjEiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyIgeG1sbnM6eGxpbms9Imh0dHA6Ly93d3cudzMub3JnLzE5OTkveGxpbmsiPg0KICAgIDwhLS0gR2VuZXJhdG9yOiBTa2V0Y2ggNjQgKDkzNTM3KSAtIGh0dHBzOi8vc2tldGNoLmNvbSAtLT4NCiAgICA8dGl0bGU+SWNvbi1BcmNoaXRlY3R1cmUvNjQvQXJjaF9BV1MtSWRlbnRpdHktYW5kLUFjY2Vzcy1NYW5hZ2VtZW50XzY0PC90aXRsZT4NCiAgICA8ZGVzYz5DcmVhdGVkIHdpdGggU2tldGNoLjwvZGVzYz4NCiAgICA8ZGVmcz4NCiAgICAgICAgPGxpbmVhckdyYWRpZW50IHgxPSIwJSIgeTE9IjEwMCUiIHgyPSIxMDAlIiB5Mj0iMCUiIGlkPSJsaW5lYXJHcmFkaWVudC0xIj4NCiAgICAgICAgICAgIDxzdG9wIHN0b3AtY29sb3I9IiNCRDA4MTYiIG9mZnNldD0iMCUiPjwvc3RvcD4NCiAgICAgICAgICAgIDxzdG9wIHN0b3AtY29sb3I9IiNGRjUyNTIiIG9mZnNldD0iMTAwJSI+PC9zdG9wPg0KICAgICAgICA8L2xpbmVhckdyYWRpZW50Pg0KICAgIDwvZGVmcz4NCiAgICA8ZyBpZD0iSWNvbi1BcmNoaXRlY3R1cmUvNjQvQXJjaF9BV1MtSWRlbnRpdHktYW5kLUFjY2Vzcy1NYW5hZ2VtZW50XzY0IiBzdHJva2U9Im5vbmUiIHN0cm9rZS13aWR0aD0iMSIgZmlsbD0ibm9uZSIgZmlsbC1ydWxlPSJldmVub2RkIj4NCiAgICAgICAgPGcgaWQ9Ikljb24tQXJjaGl0ZWN0dXJlLUJHLzY0L1NlY3VyaXR5LUlkZW50aXR5LUNvbXBsaWFuY2UiIGZpbGw9InVybCgjbGluZWFyR3JhZGllbnQtMSkiPg0KICAgICAgICAgICAgPHJlY3QgaWQ9IlJlY3RhbmdsZSIgeD0iMCIgeT0iMCIgd2lkdGg9IjgwIiBoZWlnaHQ9IjgwIj48L3JlY3Q+DQogICAgICAgIDwvZz4NCiAgICAgICAgPHBhdGggZD0iTTE0LDU5IEw2Niw1OSBMNjYsMjEgTDE0LDIxIEwxNCw1OSBaIE02OCwyMCBMNjgsNjAgQzY4LDYwLjU1MiA2Ny41NTMsNjEgNjcsNjEgTDEzLDYxIEMxMi40NDcsNjEgMTIsNjAuNTUyIDEyLDYwIEwxMiwyMCBDMTIsMTkuNDQ4IDEyLjQ0NywxOSAxMywxOSBMNjcsMTkgQzY3LjU1MywxOSA2OCwxOS40NDggNjgsMjAgTDY4LDIwIFogTTQ0LDQ4IEw1OSw0OCBMNTksNDYgTDQ0LDQ2IEw0NCw0OCBaIE01Nyw0MiBMNjIsNDIgTDYyLDQwIEw1Nyw0MCBMNTcsNDIgWiBNNDQsNDIgTDUyLDQyIEw1Miw0MCBMNDQsNDAgTDQ0LDQyIFogTTI5LDQ2IEMyOSw0NS40NDkgMjguNTUyLDQ1IDI4LDQ1IEMyNy40NDgsNDUgMjcsNDUuNDQ5IDI3LDQ2IEMyNyw0Ni41NTEgMjcuNDQ4LDQ3IDI4LDQ3IEMyOC41NTIsNDcgMjksNDYuNTUxIDI5LDQ2IEwyOSw0NiBaIE0zMSw0NiBDMzEsNDcuMzAyIDMwLjE2MSw0OC40MDEgMjksNDguODE2IEwyOSw1MSBMMjcsNTEgTDI3LDQ4LjgxNSBDMjUuODM5LDQ4LjQwMSAyNSw0Ny4zMDIgMjUsNDYgQzI1LDQ0LjM0NiAyNi4zNDYsNDMgMjgsNDMgQzI5LjY1NCw0MyAzMSw0NC4zNDYgMzEsNDYgTDMxLDQ2IFogTTE5LDUzLjk5MyBMMzYuOTk0LDU0IEwzNi45OTYsNTAgTDMzLDUwIEwzMyw0OCBMMzYuOTk2LDQ4IEwzNi45OTgsNDUgTDMzLDQ1IEwzMyw0MyBMMzYuOTk5LDQzIEwzNyw0MC4wMDcgTDE5LjAwNiw0MCBMMTksNTMuOTkzIFogTTIyLDM4LjAwMSBMMzQsMzguMDA2IEwzNCwzMSBDMzQuMDAxLDI4LjY5NyAzMS4xOTcsMjYuNjc3IDI4LDI2LjY3NSBMMjcuOTk2LDI2LjY3NSBDMjQuODA0LDI2LjY3NSAyMi4wMDQsMjguNjk2IDIyLjAwMiwzMSBMMjIsMzguMDAxIFogTTE3LDU0Ljk5MiBMMTcuMDA2LDM5IEMxNy4wMDYsMzguNzM0IDE3LjExMSwzOC40OCAxNy4yOTksMzguMjkyIEMxNy40ODYsMzguMTA1IDE3Ljc0MSwzOCAxOC4wMDYsMzggTDIwLDM4LjAwMSBMMjAuMDAyLDMxIEMyMC4wMDQsMjcuNTEyIDIzLjU5LDI0LjY3NSAyNy45OTYsMjQuNjc1IEwyOCwyNC42NzUgQzMyLjQxMiwyNC42NzcgMzYuMDAxLDI3LjUxNSAzNiwzMSBMMzYsMzguMDA3IEwzOCwzOC4wMDggQzM4LjU1MywzOC4wMDggMzksMzguNDU2IDM5LDM5LjAwOCBMMzguOTk0LDU1IEMzOC45OTQsNTUuMjY2IDM4Ljg4OSw1NS41MiAzOC43MDEsNTUuNzA4IEMzOC41MTQsNTUuODk1IDM4LjI1OSw1NiAzNy45OTQsNTYgTDE4LDU1Ljk5MiBDMTcuNDQ3LDU1Ljk5MiAxNyw1NS41NDQgMTcsNTQuOTkyIEwxNyw1NC45OTIgWiBNNjAsMzYgTDYyLDM2IEw2MiwzNCBMNjAsMzQgTDYwLDM2IFogTTQ0LDM2IEw1NSwzNiBMNTUsMzQgTDQ0LDM0IEw0NCwzNiBaIiBpZD0iQVdTLUlkZW50aXR5LWFuZC1BY2Nlc3MtTWFuYWdlbWVudF9JY29uXzY0X1NxdWlkIiBmaWxsPSIjRkZGRkZGIj48L3BhdGg+DQogICAgPC9nPg0KPC9zdmc+';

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
