// lib/nodes/n8n/N8n.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// Audit Operations
const auditOperations = [
  {
    displayName: 'Operation',
    name: 'operation',
    type: 'options',
    noDataExpression: true,
    displayOptions: {
      show: {
        resource: ['audit'],
      },
    },
    options: [
      {
        name: 'Generate',
        value: 'generate',
        description: 'Generate a security audit',
        action: 'Generate a security audit',
      },
    ],
    default: 'generate',
  },
];

const auditFields = [
  {
    displayName: 'Options',
    name: 'options',
    type: 'collection',
    placeholder: 'Add Option',
    default: {},
    displayOptions: {
      show: {
        resource: ['audit'],
        operation: ['generate'],
      },
    },
    options: [
      {
        displayName: 'Categories',
        name: 'categories',
        type: 'multiOptions',
        options: [
          { name: 'Credentials', value: 'credentials' },
          { name: 'Database', value: 'database' },
          { name: 'Filesystem', value: 'filesystem' },
          { name: 'Instance', value: 'instance' },
          { name: 'Nodes', value: 'nodes' },
        ],
        default: [],
        description: 'Categories to include in the audit',
      },
      {
        displayName: 'Days Abandoned Workflow',
        name: 'daysAbandonedWorkflow',
        type: 'number',
        default: 90,
        description: 'Days after which a workflow is considered abandoned',
      },
    ],
  },
];

// Credential Operations
const credentialOperations = [
  {
    displayName: 'Operation',
    name: 'operation',
    type: 'options',
    noDataExpression: true,
    displayOptions: {
      show: {
        resource: ['credential'],
      },
    },
    options: [
      {
        name: 'Create',
        value: 'create',
        description: 'Create a credential',
        action: 'Create a credential',
      },
      {
        name: 'Delete',
        value: 'delete',
        description: 'Delete a credential',
        action: 'Delete a credential',
      },
      {
        name: 'Get Schema',
        value: 'getSchema',
        description: 'Get credential schema',
        action: 'Get credential schema',
      },
    ],
    default: 'create',
  },
];

const credentialFields = [
  {
    displayName: 'Credential Type',
    name: 'credentialTypeName',
    type: 'string',
    default: '',
    required: true,
    displayOptions: {
      show: {
        resource: ['credential'],
        operation: ['create', 'getSchema'],
      },
    },
    description: 'The type of credential to create (e.g., "slackApi")',
  },
  {
    displayName: 'Name',
    name: 'name',
    type: 'string',
    default: '',
    required: true,
    displayOptions: {
      show: {
        resource: ['credential'],
        operation: ['create'],
      },
    },
    description: 'The name for the credential',
  },
  {
    displayName: 'Credential Data',
    name: 'data',
    type: 'json',
    default: '{}',
    required: true,
    displayOptions: {
      show: {
        resource: ['credential'],
        operation: ['create'],
      },
    },
    description: 'The credential data as JSON',
  },
  {
    displayName: 'Credential ID',
    name: 'credentialId',
    type: 'string',
    default: '',
    required: true,
    displayOptions: {
      show: {
        resource: ['credential'],
        operation: ['delete'],
      },
    },
    description: 'The ID of the credential to delete',
  },
];

// Execution Operations
const executionOperations = [
  {
    displayName: 'Operation',
    name: 'operation',
    type: 'options',
    noDataExpression: true,
    displayOptions: {
      show: {
        resource: ['execution'],
      },
    },
    options: [
      {
        name: 'Delete',
        value: 'delete',
        description: 'Delete an execution',
        action: 'Delete an execution',
      },
      {
        name: 'Get',
        value: 'get',
        description: 'Get an execution',
        action: 'Get an execution',
      },
      {
        name: 'Get Many',
        value: 'getAll',
        description: 'Get many executions',
        action: 'Get many executions',
      },
    ],
    default: 'get',
  },
];

const executionFields = [
  {
    displayName: 'Execution ID',
    name: 'executionId',
    type: 'string',
    default: '',
    required: true,
    displayOptions: {
      show: {
        resource: ['execution'],
        operation: ['delete', 'get'],
      },
    },
    description: 'The ID of the execution',
  },
  {
    displayName: 'Return All',
    name: 'returnAll',
    type: 'boolean',
    default: false,
    displayOptions: {
      show: {
        resource: ['execution'],
        operation: ['getAll'],
      },
    },
    description: 'Whether to return all results or only up to a given limit',
  },
  {
    displayName: 'Limit',
    name: 'limit',
    type: 'number',
    default: 50,
    typeOptions: { minValue: 1 },
    displayOptions: {
      show: {
        resource: ['execution'],
        operation: ['getAll'],
        returnAll: [false],
      },
    },
    description: 'Max number of results to return',
  },
  {
    displayName: 'Filters',
    name: 'filters',
    type: 'collection',
    placeholder: 'Add Filter',
    default: {},
    displayOptions: {
      show: {
        resource: ['execution'],
        operation: ['getAll'],
      },
    },
    options: [
      {
        displayName: 'Workflow ID',
        name: 'workflowId',
        type: 'string',
        default: '',
        description: 'Filter by workflow ID',
      },
      {
        displayName: 'Status',
        name: 'status',
        type: 'options',
        options: [
          { name: 'Error', value: 'error' },
          { name: 'Running', value: 'running' },
          { name: 'Success', value: 'success' },
          { name: 'Waiting', value: 'waiting' },
        ],
        default: 'success',
        description: 'Filter by execution status',
      },
    ],
  },
  {
    displayName: 'Options',
    name: 'options',
    type: 'collection',
    placeholder: 'Add Option',
    default: {},
    displayOptions: {
      show: {
        resource: ['execution'],
        operation: ['get'],
      },
    },
    options: [
      {
        displayName: 'Include Data',
        name: 'includeData',
        type: 'boolean',
        default: false,
        description: 'Whether to include the execution data',
      },
    ],
  },
];

