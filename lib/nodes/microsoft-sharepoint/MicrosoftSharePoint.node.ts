// lib/nodes/microsoft-sharepoint/MicrosoftSharePoint.node.ts

import type {
  INodeTypeDescription,
  INodeProperties,
} from '@/lib/canvas/types/index';

const fileOperations: INodeProperties[] = [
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
        name: 'Get Many',
        value: 'getMany',
        description: 'Get many files',
        action: 'Get many files',
      },
      {
        name: 'Upload',
        value: 'upload',
        description: 'Upload a file',
        action: 'Upload a file',
      },
      {
        name: 'Delete',
        value: 'delete',
        description: 'Delete a file',
        action: 'Delete a file',
      },
    ],
    default: 'get',
  },
];

const fileFields: INodeProperties[] = [
  {
    displayName: 'Site',
    name: 'siteId',
    type: 'resourceLocator',
    default: { mode: 'list', value: '' },
    required: true,
    description: 'The SharePoint site',
    displayOptions: {
      show: {
        resource: ['file'],
      },
    },
    modes: [
      {
        displayName: 'From List',
        name: 'list',
        type: 'list',
        typeOptions: {
          searchListMethod: 'getSites',
          searchable: true,
        },
      },
      {
        displayName: 'By ID',
        name: 'id',
        type: 'string',
        placeholder: 'e.g. contoso.sharepoint.com,site-id',
      },
    ],
  },
  {
    displayName: 'Drive',
    name: 'driveId',
    type: 'resourceLocator',
    default: { mode: 'list', value: '' },
    required: true,
    description: 'The document library',
    displayOptions: {
      show: {
        resource: ['file'],
      },
    },
    modes: [
      {
        displayName: 'From List',
        name: 'list',
        type: 'list',
        typeOptions: {
          searchListMethod: 'getDrives',
          searchable: true,
        },
      },
      {
        displayName: 'By ID',
        name: 'id',
        type: 'string',
        placeholder: 'e.g. b!abc123...',
      },
    ],
  },
  {
    displayName: 'File',
    name: 'fileId',
    type: 'resourceLocator',
    default: { mode: 'list', value: '' },
    required: true,
    description: 'The file to operate on',
    displayOptions: {
      show: {
        resource: ['file'],
        operation: ['get', 'download', 'delete'],
      },
    },
    modes: [
      {
        displayName: 'From List',
        name: 'list',
        type: 'list',
        typeOptions: {
          searchListMethod: 'getFiles',
          searchable: true,
        },
      },
      {
        displayName: 'By ID',
        name: 'id',
        type: 'string',
        placeholder: 'e.g. 01ABC123...',
      },
      {
        displayName: 'By Path',
        name: 'path',
        type: 'string',
        placeholder: 'e.g. /Documents/Report.pdf',
      },
    ],
  },
  {
    displayName: 'Binary Property',
    name: 'binaryPropertyName',
    type: 'string',
    default: 'data',
    required: true,
    displayOptions: {
      show: {
        resource: ['file'],
        operation: ['download', 'upload'],
      },
    },
    description: 'Name of the binary property for file data',
  },
  {
    displayName: 'File Name',
    name: 'fileName',
    type: 'string',
    default: '',
    required: true,
    displayOptions: {
      show: {
        resource: ['file'],
        operation: ['upload'],
      },
    },
    description: 'The name for the uploaded file',
  },
  {
    displayName: 'Parent Folder',
    name: 'parentId',
    type: 'resourceLocator',
    default: { mode: 'list', value: '' },
    displayOptions: {
      show: {
        resource: ['file'],
        operation: ['upload', 'getMany'],
      },
    },
    modes: [
      {
        displayName: 'From List',
        name: 'list',
        type: 'list',
        typeOptions: {
          searchListMethod: 'getFolders',
          searchable: true,
        },
      },
      {
        displayName: 'By ID',
        name: 'id',
        type: 'string',
        placeholder: 'e.g. 01ABC123...',
      },
      {
        displayName: 'By Path',
        name: 'path',
        type: 'string',
        placeholder: 'e.g. /Documents/Subfolder',
      },
    ],
    description: 'The folder to upload to or list files from',
  },
  {
    displayName: 'Return All',
    name: 'returnAll',
    type: 'boolean',
    default: false,
    displayOptions: {
      show: {
        resource: ['file'],
        operation: ['getMany'],
      },
    },
    description: 'Whether to return all results or only up to a given limit',
  },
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
        resource: ['file'],
        operation: ['getMany'],
        returnAll: [false],
      },
    },
    description: 'Max number of results to return',
  },
];

const itemOperations: INodeProperties[] = [
  {
    displayName: 'Operation',
    name: 'operation',
    type: 'options',
    noDataExpression: true,
    displayOptions: {
      show: {
        resource: ['item'],
      },
    },
    options: [
      {
        name: 'Create',
        value: 'create',
        description: 'Create a list item',
        action: 'Create a list item',
      },
      {
        name: 'Delete',
        value: 'delete',
        description: 'Delete a list item',
        action: 'Delete a list item',
      },
      {
        name: 'Get',
        value: 'get',
        description: 'Get a list item',
        action: 'Get a list item',
      },
      {
        name: 'Get Many',
        value: 'getMany',
        description: 'Get many list items',
        action: 'Get many list items',
      },
      {
        name: 'Update',
        value: 'update',
        description: 'Update a list item',
        action: 'Update a list item',
      },
    ],
    default: 'get',
  },
];

