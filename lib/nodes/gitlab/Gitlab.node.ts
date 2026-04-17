// lib/nodes/gitlab/Gitlab.node.ts
// Nodo GitLab - Interactuar con GitLab API

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// 🔥 Importar icono
const gitlabIcon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI2MCIgaGVpZ2h0PSI2MCI+PGcgZmlsbD0ibm9uZSIgZmlsbC1ydWxlPSJldmVub2RkIiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPjxwYXRoIGZpbGw9IiNFMjQzMjkiIGQ9Im0zMC41IDU2Ljk2NyAxMC44NjMtMzMuMjAzSDE5LjYzN3oiLz48cGF0aCBmaWxsPSIjRkM2RDI2IiBkPSJNMzAuNSA1Ni45NjcgMTkuNjM3IDIzLjc2NEg0LjQxeiIvPjxwYXRoIGZpbGw9IiNGQ0EzMjYiIGQ9Ik00LjQxIDIzLjc2NCAxLjExIDMzLjg2Yy0uMy45Mi4wMyAxLjkyOC44MTcgMi40OTZMMzAuNSA1Ni45Njd6Ii8+PHBhdGggZmlsbD0iI0UyNDMyOSIgZD0iTTQuNDEgMjMuNzY0aDE1LjIyNkwxMy4wOTMgMy43ODFjLS4zMzYtMS4wMjktMS44MDItMS4wMjktMi4xMzkgMHoiLz48cGF0aCBmaWxsPSIjRkM2RDI2IiBkPSJtMzAuNSA1Ni45NjcgMTAuODYzLTMzLjIwM0g1Ni41OXoiLz48cGF0aCBmaWxsPSIjRkNBMzI2IiBkPSJtNTYuNTkgMjMuNzY0IDMuMyAxMC4wODZhMi4yMiAyLjIyIDAgMCAxLS44MTcgMi40OTdMMzAuNSA1Ni45Njd6Ii8+PHBhdGggZmlsbD0iI0UyNDMyOSIgZD0iTTU2LjU5IDIzLjc2NEg0MS4zNjJsNi41NDQtMTkuOTkyYy4zMzYtMS4wMyAxLjgwMi0xLjAzIDIuMTM5IDBsNi41NDMgMTkuOTkyeiIvPjwvZz48L3N2Zz4=';

