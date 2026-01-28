// lib/nodes/dropbox/Dropbox.node.ts
import type { INodeTypeDescription } from '@/lib/ai/tools/n8n/types';

export const dropboxNode: INodeTypeDescription = {
  displayName: 'Dropbox',
  name: 'n8n-nodes-base.dropbox',
  icon: 'file:dropbox.svg',
  group: ['input'],
  version: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Access data on Dropbox',
  defaults: {
    name: 'Dropbox',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'dropboxApi',
      required: true,
      displayOptions: {
        show: {
          authentication: ['accessToken'],
        },
      },
    },
    {
      name: 'dropboxOAuth2Api',
      required: true,
      displayOptions: {
        show: {
          authentication: ['oAuth2'],
        },
      },
    },
  ],
  properties: [
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'options',
      options: [
        {
          name: 'Access Token',
          value: 'accessToken',
        },
        {
          name: 'OAuth2',
          value: 'oAuth2',
        },
      ],
      default: 'accessToken',
      description: 'Means of authenticating with the service',
    },
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'File',
          value: 'file',
        },
        {
          name: 'Folder',
          value: 'folder',
        },
        {
          name: 'Search',
          value: 'search',
        },
      ],
      default: 'file',
    },
    // File Operations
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
          name: 'Copy',
          value: 'copy',
          description: 'Copy a file',
          action: 'Copy a file',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a file',
          action: 'Delete a file',
        },
        {
          name: 'Download',
          value: 'download',
          description: 'Download a file',
          action: 'Download a file',
        },
        {
          name: 'Move',
          value: 'move',
          description: 'Move a file',
          action: 'Move a file',
        },
        {
          name: 'Upload',
          value: 'upload',
          description: 'Upload a file',
          action: 'Upload a file',
        },
      ],
      default: 'upload',
    },
    // Folder Operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['folder'],
        },
      },
      options: [
        {
          name: 'Copy',
          value: 'copy',
          description: 'Copy a folder',
          action: 'Copy a folder',
        },
        {
          name: 'Create',
          value: 'create',
          description: 'Create a folder',
          action: 'Create a folder',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a folder',
          action: 'Delete a folder',
        },
        {
          name: 'List',
          value: 'list',
          description: 'Return the files and folders in a given folder',
          action: 'List a folder',
        },
        {
          name: 'Move',
          value: 'move',
          description: 'Move a folder',
          action: 'Move a folder',
        },
      ],
      default: 'create',
    },
    // Search Operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['search'],
        },
      },
      options: [
        {
          name: 'Query',
          value: 'query',
          action: 'Search files and folders',
        },
      ],
      default: 'query',
    },
    // File Path (multiple operations)
    {
      displayName: 'File Path',
      name: 'path',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['file'],
          operation: ['download', 'upload'],
        },
      },
      placeholder: '/invoices/2024/invoice_1.pdf',
      description: 'The file path. Has to contain the full path.',
    },
    // From Path (copy/move)
    {
      displayName: 'From Path',
      name: 'path',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          operation: ['copy', 'move'],
          resource: ['file', 'folder'],
        },
      },
      placeholder: '/invoices/original.txt',
      description: 'The path of file or folder to copy/move',
    },
    // To Path (copy/move)
    {
      displayName: 'To Path',
      name: 'toPath',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          operation: ['copy', 'move'],
          resource: ['file', 'folder'],
        },
      },
      placeholder: '/invoices/copy.txt',
      description: 'The destination path',
    },
    // Delete Path
    {
      displayName: 'Delete Path',
      name: 'path',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          operation: ['delete'],
          resource: ['file', 'folder'],
        },
      },
      placeholder: '/invoices/2019/invoice_1.pdf',
      description: 'The path to delete',
    },
    // Folder Path (list/create)
    {
      displayName: 'Folder',
      name: 'path',
      type: 'string',
      default: '',
      displayOptions: {
        show: {
          resource: ['folder'],
          operation: ['list', 'create'],
        },
      },
      placeholder: '/invoices/2024',
      description: 'The folder path',
    },
    // Search Query
    {
      displayName: 'Query',
      name: 'query',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          operation: ['query'],
          resource: ['search'],
        },
      },
      description: 'The string to search for',
    },
    // Binary Data
    {
      displayName: 'Binary File',
      name: 'binaryData',
      type: 'boolean',
      default: false,
      displayOptions: {
        show: {
          operation: ['upload'],
          resource: ['file'],
        },
      },
      description: 'Whether the data to upload should be taken from binary field',
    },
    // File Content
    {
      displayName: 'File Content',
      name: 'fileContent',
      type: 'string',
      default: '',
      displayOptions: {
        show: {
          operation: ['upload'],
          resource: ['file'],
          binaryData: [false],
        },
      },
      description: 'The text content of the file to upload',
    },
    // Binary Property Name
    {
      displayName: 'Input Binary Field',
      name: 'binaryPropertyName',
      type: 'string',
      default: 'data',
      required: true,
      displayOptions: {
        show: {
          operation: ['upload'],
          resource: ['file'],
          binaryData: [true],
        },
      },
      hint: 'The name of the input binary field containing the file',
    },
    // Return All
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      displayOptions: {
        show: {
          operation: ['list', 'query'],
          resource: ['folder', 'search'],
        },
      },
      default: false,
      description: 'Whether to return all results or only up to a given limit',
    },
    // Limit
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      typeOptions: {
        minValue: 1,
      },
      displayOptions: {
        show: {
          operation: ['list', 'query'],
          resource: ['folder', 'search'],
          returnAll: [false],
        },
      },
      default: 100,
      description: 'Max number of results to return',
    },
  ],
  codex: {
    categories: ['Data & Storage'],
    resources: {
      primaryDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.dropbox/' },
      ],
      credentialDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/credentials/dropbox/' },
      ],
    },
  },
};

export default dropboxNode;