// lib/nodes/googlebigquery/GoogleBigQuery.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const googleBigQueryNode: INodeTypeDescription = {
  displayName: 'Google BigQuery',
  name: 'n8n-nodes-base.googleBigQuery',
  icon: 'file:googleBigQuery.svg',
  group: ['input'],
  version: [1, 2, 2.1],
  defaultVersion: 2.1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Consume Google BigQuery API',
  defaults: {
    name: 'Google BigQuery',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'googleBigQueryOAuth2Api',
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
          name: 'Record',
          value: 'record',
        },
      ],
      default: 'record',
    },
    // Record Operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['record'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Create a new record',
          action: 'Create a record',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Retrieve many records via a SQL query',
          action: 'Get many records',
        },
      ],
      default: 'create',
    },
    // Project ID
    {
      displayName: 'Project Name or ID',
      name: 'projectId',
      type: 'options',
      typeOptions: {
        loadOptionsMethod: 'getProjects',
      },
      required: true,
      displayOptions: {
        show: {
          resource: ['record'],
          operation: ['create', 'getAll'],
        },
      },
      default: '',
      description: 'The ID of the project. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
    },
    // Dataset ID (for create)
    {
      displayName: 'Dataset Name or ID',
      name: 'datasetId',
      type: 'options',
      typeOptions: {
        loadOptionsMethod: 'getDatasets',
        loadOptionsDependsOn: ['projectId'],
      },
      required: true,
      displayOptions: {
        show: {
          resource: ['record'],
          operation: ['create'],
        },
      },
      default: '',
      description: 'The ID of the dataset. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
    },
    // Table ID (for create)
    {
      displayName: 'Table Name or ID',
      name: 'tableId',
      type: 'options',
      typeOptions: {
        loadOptionsMethod: 'getTables',
        loadOptionsDependsOn: ['projectId', 'datasetId'],
      },
      required: true,
      displayOptions: {
        show: {
          resource: ['record'],
          operation: ['create'],
        },
      },
      default: '',
      description: 'The ID of the table. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
    },
    // Columns / Values (for create)
    {
      displayName: 'Columns',
      name: 'columns',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['record'],
          operation: ['create'],
        },
      },
      default: '',
      required: true,
      placeholder: 'id,name,description',
      description: 'Comma-separated list of the properties which should be used as columns for the new rows',
    },
    // Options for create
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          resource: ['record'],
          operation: ['create'],
        },
      },
      options: [
        {
          displayName: 'Ignore Unknown Values',
          name: 'ignoreUnknownValues',
          type: 'boolean',
          default: false,
          description: 'Whether to accept rows that contain values that do not match the schema. The unknown values are ignored.',
        },
        {
          displayName: 'Skip Invalid Rows',
          name: 'skipInvalidRows',
          type: 'boolean',
          default: false,
          description: 'Whether to insert all valid rows of a request, even if invalid rows exist',
        },
        {
          displayName: 'Template Suffix',
          name: 'templateSuffix',
          type: 'string',
          default: '',
          description: 'If specified, treats the destination table as a base template, and inserts the rows into an instance table named "{destination}{templateSuffix}"',
        },
        {
          displayName: 'Trace ID',
          name: 'traceId',
          type: 'string',
          default: '',
          description: 'Unique request trace ID. Used for debugging purposes.',
        },
      ],
    },
    // SQL Query (for getAll)
    {
      displayName: 'SQL Query',
      name: 'sqlQuery',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['record'],
          operation: ['getAll'],
        },
      },
      default: '',
      required: true,
      placeholder: 'SELECT * FROM `project.dataset.table` LIMIT 100',
      description: 'The SQL query to execute',
    },
    // Return All (for getAll)
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      displayOptions: {
        show: {
          resource: ['record'],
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
          resource: ['record'],
          operation: ['getAll'],
          returnAll: [false],
        },
      },
      typeOptions: {
        minValue: 1,
        maxValue: 1000,
      },
      default: 50,
      description: 'Max number of results to return',
    },
    // Options for getAll
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          resource: ['record'],
          operation: ['getAll'],
        },
      },
      options: [
        {
          displayName: 'Default Dataset Name or ID',
          name: 'defaultDataset',
          type: 'options',
          typeOptions: {
            loadOptionsMethod: 'getDatasets',
            loadOptionsDependsOn: ['projectId'],
          },
          default: '',
          description: 'If not set, all table names in the query string must be qualified in the format "datasetId.tableId". Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
        },
        {
          displayName: 'Dry Run',
          name: 'dryRun',
          type: 'boolean',
          default: false,
          description: 'Whether to set the query to dry run mode. Queries in dry run mode do not run and do not incur charges.',
        },
        {
          displayName: 'Include Schema in Output',
          name: 'includeSchema',
          type: 'boolean',
          default: false,
          description: 'Whether to include the schema in the output',
        },
        {
          displayName: 'Location',
          name: 'location',
          type: 'string',
          default: '',
          placeholder: 'US, EU, us-central1, etc.',
          description: 'The geographic location of the job. Required except for US and EU.',
        },
        {
          displayName: 'Maximum Bytes Billed',
          name: 'maximumBytesBilled',
          type: 'string',
          default: '',
          description: 'Limits the bytes billed for this query. Queries with bytes billed above this limit will fail.',
        },
        {
          displayName: 'Timeout (ms)',
          name: 'timeoutMs',
          type: 'number',
          default: 10000,
          description: 'How long to wait for the query to complete, in milliseconds',
        },
        {
          displayName: 'Use Legacy SQL',
          name: 'useLegacySql',
          type: 'boolean',
          default: false,
          description: 'Whether to use BigQuery\'s legacy SQL dialect for this query',
        },
      ],
    },
  ],
};