const itemFields: INodeProperties[] = [
  {
    displayName: 'Site',
    name: 'siteId',
    type: 'resourceLocator',
    default: { mode: 'list', value: '' },
    required: true,
    description: 'The SharePoint site',
    displayOptions: {
      show: {
        resource: ['item'],
      },
    },
    modes: [
      {
        displayName: 'From List',
        name: 'list',
        type: 'list',
        typeOptions: {
          searchListMethod: 'getSites',
          searchable: true,
        },
      },
      {
        displayName: 'By ID',
        name: 'id',
        type: 'string',
        placeholder: 'e.g. contoso.sharepoint.com,site-id',
      },
    ],
  },
  {
    displayName: 'List',
    name: 'listId',
    type: 'resourceLocator',
    default: { mode: 'list', value: '' },
    required: true,
    description: 'The SharePoint list',
    displayOptions: {
      show: {
        resource: ['item'],
      },
    },
    modes: [
      {
        displayName: 'From List',
        name: 'list',
        type: 'list',
        typeOptions: {
          searchListMethod: 'getLists',
          searchable: true,
        },
      },
      {
        displayName: 'By ID',
        name: 'id',
        type: 'string',
        placeholder: 'e.g. abc123-def456...',
      },
    ],
  },
  {
    displayName: 'Item ID',
    name: 'itemId',
    type: 'string',
    default: '',
    required: true,
    displayOptions: {
      show: {
        resource: ['item'],
        operation: ['get', 'update', 'delete'],
      },
    },
    description: 'The ID of the list item',
  },
  {
    displayName: 'Fields',
    name: 'fields',
    type: 'resourceMapper',
    default: {
      mappingMode: 'defineBelow',
      value: null,
    },
    required: true,
    displayOptions: {
      show: {
        resource: ['item'],
        operation: ['create', 'update'],
      },
    },
    typeOptions: {
      resourceMapperMethod: 'getListColumns',
      loadOptionsDependsOn: ['listId.value', 'siteId.value'],
    },
  },
  {
    displayName: 'Return All',
    name: 'returnAll',
    type: 'boolean',
    default: false,
    displayOptions: {
      show: {
        resource: ['item'],
        operation: ['getMany'],
      },
    },
    description: 'Whether to return all results or only up to a given limit',
  },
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
        resource: ['item'],
        operation: ['getMany'],
        returnAll: [false],
      },
    },
    description: 'Max number of results to return',
  },
];

const listOperations: INodeProperties[] = [
  {
    displayName: 'Operation',
    name: 'operation',
    type: 'options',
    noDataExpression: true,
    displayOptions: {
      show: {
        resource: ['list'],
      },
    },
    options: [
      {
        name: 'Get',
        value: 'get',
        description: 'Get a list',
        action: 'Get a list',
      },
      {
        name: 'Get Many',
        value: 'getMany',
        description: 'Get many lists',
        action: 'Get many lists',
      },
    ],
    default: 'get',
  },
];

const listFields: INodeProperties[] = [
  {
    displayName: 'Site',
    name: 'siteId',
    type: 'resourceLocator',
    default: { mode: 'list', value: '' },
    required: true,
    description: 'The SharePoint site',
    displayOptions: {
      show: {
        resource: ['list'],
      },
    },
    modes: [
      {
        displayName: 'From List',
        name: 'list',
        type: 'list',
        typeOptions: {
          searchListMethod: 'getSites',
          searchable: true,
        },
      },
      {
        displayName: 'By ID',
        name: 'id',
        type: 'string',
        placeholder: 'e.g. contoso.sharepoint.com,site-id',
      },
    ],
  },
  {
    displayName: 'List',
    name: 'listId',
    type: 'resourceLocator',
    default: { mode: 'list', value: '' },
    required: true,
    displayOptions: {
      show: {
        resource: ['list'],
        operation: ['get'],
      },
    },
    modes: [
      {
        displayName: 'From List',
        name: 'list',
        type: 'list',
        typeOptions: {
          searchListMethod: 'getLists',
          searchable: true,
        },
      },
      {
        displayName: 'By ID',
        name: 'id',
        type: 'string',
        placeholder: 'e.g. abc123-def456...',
      },
    ],
  },
  {
    displayName: 'Return All',
    name: 'returnAll',
    type: 'boolean',
    default: false,
    displayOptions: {
      show: {
        resource: ['list'],
        operation: ['getMany'],
      },
    },
    description: 'Whether to return all results or only up to a given limit',
  },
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
        resource: ['list'],
        operation: ['getMany'],
        returnAll: [false],
      },
    },
    description: 'Max number of results to return',
  },
];

export const microsoftSharePointNode: INodeTypeDescription = {
  displayName: 'Microsoft SharePoint',
  name: 'microsoftSharePoint',
  icon: 'file:microsoftSharePoint.svg',
  group: ['transform'],
  version: 1,
  subtitle: '={{ $parameter["operation"] + ": " + $parameter["resource"] }}',
  description: 'Interact with Microsoft SharePoint API',
  defaults: {
    name: 'Microsoft SharePoint',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'microsoftSharePointOAuth2Api',
      required: true,
    },
  ],
  requestDefaults: {
    baseURL: '=https://{{ $credentials.subdomain }}.sharepoint.com/_api/v2.0/',
  },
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
          name: 'Item',
          value: 'item',
        },
        {
          name: 'List',
          value: 'list',
        },
      ],
      default: 'file',
    },
    ...fileOperations,
    ...fileFields,
    ...itemOperations,
    ...itemFields,
    ...listOperations,
    ...listFields,
  ],
};
