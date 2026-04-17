// lib/nodes/git/Git.node.ts
// Nodo Git - Control de repositorios Git locales

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// 🔥 Importar icono
const gitIcon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI5NyIgaGVpZ2h0PSI5NyI+PHBhdGggZmlsbD0iI0YwNTEzMyIgZD0iTTkyLjcxIDQ0LjQwOCA1Mi41OTEgNC4yOTFhNS45MiA1LjkyIDAgMCAwLTguMzY5IDBsLTguMzMgOC4zMzJMNDYuNDU5IDIzLjE5YTcuMDIgNy4wMiAwIDAgMSA3LjIyOSAxLjY4NSA3LjAzIDcuMDMgMCAwIDEgMS42NyA3LjI3NWwxMC4xODYgMTAuMTg1YTcuMDMgNy4wMyAwIDAgMSA3LjI3NSAxLjY3MSA3LjA0MyA3LjA0MyAwIDAgMS05Ljk2MSA5Ljk1OCA3LjA0IDcuMDQgMCAwIDEtMS41MzEtNy42NThsLTkuNS05LjQ5OXYyNC45OTdhNy4wNDIgNy4wNDIgMCAxIDEtOC4wOTYgMTEuMjkxIDcuMDQyIDcuMDQyIDAgMCAxIDIuMzA3LTExLjQ5NnYtMjUuMjNhNy4wNCA3LjA0IDAgMCAxLTMuODIzLTkuMjM1TDMxLjc5OCAxNi43MTUgNC4yODggNDQuMjIyYTUuOTIgNS45MiAwIDAgMCAwIDguMzcxbDQwLjEyMSA0MC4xMThhNS45MiA1LjkyIDAgMCAwIDguMzY5IDBMOTIuNzEgNTIuNzc5YTUuOTIgNS45MiAwIDAgMCAwLTguMzcxIi8+PC9zdmc+';

