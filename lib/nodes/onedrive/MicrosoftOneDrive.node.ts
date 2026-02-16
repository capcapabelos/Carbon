// lib/nodes/onedrive/MicrosoftOneDrive.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const microsoftOneDriveNode: INodeTypeDescription = {
  displayName: 'Microsoft OneDrive',
  name: 'n8n-nodes-base.microsoftOneDrive',
  icon: 'file:oneDrive.svg',
  group: ['input'],
  version: [1, 1.1],
  defaultVersion: 1.1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Consume Microsoft OneDrive API',
  defaults: {
    name: 'Microsoft OneDrive',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'microsoftOneDriveOAuth2Api',
      required: true,
    },
  ],
  properties: [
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
      ],
      default: 'file',
    },
    // ==================== FILE OPERATIONS ====================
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
          name: 'Get',
          value: 'get',
          description: 'Get a file',
          action: 'Get a file',
        },
        {
          name: 'Rename',
          value: 'rename',
          description: 'Rename a file',
          action: 'Rename a file',
        },
        {
          name: 'Search',
          value: 'search',
          description: 'Search a file',
          action: 'Search a file',
        },
        {
          name: 'Share',
          value: 'share',
          description: 'Share a file',
          action: 'Share a file',
        },
        {
          name: 'Upload',
          value: 'upload',
          description: 'Upload a file up to 4MB in size',
          action: 'Upload a file',
        },
      ],
      default: 'upload',
    },
    // ==================== FOLDER OPERATIONS ====================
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
          name: 'Get Children',
          value: 'getChildren',
          description: 'Get items inside a folder',
          action: 'Get items in a folder',
        },
        {
          name: 'Rename',
          value: 'rename',
          description: 'Rename a folder',
          action: 'Rename a folder',
        },
        {
          name: 'Search',
          value: 'search',
          description: 'Search a folder',
          action: 'Search a folder',
        },
        {
          name: 'Share',
          value: 'share',
          description: 'Share a folder',
          action: 'Share a folder',
        },
      ],
      default: 'getChildren',
    },
    // ==================== FILE FIELDS ====================
    // File ID (Copy, Delete, Download, Get, Share)
    {
      displayName: 'File ID',
      name: 'fileId',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['file'],
          operation: ['copy', 'delete', 'download', 'get', 'share'],
        },
      },
      description: 'The ID of the file',
    },
    // Item ID (Rename - for both file and folder)
    {
      displayName: 'Item ID',
      name: 'itemId',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          operation: ['rename'],
        },
      },
      description: 'The ID of the item to rename',
    },
    // New Name (Rename)
    {
      displayName: 'New Name',
      name: 'newName',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          operation: ['rename'],
        },
      },
      description: 'The new name for the item',
    },
    // Put Output File in Field (Download)
    {
      displayName: 'Put Output File in Field',
      name: 'binaryPropertyName',
      type: 'string',
      required: true,
      default: 'data',
      displayOptions: {
        show: {
          resource: ['file'],
          operation: ['download'],
        },
      },
      hint: 'The name of the output binary field to put the file in',
    },
    // Query (Search - File)
    {
      displayName: 'Query',
      name: 'query',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['file'],
          operation: ['search'],
        },
      },
      description: 'The query text used to search for items. Values may be matched across several fields including filename, metadata, and file content.',
    },
    // Share Type (File)
    {
      displayName: 'Type',
      name: 'type',
      type: 'options',
      options: [
        { name: 'View', value: 'view' },
        { name: 'Edit', value: 'edit' },
        { name: 'Embed', value: 'embed' },
      ],
      required: true,
      default: 'view',
      displayOptions: {
        show: {
          resource: ['file'],
          operation: ['share'],
        },
      },
      description: 'The type of sharing link to create',
    },
    // Share Scope (File)
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'options',
      options: [
        { name: 'Anonymous', value: 'anonymous' },
        { name: 'Organization', value: 'organization' },
      ],
      required: true,
      default: 'anonymous',
      displayOptions: {
        show: {
          resource: ['file'],
          operation: ['share'],
        },
      },
      description: 'The scope of the sharing link',
    },
    // Upload Fields
    {
      displayName: 'File Name',
      name: 'fileName',
      type: 'string',
      default: '',
      displayOptions: {
        show: {
          resource: ['file'],
          operation: ['upload'],
        },
      },
      description: 'The name the file should be saved as',
    },
    {
      displayName: 'Parent ID',
      name: 'parentId',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['file'],
          operation: ['upload'],
        },
      },
      description: 'ID of the parent folder that will contain the file',
    },
    {
      displayName: 'Binary File',
      name: 'binaryData',
      type: 'boolean',
      default: false,
      required: true,
      displayOptions: {
        show: {
          resource: ['file'],
          operation: ['upload'],
        },
      },
      description: 'Whether the data to upload should be taken from binary field',
    },
    {
      displayName: 'File Content',
      name: 'fileContent',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['file'],
          operation: ['upload'],
          binaryData: [false],
        },
      },
      description: 'The text content of the file',
    },
    {
      displayName: 'Input Binary Field',
      name: 'binaryPropertyName',
      type: 'string',
      default: 'data',
      required: true,
      displayOptions: {
        show: {
          resource: ['file'],
          operation: ['upload'],
          binaryData: [true],
        },
      },
      hint: 'The name of the input binary field containing the file to be written',
    },
    // Copy Additional Fields
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['file'],
          operation: ['copy'],
        },
      },
      options: [
        {
          displayName: 'Name',
          name: 'name',
          type: 'string',
          default: '',
          description: 'The new name for the copy. If this isn\'t provided, the same name will be used as the original.',
        },
      ],
    },
    // Parent Reference (Copy)
    {
      displayName: 'Parent Reference',
      name: 'parentReference',
      type: 'collection',
      placeholder: 'Add Parent Reference',
      description: 'Reference to the parent item the copy will be created in',
      default: {},
      displayOptions: {
        show: {
          resource: ['file'],
          operation: ['copy'],
        },
      },
      options: [
        {
          displayName: 'Drive ID',
          name: 'driveId',
          type: 'string',
          default: '',
          description: 'Identifier of the drive instance that contains the item',
        },
        {
          displayName: 'Drive Type',
          name: 'driveType',
          type: 'string',
          default: '',
          description: 'Identifies the type of drive',
        },
        {
          displayName: 'ID',
          name: 'id',
          type: 'string',
          default: '',
          description: 'Identifier of the item in the drive',
        },
        {
          displayName: 'List ID',
          name: 'listId',
          type: 'string',
          default: '',
          description: 'Identifier of the list',
        },
        {
          displayName: 'Name',
          name: 'name',
          type: 'string',
          default: '',
          description: 'The name of the item being referenced',
        },
        {
          displayName: 'Path',
          name: 'path',
          type: 'string',
          default: '',
          description: 'Path that can be used to navigate to the item',
        },
        {
          displayName: 'Share ID',
          name: 'shareId',
          type: 'string',
          default: '',
          description: 'Identifier for a shared resource that can be accessed via the Shares API',
        },
        {
          displayName: 'Site ID',
          name: 'siteId',
          type: 'string',
          default: '',
          description: 'Identifier of the site',
        },
      ],
    },
    // ==================== FOLDER FIELDS ====================
    // Folder Name (Create)
    {
      displayName: 'Name',
      name: 'name',
      type: 'string',
      required: true,
      placeholder: '/Pictures/2021',
      default: '',
      displayOptions: {
        show: {
          resource: ['folder'],
          operation: ['create'],
        },
      },
      description: 'The name or path of the folder',
    },
    // Folder Create Options
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['folder'],
          operation: ['create'],
        },
      },
      options: [
        {
          displayName: 'Parent Folder ID',
          name: 'parentFolderId',
          type: 'string',
          default: '',
          description: 'ID of the folder you want to create the new folder in',
        },
      ],
    },
    // Folder ID (Delete, GetChildren, Share)
    {
      displayName: 'Folder ID',
      name: 'folderId',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['folder'],
          operation: ['delete', 'getChildren', 'share'],
        },
      },
      description: 'The ID of the folder',
    },
    // Query (Search - Folder)
    {
      displayName: 'Query',
      name: 'query',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['folder'],
          operation: ['search'],
        },
      },
      description: 'The query text used to search for items. Values may be matched across several fields including filename, metadata, and file content.',
    },
    // Share Type (Folder)
    {
      displayName: 'Type',
      name: 'type',
      type: 'options',
      options: [
        { name: 'View', value: 'view' },
        { name: 'Edit', value: 'edit' },
        { name: 'Embed', value: 'embed' },
      ],
      required: true,
      default: 'view',
      displayOptions: {
        show: {
          resource: ['folder'],
          operation: ['share'],
        },
      },
      description: 'The type of sharing link to create',
    },
    // Share Scope (Folder)
    {
      displayName: 'Scope',
      name: 'scope',
      type: 'options',
      options: [
        { name: 'Anonymous', value: 'anonymous' },
        { name: 'Organization', value: 'organization' },
      ],
      required: true,
      default: 'anonymous',
      displayOptions: {
        show: {
          resource: ['folder'],
          operation: ['share'],
        },
      },
      description: 'The scope of the sharing link',
    },
  ],
  codex: {
    categories: ['Data & Storage'],
    subcategories: {
      'Data & Storage': ['Cloud Storage'],
    },
    alias: ['onedrive', 'microsoft', 'drive', 'cloud', 'storage', 'file'],
    resources: {
      primaryDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.microsoftonedrive/' },
      ],
      credentialDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/credentials/microsoft/' },
      ],
    },
  },
};

export default microsoftOneDriveNode;