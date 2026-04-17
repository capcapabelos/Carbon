// lib/nodes/jira/Jira.node.ts
// Nodo Jira Software para n8n - Consume Jira Software API

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// 🔥 Importar SVG directamente
const jiraIcon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHhtbG5zOnhsaW5rPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5L3hsaW5rIiBmaWxsPSIjZmZmIiBmaWxsLXJ1bGU9ImV2ZW5vZGQiIHN0cm9rZT0iIzAwMCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIiB2aWV3Qm94PSIwIDAgNjguMjUgNzEuMjUiPjx1c2UgeGxpbms6aHJlZj0iI2EiIHg9IjMuMTI1IiB5PSIzLjEyNSIvPjxkZWZzPjxsaW5lYXJHcmFkaWVudCBpZD0iYiIgeDE9IjkxLjklIiB4Mj0iMjguNDklIiB5MT0iNDAuMjIlIiB5Mj0iODEuNjMlIj48c3RvcCBvZmZzZXQ9IjE4JSIgc3RvcC1jb2xvcj0iIzAwNTJjYyIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzI2ODRmZiIvPjwvbGluZWFyR3JhZGllbnQ+PGxpbmVhckdyYWRpZW50IGlkPSJjIiB4MT0iOC43JSIgeDI9IjcyLjI2JSIgeTE9IjU5LjE3JSIgeTI9IjE3Ljk5JSI+PHN0b3Agb2Zmc2V0PSIxOCUiIHN0b3AtY29sb3I9IiMwMDUyY2MiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiMyNjg0ZmYiLz48L2xpbmVhckdyYWRpZW50PjwvZGVmcz48c3ltYm9sIGlkPSJhIiBvdmVyZmxvdz0idmlzaWJsZSI+PGcgZmlsbC1ydWxlPSJub256ZXJvIiBzdHJva2U9Im5vbmUiPjxwYXRoIGZpbGw9IiMyNjg0ZmYiIGQ9Ik02MS4xNjEgMzAuMjExIDMwLjk1IDAgLjc0IDMwLjIxMWEyLjU0IDIuNTQgMCAwIDAgMCAzLjU4MWwzMC4yMTEgMzAuMjEgMzAuMjExLTMwLjIxYTIuNTQgMi41NCAwIDAgMCAwLTMuNTgxek0zMC45NSA0MS40NmwtOS40NjItOS40NjIgOS40NjItOS40NjIgOS40NjIgOS40NjJ6Ii8+PHBhdGggZmlsbD0idXJsKCNiKSIgZD0iTTMwLjk1IDIyLjU5OUMyNC43NTUgMTYuNDA1IDI0LjcyNCA2LjM3IDMwLjg4MS4xMzhMMTAuMTE0IDIwLjc3NGwxMS4yNjggMTEuMjY4eiIvPjxwYXRoIGZpbGw9InVybCgjYykiIGQ9Ik00MC40MzcgMzEuOTczIDMwLjk1IDQxLjQ2YTE1LjkzIDE1LjkzIDAgMCAxIDAgMjIuNTM2bDIwLjc0OS0yMC43NDl6Ii8+PC9nPjwvc3ltYm9sPjwvc3ZnPg==';

/**
 * Jira Software Node - Consume Jira Software API
 */