export const gitNode: INodeTypeDescription = {
  displayName: 'Git',
  name: 'n8n-nodes-base.git',
  icon: gitIcon,
  iconColor: '#F05032',
  group: ['transform'],
  version: [1, 1.1],
  defaultVersion: 1.1,
  subtitle: '={{$parameter["operation"]}}',
  description: 'Control git repositories',
  defaults: {
    name: 'Git',
  },

  credentials: [
    {
      name: 'gitPassword',
      displayName: 'Git Credentials (for private repos)',
      required: false,
      description: 'Only needed for private repositories. Uses the remote server credentials (GitHub, GitLab, etc.)',
      displayOptions: {
        show: {
          operation: ['clone', 'push', 'pull', 'fetch'],
        },
        hide: {
          authentication: ['none'],
        },
      },
    },
  ],

  inputs: ['main'],
  outputs: ['main'],

  codex: {
    categories: ['Development', 'Core Nodes'],
    subcategories: { Development: ['Helpers'] },
    alias: ['version control', 'repository', 'commit', 'push', 'pull', 'clone'],
  },

  properties: [
    // Authentication (solo para operaciones remotas)
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'options',
      options: [
        {
          name: 'None (Public Repo)',
          value: 'none',
          description: 'No authentication needed (public repositories)',
        },
        {
          name: 'Username & Password/Token',
          value: 'gitPassword',
          description: 'Use username and password or personal access token',
        },
      ],
      default: 'none',
      description: 'Authentication method for remote operations. Use your GitHub/GitLab/Bitbucket credentials.',
      displayOptions: {
        show: {
          operation: ['clone', 'push', 'pull', 'fetch'],
        },
      },
    },

    // Operation
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      default: 'log',
      options: [
        {
          name: 'Add',
          value: 'add',
          description: 'Add file(s) to staging',
          action: 'Add files to staging',
        },
        {
          name: 'Clone',
          value: 'clone',
          description: 'Clone a repository',
          action: 'Clone a repository',
        },
        {
          name: 'Commit',
          value: 'commit',
          description: 'Commit staged changes',
          action: 'Commit changes',
        },
        {
          name: 'Fetch',
          value: 'fetch',
          description: 'Fetch from remote',
          action: 'Fetch from remote',
        },
        {
          name: 'Log',
          value: 'log',
          description: 'Get commit history',
          action: 'Get commit history',
        },
        {
          name: 'Pull',
          value: 'pull',
          description: 'Pull from remote',
          action: 'Pull from remote',
        },
        {
          name: 'Push',
          value: 'push',
          description: 'Push to remote',
          action: 'Push to remote',
        },
        {
          name: 'Status',
          value: 'status',
          description: 'Get repository status',
          action: 'Get repository status',
        },
        {
          name: 'Switch Branch',
          value: 'switchBranch',
          description: 'Switch to another branch',
          action: 'Switch branch',
        },
        {
          name: 'Tag',
          value: 'tag',
          description: 'Create a new tag',
          action: 'Create a tag',
        },
      ],
    },

    // Repository Path (for most operations)
    {
      displayName: 'Repository Path',
      name: 'repositoryPath',
      type: 'string',
      default: '',
      required: true,
      placeholder: '/path/to/repository',
      description: 'Local path of the git repository',
      displayOptions: {
        hide: {
          operation: ['clone'],
        },
      },
    },

    // Clone To Path
    {
      displayName: 'Clone To Path',
      name: 'repositoryPath',
      type: 'string',
      default: '',
      required: true,
      placeholder: '/path/to/new/repository',
      description: 'Local path where the repository will be cloned',
      displayOptions: {
        show: {
          operation: ['clone'],
        },
      },
    },

    // Source Repository (for clone)
    {
      displayName: 'Source Repository URL',
      name: 'sourceRepository',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'https://github.com/user/repo.git',
      description: 'URL of the repository to clone',
      displayOptions: {
        show: {
          operation: ['clone'],
        },
      },
    },

    // Files to Add
    {
      displayName: 'Files to Add',
      name: 'pathsToAdd',
      type: 'string',
      default: '.',
      required: true,
      placeholder: '. or file1.txt,file2.txt',
      description: 'Files to add (comma-separated or "." for all)',
      displayOptions: {
        show: {
          operation: ['add'],
        },
      },
    },

    // Commit Message
    {
      displayName: 'Commit Message',
      name: 'message',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'feat: add new feature',
      description: 'The commit message',
      displayOptions: {
        show: {
          operation: ['commit'],
        },
      },
    },

    // Branch Name (for switch)
    {
      displayName: 'Branch Name',
      name: 'branchName',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'feature/new-feature',
      description: 'Name of the branch to switch to',
      displayOptions: {
        show: {
          operation: ['switchBranch'],
        },
      },
    },

    // Tag Name
    {
      displayName: 'Tag Name',
      name: 'name',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'v1.0.0',
      description: 'Name of the tag to create',
      displayOptions: {
        show: {
          operation: ['tag'],
        },
      },
    },

    // Options
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'Branch',
          name: 'branch',
          type: 'string',
          default: '',
          description: 'Branch to use',
        },
        {
          displayName: 'Create Branch if Not Exists',
          name: 'createBranch',
          type: 'boolean',
          default: true,
          description: 'Whether to create the branch if it does not exist',
        },
        {
          displayName: 'Force',
          name: 'force',
          type: 'boolean',
          default: false,
          description: 'Whether to force the operation',
        },
      ],
    },

    // Limit for log
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      description: 'Whether to return all results',
      displayOptions: {
        show: {
          operation: ['log'],
        },
      },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      description: 'Max number of commits to return',
      typeOptions: {
        minValue: 1,
        maxValue: 500,
      },
      displayOptions: {
        show: {
          operation: ['log'],
          returnAll: [false],
        },
      },
    },
  ],
};

export default gitNode;
