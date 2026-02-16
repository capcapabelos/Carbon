// lib/nodes/azure/AzureStorage.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const azureStorageNode: INodeTypeDescription = {
  displayName: 'Azure Storage',
  name: 'n8n-nodes-base.azureStorage',
  icon: 'file:azureStorage.svg',
  group: ['transform'],
  version: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Interact with Azure Storage API',
  defaults: {
    name: 'Azure Storage',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'azureStorageOAuth2Api',
      required: true,
      displayOptions: {
        show: {
          authentication: ['oAuth2'],
        },
      },
    },
    {
      name: 'azureStorageSharedKeyApi',
      required: true,
      displayOptions: {
        show: {
          authentication: ['sharedKey'],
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
          name: 'OAuth2',
          value: 'oAuth2',
        },
        {
          name: 'Shared Key',
          value: 'sharedKey',
        },
      ],
      default: 'sharedKey',
    },
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Blob',
          value: 'blob',
        },
        {
          name: 'Container',
          value: 'container',
        },
      ],
      default: 'container',
    },
    // Container Operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['container'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Create a container',
          action: 'Create a container',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a container',
          action: 'Delete a container',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a container',
          action: 'Get a container',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many containers',
          action: 'Get many containers',
        },
      ],
      default: 'getAll',
    },
    // Blob Operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['blob'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Create a blob',
          action: 'Create a blob',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a blob',
          action: 'Delete a blob',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a blob',
          action: 'Get a blob',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many blobs',
          action: 'Get many blobs',
        },
      ],
      default: 'getAll',
    },
    // Container Name
    {
      displayName: 'Container Name',
      name: 'containerName',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['container'],
          operation: ['create', 'delete', 'get'],
        },
      },
      description: 'Name of the container',
    },
    // Container Name for Blob operations
    {
      displayName: 'Container Name',
      name: 'containerName',
      type: 'resourceLocator',
      default: { mode: 'list', value: '' },
      required: true,
      displayOptions: {
        show: {
          resource: ['blob'],
        },
      },
      modes: [
        {
          displayName: 'From List',
          name: 'list',
          type: 'list',
          typeOptions: {
            searchListMethod: 'getContainers',
            searchable: true,
          },
        },
        {
          displayName: 'By Name',
          name: 'name',
          type: 'string',
        },
      ],
      description: 'Container to operate on',
    },
    // Blob Name
    {
      displayName: 'Blob Name',
      name: 'blobName',
      type: 'resourceLocator',
      default: { mode: 'list', value: '' },
      required: true,
      displayOptions: {
        show: {
          resource: ['blob'],
          operation: ['delete', 'get'],
        },
      },
      modes: [
        {
          displayName: 'From List',
          name: 'list',
          type: 'list',
          typeOptions: {
            searchListMethod: 'getBlobs',
            searchable: true,
          },
        },
        {
          displayName: 'By Name',
          name: 'name',
          type: 'string',
        },
      ],
      description: 'Blob to operate on',
    },
    // Blob Name for Create
    {
      displayName: 'Blob Name',
      name: 'blobName',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['blob'],
          operation: ['create'],
        },
      },
      description: 'Name of the blob to create',
    },
    // Binary Data
    {
      displayName: 'Binary File',
      name: 'binaryData',
      type: 'boolean',
      default: true,
      displayOptions: {
        show: {
          resource: ['blob'],
          operation: ['create'],
        },
      },
      description: 'Whether the data to upload should be taken from binary field',
    },
    // Input Binary Field
    {
      displayName: 'Input Binary Field',
      name: 'binaryPropertyName',
      type: 'string',
      default: 'data',
      required: true,
      displayOptions: {
        show: {
          resource: ['blob'],
          operation: ['create'],
          binaryData: [true],
        },
      },
      description: 'Name of the binary property that contains the data to upload',
    },
    // Return All
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      displayOptions: {
        show: {
          operation: ['getAll'],
        },
      },
      description: 'Whether to return all results or only up to a given limit',
    },
    // Limit
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      typeOptions: {
        minValue: 1,
      },
      displayOptions: {
        show: {
          operation: ['getAll'],
          returnAll: [false],
        },
      },
      description: 'Max number of results to return',
    },
    // Additional Fields
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['container'],
          operation: ['create'],
        },
      },
      options: [
        {
          displayName: 'Access Level',
          name: 'accessLevel',
          type: 'options',
          options: [
            {
              name: 'Private',
              value: 'private',
            },
            {
              name: 'Blob',
              value: 'blob',
            },
            {
              name: 'Container',
              value: 'container',
            },
          ],
          default: 'private',
          description: 'Public access level of the container',
        },
      ],
    },
    // Options for Blob Get
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          resource: ['blob'],
          operation: ['get'],
        },
      },
      options: [
        {
          displayName: 'File Name',
          name: 'fileName',
          type: 'string',
          default: '',
          description: 'Name to set for the downloaded file',
        },
      ],
    },
  ],
  codex: {
    categories: ['Data & Storage'],
    subcategories: {
      'Data & Storage': ['Cloud Storage'],
    },
    alias: ['azure', 'blob', 'storage', 'microsoft', 'cloud'],
    resources: {
      primaryDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.azurestorage/' },
      ],
      credentialDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/credentials/microsoft/' },
      ],
    },
  },
};

export default azureStorageNode;