export const gitlabNode: INodeTypeDescription = {
  displayName: 'GitLab',
  name: 'n8n-nodes-base.gitlab',
  icon: gitlabIcon,
  iconColor: '#FC6D26',
  group: ['input'],
  version: [1],
  defaultVersion: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Consume GitLab API',
  defaults: {
    name: 'GitLab',
  },

  credentials: [
    {
      name: 'gitlabApi',
      displayName: 'GitLab API',
      required: true,
      displayOptions: {
        show: {
          authentication: ['accessToken'],
        },
      },
    },
    {
      name: 'gitlabOAuth2Api',
      displayName: 'GitLab OAuth2',
      required: true,
      displayOptions: {
        show: {
          authentication: ['oAuth2'],
        },
      },
    },
  ],

  inputs: ['main'],
  outputs: ['main'],

  codex: {
    categories: ['Development'],
    alias: ['git', 'repository', 'issue', 'merge request', 'mr', 'ci', 'cd'],
  },

  properties: [
    // Authentication
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'options',
      options: [
        {
          name: 'Access Token',
          value: 'accessToken',
          description: 'Use a personal access token',
        },
        {
          name: 'OAuth2',
          value: 'oAuth2',
          description: 'Use OAuth2 authentication',
        },
      ],
      default: 'accessToken',
    },

    // Resource
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'File',
          value: 'file',
          description: 'Manage repository files',
        },
        {
          name: 'Issue',
          value: 'issue',
          description: 'Manage issues',
        },
        {
          name: 'Release',
          value: 'release',
          description: 'Manage releases',
        },
        {
          name: 'Repository',
          value: 'repository',
          description: 'Manage repositories',
        },
        {
          name: 'User',
          value: 'user',
          description: 'Manage users',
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
          name: 'Create Comment',
          value: 'createComment',
          description: 'Add a comment to an issue',
          action: 'Create a comment',
        },
        {
          name: 'Edit',
          value: 'edit',
          description: 'Edit an existing issue',
          action: 'Edit an issue',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a specific issue',
          action: 'Get an issue',
        },
        {
          name: 'Lock',
          value: 'lock',
          description: 'Lock an issue',
          action: 'Lock an issue',
        },
      ],
      default: 'create',
    },

    // ============================================================================
    // FILE OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['file'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Create a new file',
          action: 'Create a file',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a file',
          action: 'Delete a file',
        },
        {
          name: 'Edit',
          value: 'edit',
          description: 'Edit a file',
          action: 'Edit a file',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a file',
          action: 'Get a file',
        },
        {
          name: 'List',
          value: 'list',
          description: 'List files in a folder',
          action: 'List files',
        },
      ],
      default: 'create',
    },

    // ============================================================================
    // REPOSITORY OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['repository'],
        },
      },
      options: [
        {
          name: 'Get',
          value: 'get',
          description: 'Get repository info',
          action: 'Get repository',
        },
        {
          name: 'Get Issues',
          value: 'getIssues',
          description: 'Get repository issues',
          action: 'Get issues',
        },
      ],
      default: 'get',
    },

    // ============================================================================
    // RELEASE OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['release'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Create a release',
          action: 'Create a release',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a release',
          action: 'Delete a release',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a release',
          action: 'Get a release',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get multiple releases',
          action: 'Get many releases',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update a release',
          action: 'Update a release',
        },
      ],
      default: 'create',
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
          name: 'Get Repositories',
          value: 'getRepositories',
          description: "Get user's projects",
          action: 'Get repositories',
        },
      ],
      default: 'getRepositories',
    },

    // ============================================================================
    // COMMON FIELDS
    // ============================================================================

    // Project Owner (namespace)
    {
      displayName: 'Project Owner',
      name: 'owner',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. my-group or username',
      description: 'Owner of the project (user, group, or namespace)',
      displayOptions: {
        hide: {
          resource: ['user'],
        },
      },
    },

    // Project Name
    {
      displayName: 'Project Name',
      name: 'repository',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. my-project',
      description: 'Name of the project',
      displayOptions: {
        hide: {
          resource: ['user'],
        },
      },
    },

    // ============================================================================
    // ISSUE FIELDS
    // ============================================================================

    // Issue Title
    {
      displayName: 'Title',
      name: 'title',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'Bug: Something is broken',
      description: 'Title of the issue',
      displayOptions: {
        show: {
          resource: ['issue'],
          operation: ['create'],
        },
      },
    },

    // Issue Body (description in GitLab)
    {
      displayName: 'Description',
      name: 'body',
      type: 'string',
      typeOptions: {
        rows: 5,
      },
      default: '',
      placeholder: 'Describe the issue...',
      description: 'Description of the issue',
      displayOptions: {
        show: {
          resource: ['issue'],
          operation: ['create', 'createComment'],
        },
      },
    },

    // Issue Number (IID in GitLab)
    {
      displayName: 'Issue Number',
      name: 'issueNumber',
      type: 'number',
      default: 0,
      required: true,
      placeholder: '123',
      description: 'The issue IID (internal ID)',
      displayOptions: {
        show: {
          resource: ['issue'],
          operation: ['get', 'edit', 'lock', 'createComment'],
        },
      },
    },

    // Due Date
    {
      displayName: 'Due Date',
      name: 'due_date',
      type: 'dateTime',
      default: '',
      description: 'Due date for the issue',
      displayOptions: {
        show: {
          resource: ['issue'],
          operation: ['create'],
        },
      },
    },

    // ============================================================================
    // FILE FIELDS
    // ============================================================================

    // File Path
    {
      displayName: 'File Path',
      name: 'filePath',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'docs/README.md',
      description: 'Path to the file in the repository',
      displayOptions: {
        show: {
          resource: ['file'],
        },
      },
    },

    // File Content
    {
      displayName: 'File Content',
      name: 'fileContent',
      type: 'string',
      typeOptions: {
        rows: 5,
      },
      default: '',
      placeholder: '# My File\n\nContent here...',
      description: 'Content of the file',
      displayOptions: {
        show: {
          resource: ['file'],
          operation: ['create', 'edit'],
        },
      },
    },

    // Commit Message
    {
      displayName: 'Commit Message',
      name: 'commitMessage',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'docs: update README',
      description: 'Commit message for the file change',
      displayOptions: {
        show: {
          resource: ['file'],
          operation: ['create', 'edit', 'delete'],
        },
      },
    },

    // Branch
    {
      displayName: 'Branch',
      name: 'branch',
      type: 'string',
      default: 'main',
      required: true,
      placeholder: 'main',
      description: 'Branch to commit to',
      displayOptions: {
        show: {
          resource: ['file'],
          operation: ['create', 'edit', 'delete'],
        },
      },
    },

    // ============================================================================
    // RELEASE FIELDS
    // ============================================================================

    // Tag Name
    {
      displayName: 'Tag',
      name: 'releaseTag',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'v1.0.0',
      description: 'Tag name for the release',
      displayOptions: {
        show: {
          resource: ['release'],
          operation: ['create'],
        },
      },
    },

    // Project ID (for release operations)
    {
      displayName: 'Project ID',
      name: 'projectId',
      type: 'string',
      default: '',
      required: true,
      placeholder: '12345 or namespace/project',
      description: 'Project ID or URL-encoded path',
      displayOptions: {
        show: {
          resource: ['release'],
          operation: ['get', 'delete', 'getAll', 'update'],
        },
      },
    },

    // Tag Name for get/delete
    {
      displayName: 'Tag Name',
      name: 'tag_name',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'v1.0.0',
      description: 'Tag name of the release',
      displayOptions: {
        show: {
          resource: ['release'],
          operation: ['get', 'delete', 'update'],
        },
      },
    },

    // ============================================================================
    // PAGINATION
    // ============================================================================
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      description: 'Whether to return all results',
      displayOptions: {
        show: {
          operation: ['getIssues', 'getAll', 'list', 'getRepositories'],
        },
      },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 20,
      description: 'Max number of results to return',
      typeOptions: {
        minValue: 1,
        maxValue: 100,
      },
      displayOptions: {
        show: {
          operation: ['getIssues', 'getAll', 'list', 'getRepositories'],
          returnAll: [false],
        },
      },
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
          resource: ['release'],
          operation: ['create', 'update'],
        },
      },
      options: [
        {
          displayName: 'Name',
          name: 'name',
          type: 'string',
          default: '',
          description: 'Name of the release',
        },
        {
          displayName: 'Description',
          name: 'description',
          type: 'string',
          typeOptions: { rows: 3 },
          default: '',
          description: 'Description of the release (supports Markdown)',
        },
        {
          displayName: 'Ref',
          name: 'ref',
          type: 'string',
          default: '',
          description: 'If tag does not exist, create from this ref (commit SHA, branch, tag)',
        },
      ],
    },

    // Filters for Issues
    {
      displayName: 'Filters',
      name: 'filters',
      type: 'collection',
      placeholder: 'Add Filter',
      default: {},
      displayOptions: {
        show: {
          resource: ['repository'],
          operation: ['getIssues'],
        },
      },
      options: [
        {
          displayName: 'State',
          name: 'state',
          type: 'options',
          options: [
            { name: 'All', value: '' },
            { name: 'Open', value: 'opened' },
            { name: 'Closed', value: 'closed' },
          ],
          default: 'opened',
        },
        {
          displayName: 'Sort',
          name: 'order_by',
          type: 'options',
          options: [
            { name: 'Created At', value: 'created_at' },
            { name: 'Updated At', value: 'updated_at' },
            { name: 'Priority', value: 'priority' },
          ],
          default: 'created_at',
        },
        {
          displayName: 'Direction',
          name: 'sort',
          type: 'options',
          options: [
            { name: 'Ascending', value: 'asc' },
            { name: 'Descending', value: 'desc' },
          ],
          default: 'desc',
        },
        {
          displayName: 'Labels',
          name: 'labels',
          type: 'string',
          default: '',
          description: 'Filter by labels (comma-separated)',
        },
        {
          displayName: 'Search',
          name: 'search',
          type: 'string',
          default: '',
          description: 'Search in title and description',
        },
      ],
    },

    // Edit Fields for Issue
    {
      displayName: 'Edit Fields',
      name: 'editFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['issue'],
          operation: ['edit'],
        },
      },
      options: [
        {
          displayName: 'Title',
          name: 'title',
          type: 'string',
          default: '',
        },
        {
          displayName: 'Description',
          name: 'description',
          type: 'string',
          typeOptions: { rows: 3 },
          default: '',
        },
        {
          displayName: 'State',
          name: 'state',
          type: 'options',
          options: [
            { name: 'Open', value: 'open' },
            { name: 'Closed', value: 'closed' },
          ],
          default: 'open',
        },
        {
          displayName: 'Labels',
          name: 'labels',
          type: 'string',
          default: '',
          description: 'Comma-separated list of labels',
        },
        {
          displayName: 'Due Date',
          name: 'due_date',
          type: 'dateTime',
          default: '',
        },
      ],
    },
  ],
};

export default gitlabNode;