export const jiraNode: INodeTypeDescription = {
  displayName: 'Jira Software',
  name: 'n8n-nodes-base.jira',
  icon: jiraIcon,
  iconColor: '#0052CC',
  group: ['output'],
  version: [1],
  defaultVersion: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Consume Jira Software API',
  defaults: {
    name: 'Jira Software',
  },

  credentials: [
    {
      name: 'jiraSoftwareCloudApi',
      displayName: 'Jira SW Cloud API',
      required: true,
      displayOptions: {
        show: {
          jiraVersion: ['cloud'],
        },
      },
    },
    {
      name: 'jiraSoftwareServerApi',
      displayName: 'Jira SW Server API',
      required: true,
      displayOptions: {
        show: {
          jiraVersion: ['server'],
        },
      },
    },
    {
      name: 'jiraSoftwareServerPatApi',
      displayName: 'Jira SW Server (PAT) API',
      required: true,
      displayOptions: {
        show: {
          jiraVersion: ['serverPat'],
        },
      },
    },
  ],

  inputs: ['main'],
  outputs: ['main'],

  codex: {
    categories: ['Development', 'Productivity'],
    alias: ['atlassian', 'issue', 'ticket', 'bug', 'task', 'project management'],
  },

  properties: [
    // ---------- Jira Version ----------
    {
      displayName: 'Jira Version',
      name: 'jiraVersion',
      type: 'options',
      options: [
        {
          name: 'Cloud',
          value: 'cloud',
        },
        {
          name: 'Server (Self Hosted)',
          value: 'server',
        },
        {
          name: 'Server Pat (Self Hosted)',
          value: 'serverPat',
        },
      ],
      default: 'cloud',
    },

    // ---------- Resource ----------
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Issue',
          value: 'issue',
          description: 'Creates an issue or, where the option to create subtasks is enabled in Jira, a subtask',
        },
        {
          name: 'Issue Attachment',
          value: 'issueAttachment',
          description: 'Add, remove, and get an attachment from an issue',
        },
        {
          name: 'Issue Comment',
          value: 'issueComment',
          description: 'Get, create, update, and delete a comment from an issue',
        },
        {
          name: 'User',
          value: 'user',
          description: 'Get, create and delete a user',
        },
      ],
      default: 'issue',
    },

    // ============================================================================
    // ISSUE OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['issue'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Create a new issue',
          action: 'Create an issue',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete an issue',
          action: 'Delete an issue',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get an issue',
          action: 'Get an issue',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many issues',
          action: 'Get many issues',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update an issue',
          action: 'Update an issue',
        },
        {
          name: 'Changelog',
          value: 'changelog',
          description: 'Get issue changelog',
          action: 'Get issue changelog',
        },
        {
          name: 'Notify',
          value: 'notify',
          description: 'Send notification for an issue',
          action: 'Notify about an issue',
        },
        {
          name: 'Transitions',
          value: 'transitions',
          description: 'Get available transitions',
          action: 'Get issue transitions',
        },
      ],
      default: 'create',
    },

    // ============================================================================
    // ISSUE ATTACHMENT OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['issueAttachment'],
        },
      },
      options: [
        {
          name: 'Add',
          value: 'add',
          description: 'Add attachment to issue',
          action: 'Add an attachment to an issue',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get an attachment',
          action: 'Get an attachment from an issue',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many attachments',
          action: 'Get many issue attachments',
        },
        {
          name: 'Remove',
          value: 'remove',
          description: 'Remove an attachment',
          action: 'Remove an attachment from an issue',
        },
      ],
      default: 'add',
    },

    // ============================================================================
    // ISSUE COMMENT OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['issueComment'],
        },
      },
      options: [
        {
          name: 'Add',
          value: 'add',
          description: 'Add comment to issue',
          action: 'Add a comment',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a comment',
          action: 'Get a comment',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many comments',
          action: 'Get many comments',
        },
        {
          name: 'Remove',
          value: 'remove',
          description: 'Remove a comment',
          action: 'Remove a comment',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update a comment',
          action: 'Update a comment',
        },
      ],
      default: 'add',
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
          description: 'Create a new user',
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
      ],
      default: 'get',
    },

    // ============================================================================
    // ISSUE CREATE/UPDATE FIELDS
    // ============================================================================
    {
      displayName: 'Project',
      name: 'project',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['issue'],
          operation: ['create'],
        },
      },
      default: '',
      required: true,
      description: 'The project ID or key',
    },
    {
      displayName: 'Issue Type',
      name: 'issueType',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['issue'],
          operation: ['create'],
        },
      },
      default: '',
      required: true,
      description: 'The issue type ID',
    },
    {
      displayName: 'Summary',
      name: 'summary',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['issue'],
          operation: ['create'],
        },
      },
      default: '',
      required: true,
      description: 'The issue summary',
    },
    {
      displayName: 'Issue Key',
      name: 'issueKey',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['issue'],
          operation: ['get', 'update', 'delete', 'changelog', 'notify', 'transitions'],
        },
      },
      default: '',
      required: true,
      placeholder: 'e.g. PROJ-123',
      description: 'The issue key',
    },

    // ============================================================================
    // ISSUE ATTACHMENT FIELDS
    // ============================================================================
    {
      displayName: 'Issue Key',
      name: 'issueKey',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['issueAttachment'],
          operation: ['add', 'getAll'],
        },
      },
      default: '',
      required: true,
      placeholder: 'e.g. PROJ-123',
    },
    {
      displayName: 'Attachment ID',
      name: 'attachmentId',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['issueAttachment'],
          operation: ['get', 'remove'],
        },
      },
      default: '',
      required: true,
    },
    {
      displayName: 'Input Binary Field',
      name: 'binaryPropertyName',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['issueAttachment'],
          operation: ['add'],
        },
      },
      default: 'data',
      required: true,
      description: 'The name of the input binary field containing the file to upload',
    },

    // ============================================================================
    // ISSUE COMMENT FIELDS
    // ============================================================================
    {
      displayName: 'Issue Key',
      name: 'issueKey',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['issueComment'],
        },
      },
      default: '',
      required: true,
      placeholder: 'e.g. PROJ-123',
    },
    {
      displayName: 'Comment ID',
      name: 'commentId',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['issueComment'],
          operation: ['get', 'update', 'remove'],
        },
      },
      default: '',
      required: true,
    },
    {
      displayName: 'Comment',
      name: 'comment',
      type: 'string',
      typeOptions: {
        rows: 4,
      },
      displayOptions: {
        show: {
          resource: ['issueComment'],
          operation: ['add', 'update'],
        },
      },
      default: '',
      required: true,
      description: 'The comment text',
    },

    // ============================================================================
    // USER FIELDS
    // ============================================================================
    {
      displayName: 'Account ID',
      name: 'accountId',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['user'],
          operation: ['get', 'delete'],
        },
      },
      default: '',
      required: true,
      description: 'The account ID of the user',
    },
    {
      displayName: 'Username',
      name: 'username',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['user'],
          operation: ['create'],
        },
      },
      default: '',
      required: true,
    },
    {
      displayName: 'Email Address',
      name: 'emailAddress',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['user'],
          operation: ['create'],
        },
      },
      default: '',
      required: true,
      placeholder: 'name@email.com',
    },
    {
      displayName: 'Display Name',
      name: 'displayName',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['user'],
          operation: ['create'],
        },
      },
      default: '',
      required: true,
    },

    // ============================================================================
    // ADDITIONAL FIELDS
    // ============================================================================
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['issue'],
          operation: ['create'],
        },
      },
      options: [
        {
          displayName: 'Assignee',
          name: 'assignee',
          type: 'string',
          default: '',
          description: 'Account ID of the assignee',
        },
        {
          displayName: 'Description',
          name: 'description',
          type: 'string',
          typeOptions: {
            rows: 4,
          },
          default: '',
          description: 'The issue description',
        },
        {
          displayName: 'Labels',
          name: 'labels',
          type: 'string',
          default: '',
          description: 'Comma-separated list of labels',
        },
        {
          displayName: 'Parent Issue Key',
          name: 'parentIssueKey',
          type: 'string',
          default: '',
          description: 'Parent issue key for sub-tasks',
        },
        {
          displayName: 'Priority',
          name: 'priority',
          type: 'string',
          default: '',
          description: 'Priority ID',
        },
        {
          displayName: 'Reporter',
          name: 'reporter',
          type: 'string',
          default: '',
          description: 'Account ID of the reporter',
        },
      ],
    },

    // ============================================================================
    // UPDATE FIELDS
    // ============================================================================
    {
      displayName: 'Update Fields',
      name: 'updateFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['issue'],
          operation: ['update'],
        },
      },
      options: [
        {
          displayName: 'Assignee',
          name: 'assignee',
          type: 'string',
          default: '',
          description: 'Account ID of the assignee',
        },
        {
          displayName: 'Description',
          name: 'description',
          type: 'string',
          typeOptions: {
            rows: 4,
          },
          default: '',
          description: 'The issue description',
        },
        {
          displayName: 'Labels',
          name: 'labels',
          type: 'string',
          default: '',
          description: 'Comma-separated list of labels',
        },
        {
          displayName: 'Priority',
          name: 'priority',
          type: 'string',
          default: '',
          description: 'Priority ID',
        },
        {
          displayName: 'Status ID',
          name: 'statusId',
          type: 'string',
          default: '',
          description: 'Transition ID to change status',
        },
        {
          displayName: 'Summary',
          name: 'summary',
          type: 'string',
          default: '',
          description: 'The issue summary',
        },
      ],
    },

    // ============================================================================
    // RETURN ALL / LIMIT
    // ============================================================================
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      displayOptions: {
        show: {
          resource: ['issue', 'issueComment', 'issueAttachment'],
          operation: ['getAll'],
        },
      },
      default: false,
      description: 'Whether to return all results or only up to a given limit',
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      displayOptions: {
        show: {
          resource: ['issue', 'issueComment', 'issueAttachment'],
          operation: ['getAll'],
          returnAll: [false],
        },
      },
      typeOptions: {
        minValue: 1,
        maxValue: 100,
      },
      default: 50,
      description: 'Max number of results to return',
    },

    // ============================================================================
    // OPTIONS
    // ============================================================================
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          resource: ['issue'],
          operation: ['getAll'],
        },
      },
      options: [
        {
          displayName: 'JQL',
          name: 'jql',
          type: 'string',
          default: '',
          placeholder: 'project = PROJ AND status = Open',
          description: 'JQL query to filter issues',
        },
        {
          displayName: 'Fields',
          name: 'fields',
          type: 'string',
          default: '*navigable',
          description: 'Comma-separated list of fields to return',
        },
        {
          displayName: 'Expand',
          name: 'expand',
          type: 'string',
          default: '',
          description: 'Comma-separated list of fields to expand',
        },
      ],
    },
  ],
};

export default jiraNode;
