// lib/nodes/github/Github.node.ts
// Nodo GitHub - Interactuar con GitHub API

import type { INodeTypeDescription } from '@/lib/ai/tools/n8n/types';

// 🔥 Importar icono
import githubIcon from './github.svg';

export const githubNode: INodeTypeDescription = {
  displayName: 'GitHub',
  name: 'n8n-nodes-base.github',
  icon: githubIcon,
  iconColor: '#24292E',
  group: ['input'],
  version: [1, 1.1],
  defaultVersion: 1.1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Consume GitHub API',
  defaults: {
    name: 'GitHub',
  },

  credentials: [
    {
      name: 'githubApi',
      displayName: 'GitHub API',
      required: true,
      displayOptions: {
        show: {
          authentication: ['accessToken'],
        },
      },
    },
    {
      name: 'githubOAuth2Api',
      displayName: 'GitHub OAuth2',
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
    alias: ['git', 'repository', 'issue', 'pr', 'pull request', 'code'],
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
          name: 'Repository',
          value: 'repository',
          description: 'Manage repositories',
        },
        {
          name: 'Release',
          value: 'release',
          description: 'Manage releases',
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
        {
          name: 'Get Pull Requests',
          value: 'getPullRequests',
          description: 'Get repository pull requests',
          action: 'Get pull requests',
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
          description: "Get user's repositories",
          action: 'Get repositories',
        },
        {
          name: 'Get Issues',
          value: 'getUserIssues',
          description: "Get user's assigned issues",
          action: 'Get user issues',
        },
      ],
      default: 'getRepositories',
    },

    // ============================================================================
    // COMMON FIELDS
    // ============================================================================

    // Repository Owner
    {
      displayName: 'Repository Owner',
      name: 'owner',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. n8n-io',
      description: 'Owner of the repository (user or organization)',
      displayOptions: {
        hide: {
          operation: ['getUserIssues', 'getRepositories'],
        },
      },
    },

    // Repository Name
    {
      displayName: 'Repository Name',
      name: 'repository',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. n8n',
      description: 'Name of the repository',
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

    // Issue Body
    {
      displayName: 'Body',
      name: 'body',
      type: 'string',
      typeOptions: {
        rows: 5,
      },
      default: '',
      placeholder: 'Describe the issue...',
      description: 'Body content of the issue',
      displayOptions: {
        show: {
          resource: ['issue'],
          operation: ['create', 'createComment'],
        },
      },
    },

    // Issue Number
    {
      displayName: 'Issue Number',
      name: 'issueNumber',
      type: 'number',
      default: 0,
      required: true,
      placeholder: '123',
      description: 'The issue number',
      displayOptions: {
        show: {
          resource: ['issue'],
          operation: ['get', 'edit', 'lock', 'createComment'],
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

    // Release ID
    {
      displayName: 'Release ID',
      name: 'release_id',
      type: 'string',
      default: '',
      required: true,
      placeholder: '12345678',
      description: 'ID of the release',
      displayOptions: {
        show: {
          resource: ['release'],
          operation: ['get', 'delete'],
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
          operation: ['getIssues', 'getPullRequests', 'getAll', 'getRepositories', 'getUserIssues', 'list'],
        },
      },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      description: 'Max number of results to return',
      typeOptions: {
        minValue: 1,
        maxValue: 100,
      },
      displayOptions: {
        show: {
          operation: ['getIssues', 'getPullRequests', 'getAll', 'getRepositories', 'getUserIssues', 'list'],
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
          resource: ['issue', 'release'],
          operation: ['create'],
        },
      },
      options: [
        {
          displayName: 'Labels',
          name: 'labels',
          type: 'string',
          default: '',
          placeholder: 'bug, enhancement',
          description: 'Comma-separated list of labels',
        },
        {
          displayName: 'Assignees',
          name: 'assignees',
          type: 'string',
          default: '',
          placeholder: 'user1, user2',
          description: 'Comma-separated list of assignees',
        },
        {
          displayName: 'Name',
          name: 'name',
          type: 'string',
          default: '',
          description: 'Name of the release',
        },
        {
          displayName: 'Body',
          name: 'body',
          type: 'string',
          typeOptions: { rows: 3 },
          default: '',
          description: 'Description of the release',
        },
        {
          displayName: 'Draft',
          name: 'draft',
          type: 'boolean',
          default: false,
          description: 'Whether this is a draft release',
        },
        {
          displayName: 'Prerelease',
          name: 'prerelease',
          type: 'boolean',
          default: false,
          description: 'Whether this is a prerelease',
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
          operation: ['getIssues', 'getPullRequests'],
        },
      },
      options: [
        {
          displayName: 'State',
          name: 'state',
          type: 'options',
          options: [
            { name: 'All', value: 'all' },
            { name: 'Open', value: 'open' },
            { name: 'Closed', value: 'closed' },
          ],
          default: 'open',
        },
        {
          displayName: 'Sort',
          name: 'sort',
          type: 'options',
          options: [
            { name: 'Created', value: 'created' },
            { name: 'Updated', value: 'updated' },
            { name: 'Comments', value: 'comments' },
          ],
          default: 'created',
        },
        {
          displayName: 'Direction',
          name: 'direction',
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
      ],
    },
  ],
};

export default githubNode;