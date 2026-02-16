// lib/nodes/box/Box.node.ts
// Definición completa del nodo Box para n8n
// v1.0: Gestión de archivos y carpetas en Box
// Integra FileDescription + FolderDescription inline

import type { INodeTypeDescription } from '@/lib/canvas/types/index';



/**
 * Box Node - Gestiona archivos y carpetas en Box
 * Soporta: OAuth2
 */
export const boxNode: INodeTypeDescription = {
  displayName: 'Box',
  name: 'n8n-nodes-base.box',
  icon: 'file:box.png',
  iconColor: '#0061D5',
  group: ['input'],
  version: [1],
  defaultVersion: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Consume Box API',
  defaults: {
    name: 'Box',
  },

  // Credentials
  credentials: [
    {
      name: 'boxOAuth2Api',
      displayName: 'Box OAuth2',
      required: true,
    },
  ],

  inputs: ['main'],
  outputs: ['main'],

  codex: {
    categories: ['Data & Storage'],
    alias: ['file', 'folder', 'cloud', 'storage', 'drive'],
  },

  // ============================================================================
  // PROPERTIES
  // ============================================================================
  properties: [
    // ---------- Resource ----------
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'File',
          value: 'file',
          description: 'Manage files in Box',
        },
        {
          name: 'Folder',
          value: 'folder',
          description: 'Manage folders in Box',
        },
      ],
      default: 'file',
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
          name: 'Search',
          value: 'search',
          description: 'Search files',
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
          description: 'Upload a file',
          action: 'Upload a file',
        },
      ],
      default: 'upload',
    },

    // ============================================================================
    // FOLDER OPERATIONS
    // ============================================================================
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
          name: 'Get',
          value: 'get',
          description: 'Get a folder',
          action: 'Get a folder',
        },
        {
          name: 'Search',
          value: 'search',
          description: 'Search folders',
          action: 'Search a folder',
        },
        {
          name: 'Share',
          value: 'share',
          description: 'Share a folder',
          action: 'Share a folder',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update a folder',
          action: 'Update a folder',
        },
      ],
      default: 'create',
    },

    // ============================================================================
    // FILE FIELDS
    // ============================================================================

    // ---- file:copy ----
    {
      displayName: 'File ID',
      name: 'fileId',
      type: 'string',
      required: true,
      default: '',
      placeholder: 'e.g. 123456789',
      description: 'The ID of the file to copy',
      displayOptions: {
        show: {
          operation: ['copy'],
          resource: ['file'],
        },
      },
    },
    {
      displayName: 'Parent ID',
      name: 'parentId',
      type: 'string',
      default: '',
      placeholder: 'e.g. 0 (root)',
      description: 'The ID of the folder to copy the file to. If not defined, copies to root folder.',
      displayOptions: {
        show: {
          operation: ['copy'],
          resource: ['file'],
        },
      },
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          operation: ['copy'],
          resource: ['file'],
        },
      },
      options: [
        {
          displayName: 'Fields',
          name: 'fields',
          type: 'string',
          default: '',
          description: 'Comma-separated list of attributes to include in the response',
        },
        {
          displayName: 'Name',
          name: 'name',
          type: 'string',
          default: '',
          description: 'An optional new name for the copied file',
        },
        {
          displayName: 'Version',
          name: 'version',
          type: 'string',
          default: '',
          description: 'An optional ID of the specific file version to copy',
        },
      ],
    },

    // ---- file:delete ----
    {
      displayName: 'File ID',
      name: 'fileId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. 123456789',
      description: 'The ID of the file to delete',
      displayOptions: {
        show: {
          operation: ['delete'],
          resource: ['file'],
        },
      },
    },

    // ---- file:download ----
    {
      displayName: 'File ID',
      name: 'fileId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. 123456789',
      description: 'The ID of the file to download',
      displayOptions: {
        show: {
          operation: ['download'],
          resource: ['file'],
        },
      },
    },
    {
      displayName: 'Put Output File in Field',
      name: 'binaryPropertyName',
      type: 'string',
      required: true,
      default: 'data',
      description: 'The name of the output binary field to put the file in',
      displayOptions: {
        show: {
          operation: ['download'],
          resource: ['file'],
        },
      },
    },

    // ---- file:get ----
    {
      displayName: 'File ID',
      name: 'fileId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. 123456789',
      description: 'The ID of the file',
      displayOptions: {
        show: {
          operation: ['get'],
          resource: ['file'],
        },
      },
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          operation: ['get'],
          resource: ['file'],
        },
      },
      options: [
        {
          displayName: 'Fields',
          name: 'fields',
          type: 'string',
          default: '',
          description: 'Comma-separated list of attributes to include in the response',
        },
      ],
    },

    // ---- file:search ----
    {
      displayName: 'Query',
      name: 'query',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. report.pdf',
      description: 'The string to search for. Matched against item names, descriptions, and text content.',
      displayOptions: {
        show: {
          operation: ['search'],
          resource: ['file'],
        },
      },
    },
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      description: 'Whether to return all results or only up to a given limit',
      displayOptions: {
        show: {
          operation: ['search'],
          resource: ['file'],
        },
      },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 100,
      description: 'Max number of results to return',
      typeOptions: {
        minValue: 1,
        maxValue: 500,
      },
      displayOptions: {
        show: {
          operation: ['search'],
          resource: ['file'],
          returnAll: [false],
        },
      },
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          operation: ['search'],
          resource: ['file'],
        },
      },
      options: [
        {
          displayName: 'Content Types',
          name: 'content_types',
          type: 'string',
          default: '',
          description: 'Comma-separated list of Box recognized content types',
        },
        {
          displayName: 'Direction',
          name: 'direction',
          type: 'options',
          options: [
            { name: 'ASC', value: 'ASC' },
            { name: 'DESC', value: 'DESC' },
          ],
          default: 'DESC',
          description: 'Direction in which search results are ordered',
        },
        {
          displayName: 'Fields',
          name: 'fields',
          type: 'string',
          default: '',
          description: 'Comma-separated list of attributes to include in the response',
        },
        {
          displayName: 'File Extensions',
          name: 'file_extensions',
          type: 'string',
          default: '',
          placeholder: 'pdf,png,gif',
          description: 'Comma-separated list of file extensions to filter by',
        },
        {
          displayName: 'Folder IDs',
          name: 'ancestor_folder_ids',
          type: 'string',
          default: '',
          description: 'Comma-separated list of folder IDs to limit search scope',
        },
        {
          displayName: 'Scope',
          name: 'scope',
          type: 'options',
          options: [
            { name: 'User Content', value: 'user_content' },
            { name: 'Enterprise Content', value: 'enterprise_content' },
          ],
          default: 'user_content',
          description: 'Limits search results to a user scope',
        },
        {
          displayName: 'Sort',
          name: 'sort',
          type: 'options',
          options: [
            { name: 'Relevance', value: 'relevance' },
            { name: 'Modified At', value: 'modified_at' },
          ],
          default: 'relevance',
        },
        {
          displayName: 'Trash Content',
          name: 'trash_content',
          type: 'options',
          options: [
            { name: 'Non Trashed Only', value: 'non_trashed_only' },
            { name: 'Trashed Only', value: 'trashed_only' },
          ],
          default: 'non_trashed_only',
          description: 'Controls if search results include the trash',
        },
      ],
    },

    // ---- file:share ----
    {
      displayName: 'File ID',
      name: 'fileId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. 123456789',
      description: 'The ID of the file to share',
      displayOptions: {
        show: {
          operation: ['share'],
          resource: ['file'],
        },
      },
    },
    {
      displayName: 'Accessible By',
      name: 'accessibleBy',
      type: 'options',
      options: [
        { name: 'Group', value: 'group' },
        { name: 'User', value: 'user' },
      ],
      default: 'user',
      description: 'The type of object the file will be shared with',
      displayOptions: {
        show: {
          operation: ['share'],
          resource: ['file'],
        },
      },
    },
    {
      displayName: 'Use Email',
      name: 'useEmail',
      type: 'boolean',
      default: true,
      description: 'Whether to identify the user by email or ID',
      displayOptions: {
        show: {
          operation: ['share'],
          resource: ['file'],
          accessibleBy: ['user'],
        },
      },
    },
    {
      displayName: 'Email',
      name: 'email',
      type: 'string',
      default: '',
      placeholder: 'name@email.com',
      description: "The user's email address to share the file with",
      displayOptions: {
        show: {
          operation: ['share'],
          resource: ['file'],
          useEmail: [true],
          accessibleBy: ['user'],
        },
      },
    },
    {
      displayName: 'User ID',
      name: 'userId',
      type: 'string',
      default: '',
      placeholder: 'e.g. 123456789',
      description: "The user's ID to share the file with",
      displayOptions: {
        show: {
          operation: ['share'],
          resource: ['file'],
          useEmail: [false],
          accessibleBy: ['user'],
        },
      },
    },
    {
      displayName: 'Group ID',
      name: 'groupId',
      type: 'string',
      default: '',
      placeholder: 'e.g. 123456789',
      description: "The group's ID to share the file with",
      displayOptions: {
        show: {
          operation: ['share'],
          resource: ['file'],
          accessibleBy: ['group'],
        },
      },
    },
    {
      displayName: 'Role',
      name: 'role',
      type: 'options',
      options: [
        { name: 'Co-Owner', value: 'coOwner', description: 'Full functional read/write access' },
        { name: 'Editor', value: 'editor', description: 'Full read/write access' },
        { name: 'Previewer', value: 'previewer', description: 'Limited read access' },
        { name: 'Previewer Uploader', value: 'previewerUploader', description: 'Previewer + Uploader' },
        { name: 'Uploader', value: 'uploader', description: 'Limited write access' },
        { name: 'Viewer', value: 'viewer', description: 'Read access' },
        { name: 'Viewer Uploader', value: 'viewerUploader', description: 'Viewer + Uploader' },
      ],
      default: 'editor',
      description: 'The level of access granted',
      displayOptions: {
        show: {
          operation: ['share'],
          resource: ['file'],
        },
      },
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          operation: ['share'],
          resource: ['file'],
        },
      },
      options: [
        {
          displayName: 'Can View Path',
          name: 'can_view_path',
          type: 'boolean',
          default: false,
          description: 'Whether invited users can see the entire parent path to the folder',
        },
        {
          displayName: 'Expires At',
          name: 'expires_at',
          type: 'dateTime',
          default: '',
          description: 'Expiration date for the collaboration',
        },
        {
          displayName: 'Fields',
          name: 'fields',
          type: 'string',
          default: '',
          description: 'Comma-separated list of attributes to include in the response',
        },
        {
          displayName: 'Notify',
          name: 'notify',
          type: 'boolean',
          default: false,
          description: 'Whether users should receive email notification',
        },
      ],
    },

    // ---- file:upload ----
    {
      displayName: 'File Name',
      name: 'fileName',
      type: 'string',
      default: '',
      placeholder: 'photo.png',
      description: 'The name the file should be saved as',
      displayOptions: {
        show: {
          operation: ['upload'],
          resource: ['file'],
        },
      },
    },
    {
      displayName: 'Binary File',
      name: 'binaryData',
      type: 'boolean',
      default: false,
      required: true,
      description: 'Whether the data to upload should be taken from a binary field',
      displayOptions: {
        show: {
          operation: ['upload'],
          resource: ['file'],
        },
      },
    },
    {
      displayName: 'File Content',
      name: 'fileContent',
      type: 'string',
      default: '',
      required: true,
      description: 'The text content of the file',
      displayOptions: {
        show: {
          binaryData: [false],
          operation: ['upload'],
          resource: ['file'],
        },
      },
    },
    {
      displayName: 'Input Binary Field',
      name: 'binaryPropertyName',
      type: 'string',
      default: 'data',
      required: true,
      description: 'The name of the input binary field containing the file to upload',
      displayOptions: {
        show: {
          binaryData: [true],
          operation: ['upload'],
          resource: ['file'],
        },
      },
    },
    {
      displayName: 'Parent ID',
      name: 'parentId',
      type: 'string',
      default: '',
      placeholder: 'e.g. 0 (root)',
      description: 'ID of the parent folder. If empty, uploads to root folder.',
      displayOptions: {
        show: {
          operation: ['upload'],
          resource: ['file'],
        },
      },
    },

    // ============================================================================
    // FOLDER FIELDS
    // ============================================================================

    // ---- folder:create ----
    {
      displayName: 'Name',
      name: 'name',
      type: 'string',
      required: true,
      default: '',
      placeholder: 'e.g. My Folder',
      description: "The folder's name",
      displayOptions: {
        show: {
          operation: ['create'],
          resource: ['folder'],
        },
      },
    },
    {
      displayName: 'Parent ID',
      name: 'parentId',
      type: 'string',
      default: '',
      placeholder: 'e.g. 0 (root)',
      description: 'ID of the parent folder. If empty, creates in root folder.',
      displayOptions: {
        show: {
          operation: ['create'],
          resource: ['folder'],
        },
      },
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          operation: ['create'],
          resource: ['folder'],
        },
      },
      options: [
        {
          displayName: 'Access',
          name: 'access',
          type: 'options',
          options: [
            { name: 'Collaborators', value: 'collaborators', description: 'Only registered collaborator emails accepted' },
            { name: 'Open', value: 'open', description: 'Accept emails from any address' },
          ],
          default: 'collaborators',
          description: 'Upload email access level for the folder',
        },
        {
          displayName: 'Fields',
          name: 'fields',
          type: 'string',
          default: '',
          description: 'Comma-separated list of attributes to include in the response',
        },
      ],
    },

    // ---- folder:get ----
    {
      displayName: 'Folder ID',
      name: 'folderId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. 123456789',
      description: 'The ID of the folder',
      displayOptions: {
        show: {
          operation: ['get'],
          resource: ['folder'],
        },
      },
    },

    // ---- folder:delete ----
    {
      displayName: 'Folder ID',
      name: 'folderId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. 123456789',
      description: 'The ID of the folder to delete',
      displayOptions: {
        show: {
          operation: ['delete'],
          resource: ['folder'],
        },
      },
    },
    {
      displayName: 'Recursive',
      name: 'recursive',
      type: 'boolean',
      default: false,
      description: 'Whether to recursively delete the folder and all its content',
      displayOptions: {
        show: {
          operation: ['delete'],
          resource: ['folder'],
        },
      },
    },

    // ---- folder:search ----
    {
      displayName: 'Query',
      name: 'query',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. project-docs',
      description: 'The string to search for. Matched against item names, descriptions, and text content.',
      displayOptions: {
        show: {
          operation: ['search'],
          resource: ['folder'],
        },
      },
    },
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      description: 'Whether to return all results or only up to a given limit',
      displayOptions: {
        show: {
          operation: ['search'],
          resource: ['folder'],
        },
      },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 100,
      description: 'Max number of results to return',
      typeOptions: {
        minValue: 1,
        maxValue: 500,
      },
      displayOptions: {
        show: {
          operation: ['search'],
          resource: ['folder'],
          returnAll: [false],
        },
      },
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          operation: ['search'],
          resource: ['folder'],
        },
      },
      options: [
        {
          displayName: 'Content Types',
          name: 'content_types',
          type: 'string',
          default: '',
          description: 'Comma-separated list of Box recognized content types',
        },
        {
          displayName: 'Direction',
          name: 'direction',
          type: 'options',
          options: [
            { name: 'ASC', value: 'ASC' },
            { name: 'DESC', value: 'DESC' },
          ],
          default: 'DESC',
        },
        {
          displayName: 'Fields',
          name: 'fields',
          type: 'string',
          default: '',
          description: 'Comma-separated list of attributes to include in the response',
        },
        {
          displayName: 'File Extensions',
          name: 'file_extensions',
          type: 'string',
          default: '',
          placeholder: 'pdf,png,gif',
        },
        {
          displayName: 'Folder IDs',
          name: 'ancestor_folder_ids',
          type: 'string',
          default: '',
          description: 'Comma-separated list of folder IDs to limit search scope',
        },
        {
          displayName: 'Scope',
          name: 'scope',
          type: 'options',
          options: [
            { name: 'User Content', value: 'user_content' },
            { name: 'Enterprise Content', value: 'enterprise_content' },
          ],
          default: 'user_content',
        },
        {
          displayName: 'Sort',
          name: 'sort',
          type: 'options',
          options: [
            { name: 'Relevance', value: 'relevance' },
            { name: 'Modified At', value: 'modified_at' },
          ],
          default: 'relevance',
        },
        {
          displayName: 'Trash Content',
          name: 'trash_content',
          type: 'options',
          options: [
            { name: 'Non Trashed Only', value: 'non_trashed_only' },
            { name: 'Trashed Only', value: 'trashed_only' },
          ],
          default: 'non_trashed_only',
        },
      ],
    },

    // ---- folder:share ----
    {
      displayName: 'Folder ID',
      name: 'folderId',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'e.g. 123456789',
      description: 'The ID of the folder to share',
      displayOptions: {
        show: {
          operation: ['share'],
          resource: ['folder'],
        },
      },
    },
    {
      displayName: 'Accessible By',
      name: 'accessibleBy',
      type: 'options',
      options: [
        { name: 'User', value: 'user' },
        { name: 'Group', value: 'group' },
      ],
      default: 'user',
      description: 'The type of object the folder will be shared with',
      displayOptions: {
        show: {
          operation: ['share'],
          resource: ['folder'],
        },
      },
    },
    {
      displayName: 'Use Email',
      name: 'useEmail',
      type: 'boolean',
      default: true,
      description: 'Whether to identify the user by email or ID',
      displayOptions: {
        show: {
          operation: ['share'],
          resource: ['folder'],
          accessibleBy: ['user'],
        },
      },
    },
    {
      displayName: 'Email',
      name: 'email',
      type: 'string',
      default: '',
      placeholder: 'name@email.com',
      description: "The user's email address to share the folder with",
      displayOptions: {
        show: {
          operation: ['share'],
          resource: ['folder'],
          accessibleBy: ['user'],
          useEmail: [true],
        },
      },
    },
    {
      displayName: 'User ID',
      name: 'userId',
      type: 'string',
      default: '',
      placeholder: 'e.g. 123456789',
      description: "The user's ID to share the folder with",
      displayOptions: {
        show: {
          operation: ['share'],
          resource: ['folder'],
          accessibleBy: ['user'],
          useEmail: [false],
        },
      },
    },
    {
      displayName: 'Group ID',
      name: 'groupId',
      type: 'string',
      default: '',
      placeholder: 'e.g. 123456789',
      description: "The group's ID to share the folder with",
      displayOptions: {
        show: {
          operation: ['share'],
          resource: ['folder'],
          accessibleBy: ['group'],
        },
      },
    },
    {
      displayName: 'Role',
      name: 'role',
      type: 'options',
      options: [
        { name: 'Co-Owner', value: 'coOwner', description: 'Full functional read/write access' },
        { name: 'Editor', value: 'editor', description: 'Full read/write access' },
        { name: 'Previewer', value: 'previewer', description: 'Limited read access' },
        { name: 'Previewer Uploader', value: 'previewerUploader', description: 'Previewer + Uploader' },
        { name: 'Uploader', value: 'uploader', description: 'Limited write access' },
        { name: 'Viewer', value: 'viewer', description: 'Read access' },
        { name: 'Viewer Uploader', value: 'viewerUploader', description: 'Viewer + Uploader' },
      ],
      default: 'editor',
      description: 'The level of access granted',
      displayOptions: {
        show: {
          operation: ['share'],
          resource: ['folder'],
        },
      },
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          operation: ['share'],
          resource: ['folder'],
        },
      },
      options: [
        {
          displayName: 'Can View Path',
          name: 'can_view_path',
          type: 'boolean',
          default: false,
          description: 'Whether invited users can see the entire parent path',
        },
        {
          displayName: 'Expires At',
          name: 'expires_at',
          type: 'dateTime',
          default: '',
          description: 'Expiration date for the collaboration',
        },
        {
          displayName: 'Fields',
          name: 'fields',
          type: 'string',
          default: '',
          description: 'Comma-separated list of attributes to include in the response',
        },
        {
          displayName: 'Notify',
          name: 'notify',
          type: 'boolean',
          default: false,
          description: 'Whether users should receive email notification',
        },
      ],
    },

    // ---- folder:update ----
    {
      displayName: 'Folder ID',
      name: 'folderId',
      type: 'string',
      required: true,
      default: '',
      placeholder: 'e.g. 123456789',
      description: 'The ID of the folder to update',
      displayOptions: {
        show: {
          operation: ['update'],
          resource: ['folder'],
        },
      },
    },
    {
      displayName: 'Update Fields',
      name: 'updateFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          operation: ['update'],
          resource: ['folder'],
        },
      },
      options: [
        {
          displayName: 'Can Non-Owners Invite',
          name: 'can_non_owners_invite',
          type: 'boolean',
          default: false,
          description: 'Whether non-owners can invite new collaborators',
        },
        {
          displayName: 'Can Non-Owners View Collaborators',
          name: 'can_non_owners_view_collaborators',
          type: 'boolean',
          default: false,
          description: 'Whether non-owners can view other collaborations',
        },
        {
          displayName: 'Description',
          name: 'description',
          type: 'string',
          default: '',
          description: 'The optional description of this folder',
        },
        {
          displayName: 'Fields',
          name: 'fields',
          type: 'string',
          default: '',
          description: 'Comma-separated list of attributes to include in the response',
        },
        {
          displayName: 'Is Collaboration Restricted To Enterprise',
          name: 'is_collaboration_restricted_to_enterprise',
          type: 'boolean',
          default: false,
          description: 'Whether new invites are restricted to users within the enterprise',
        },
        {
          displayName: 'Name',
          name: 'name',
          type: 'string',
          default: '',
          description: 'The new name for this folder',
        },
        {
          displayName: 'Parent ID',
          name: 'parentId',
          type: 'string',
          default: '',
          description: 'The parent folder ID. Use to move or restore from trash.',
        },
        {
          displayName: 'Tags',
          name: 'tags',
          type: 'string',
          default: '',
          description: 'Comma-separated tags for the folder',
        },
      ],
    },
  ],
};

export default boxNode;