// Workflow Operations
const workflowOperations = [
  {
    displayName: 'Operation',
    name: 'operation',
    type: 'options',
    noDataExpression: true,
    displayOptions: {
      show: {
        resource: ['workflow'],
      },
    },
    options: [
      {
        name: 'Activate',
        value: 'activate',
        description: 'Activate a workflow',
        action: 'Activate a workflow',
      },
      {
        name: 'Create',
        value: 'create',
        description: 'Create a workflow',
        action: 'Create a workflow',
      },
      {
        name: 'Deactivate',
        value: 'deactivate',
        description: 'Deactivate a workflow',
        action: 'Deactivate a workflow',
      },
      {
        name: 'Delete',
        value: 'delete',
        description: 'Delete a workflow',
        action: 'Delete a workflow',
      },
      {
        name: 'Get',
        value: 'get',
        description: 'Get a workflow',
        action: 'Get a workflow',
      },
      {
        name: 'Get Many',
        value: 'getAll',
        description: 'Get many workflows',
        action: 'Get many workflows',
      },
      {
        name: 'Update',
        value: 'update',
        description: 'Update a workflow',
        action: 'Update a workflow',
      },
    ],
    default: 'get',
  },
];

const workflowFields = [
  {
    displayName: 'Workflow',
    name: 'workflowId',
    type: 'resourceLocator',
    default: { mode: 'list', value: '' },
    required: true,
    displayOptions: {
      show: {
        resource: ['workflow'],
        operation: ['activate', 'deactivate', 'delete', 'get', 'update'],
      },
    },
    modes: [
      {
        displayName: 'From List',
        name: 'list',
        type: 'list',
        placeholder: 'Select a workflow...',
        typeOptions: {
          searchListMethod: 'searchWorkflows',
          searchable: true,
        },
      },
      {
        displayName: 'By ID',
        name: 'id',
        type: 'string',
        placeholder: 'e.g., 1',
      },
    ],
  },
  {
    displayName: 'Workflow Object (JSON)',
    name: 'workflowJson',
    type: 'json',
    default: '{}',
    required: true,
    displayOptions: {
      show: {
        resource: ['workflow'],
        operation: ['create'],
      },
    },
    description: 'The workflow object as JSON',
  },
  {
    displayName: 'Update Fields',
    name: 'updateFields',
    type: 'collection',
    placeholder: 'Add Field',
    default: {},
    displayOptions: {
      show: {
        resource: ['workflow'],
        operation: ['update'],
      },
    },
    options: [
      {
        displayName: 'Name',
        name: 'name',
        type: 'string',
        default: '',
        description: 'The new name for the workflow',
      },
      {
        displayName: 'Nodes',
        name: 'nodes',
        type: 'json',
        default: '[]',
        description: 'The nodes array as JSON',
      },
      {
        displayName: 'Connections',
        name: 'connections',
        type: 'json',
        default: '{}',
        description: 'The connections object as JSON',
      },
      {
        displayName: 'Settings',
        name: 'settings',
        type: 'json',
        default: '{}',
        description: 'The settings object as JSON',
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
        resource: ['workflow'],
        operation: ['getAll'],
      },
    },
    description: 'Whether to return all results or only up to a given limit',
  },
  {
    displayName: 'Limit',
    name: 'limit',
    type: 'number',
    default: 50,
    typeOptions: { minValue: 1 },
    displayOptions: {
      show: {
        resource: ['workflow'],
        operation: ['getAll'],
        returnAll: [false],
      },
    },
    description: 'Max number of results to return',
  },
  {
    displayName: 'Filters',
    name: 'filters',
    type: 'collection',
    placeholder: 'Add Filter',
    default: {},
    displayOptions: {
      show: {
        resource: ['workflow'],
        operation: ['getAll'],
      },
    },
    options: [
      {
        displayName: 'Active',
        name: 'active',
        type: 'boolean',
        default: true,
        description: 'Filter by active status',
      },
      {
        displayName: 'Tags',
        name: 'tags',
        type: 'string',
        default: '',
        description: 'Comma-separated list of tag names to filter by',
      },
    ],
  },
];

export const n8nNode: INodeTypeDescription = {
  displayName: 'n8n',
  name: 'n8n',
  icon: 'file:n8n.svg',
  group: ['transform'],
  version: 1,
  subtitle: '={{ $parameter["operation"] + ": " + $parameter["resource"] }}',
  description: 'Handle events and perform actions on your n8n instance',
  defaults: {
    name: 'n8n',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'n8nApi',
      required: true,
    },
  ],
  requestDefaults: {
    baseURL: '={{ $credentials.baseUrl.replace(new RegExp("/$"), "") }}',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
  },
  properties: [
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        { name: 'Audit', value: 'audit' },
        { name: 'Credential', value: 'credential' },
        { name: 'Execution', value: 'execution' },
        { name: 'Workflow', value: 'workflow' },
      ],
      default: 'workflow',
    },
    ...auditOperations,
    ...auditFields,
    ...credentialOperations,
    ...credentialFields,
    ...executionOperations,
    ...executionFields,
    ...workflowOperations,
    ...workflowFields,
  ],
};
