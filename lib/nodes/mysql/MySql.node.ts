// lib/nodes/mysql/MySql.node.ts

import type { INodeTypeDescription } from '@/lib/ai/tools/n8n/types';

export const mySqlNode: INodeTypeDescription = {
  displayName: 'MySQL',
  name: 'n8n-nodes-base.mySql',
  icon: 'file:mysql.svg',
  group: ['input'],
  version: 1,
  subtitle: '={{$parameter["operation"]}}',
  description: 'Get, add and update data in MySQL',
  defaults: {
    name: 'MySQL',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'mySql',
      required: true,
    },
  ],
  properties: [
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete rows from a table',
          action: 'Delete rows from a table',
        },
        {
          name: 'Execute Query',
          value: 'executeQuery',
          description: 'Execute a custom SQL query',
          action: 'Execute a SQL query',
        },
        {
          name: 'Insert',
          value: 'insert',
          description: 'Insert rows into a table',
          action: 'Insert rows into a table',
        },
        {
          name: 'Select',
          value: 'select',
          description: 'Select rows from a table',
          action: 'Select rows from a table',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update rows in a table',
          action: 'Update rows in a table',
        },
      ],
      default: 'select',
    },
    // ========== Execute Query ==========
    {
      displayName: 'Query',
      name: 'query',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['executeQuery'],
        },
      },
      default: '',
      placeholder: 'SELECT * FROM users WHERE id = ?',
      required: true,
      description: 'The SQL query to execute. You can use ? as placeholders for parameters.',
      typeOptions: {
        rows: 5,
      },
    },
    {
      displayName: 'Query Parameters',
      name: 'queryParameters',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['executeQuery'],
        },
      },
      default: '',
      placeholder: '1, "John"',
      description: 'Comma-separated list of parameters to use in the query. Strings should be quoted.',
    },
    // ========== Insert ==========
    {
      displayName: 'Table',
      name: 'table',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['insert'],
        },
      },
      default: '',
      required: true,
      description: 'Name of the table to insert data into',
    },
    {
      displayName: 'Columns',
      name: 'columns',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['insert'],
        },
      },
      default: '',
      placeholder: 'id, name, email',
      required: true,
      description: 'Comma-separated list of columns for the new rows',
    },
    {
      displayName: 'Data Mode',
      name: 'dataMode',
      type: 'options',
      displayOptions: {
        show: {
          operation: ['insert'],
        },
      },
      options: [
        {
          name: 'Auto-Map Input Data',
          value: 'autoMapInputData',
          description: 'Use input data keys as column names',
        },
        {
          name: 'Define Below',
          value: 'defineBelow',
          description: 'Define the data manually',
        },
      ],
      default: 'autoMapInputData',
      description: 'How to pass data to insert',
    },
    {
      displayName: 'Values to Send',
      name: 'valuesToSend',
      type: 'fixedCollection',
      placeholder: 'Add Value',
      typeOptions: {
        multipleValues: true,
      },
      displayOptions: {
        show: {
          operation: ['insert'],
          dataMode: ['defineBelow'],
        },
      },
      default: {},
      options: [
        {
          displayName: 'Values',
          name: 'values',
          values: [
            {
              displayName: 'Column',
              name: 'column',
              type: 'string',
              default: '',
              description: 'The column to insert the value into',
            },
            {
              displayName: 'Value',
              name: 'value',
              type: 'string',
              default: '',
              description: 'The value to insert',
            },
          ],
        },
      ],
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      displayOptions: {
        show: {
          operation: ['insert'],
        },
      },
      default: {},
      options: [
        {
          displayName: 'Ignore Duplicates',
          name: 'ignore',
          type: 'boolean',
          default: false,
          description: 'Whether to ignore rows that already exist',
        },
        {
          displayName: 'Priority',
          name: 'priority',
          type: 'options',
          options: [
            { name: 'Default', value: '' },
            { name: 'Low', value: 'LOW_PRIORITY' },
            { name: 'High', value: 'HIGH_PRIORITY' },
          ],
          default: '',
          description: 'The priority of the insert operation',
        },
      ],
    },
    // ========== Update ==========
    {
      displayName: 'Table',
      name: 'table',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['update'],
        },
      },
      default: '',
      required: true,
      description: 'Name of the table to update data in',
    },
    {
      displayName: 'Update Key',
      name: 'updateKey',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['update'],
        },
      },
      default: 'id',
      required: true,
      description: 'The column to use as the update key (typically the primary key)',
    },
    {
      displayName: 'Columns',
      name: 'columns',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['update'],
        },
      },
      default: '',
      placeholder: 'name, email',
      required: true,
      description: 'Comma-separated list of columns to update',
    },
    {
      displayName: 'Data Mode',
      name: 'dataMode',
      type: 'options',
      displayOptions: {
        show: {
          operation: ['update'],
        },
      },
      options: [
        {
          name: 'Auto-Map Input Data',
          value: 'autoMapInputData',
          description: 'Use input data keys as column names',
        },
        {
          name: 'Define Below',
          value: 'defineBelow',
          description: 'Define the data manually',
        },
      ],
      default: 'autoMapInputData',
      description: 'How to pass data to update',
    },
    {
      displayName: 'Values to Send',
      name: 'valuesToSend',
      type: 'fixedCollection',
      placeholder: 'Add Value',
      typeOptions: {
        multipleValues: true,
      },
      displayOptions: {
        show: {
          operation: ['update'],
          dataMode: ['defineBelow'],
        },
      },
      default: {},
      options: [
        {
          displayName: 'Values',
          name: 'values',
          values: [
            {
              displayName: 'Column',
              name: 'column',
              type: 'string',
              default: '',
              description: 'The column to update',
            },
            {
              displayName: 'Value',
              name: 'value',
              type: 'string',
              default: '',
              description: 'The new value',
            },
          ],
        },
      ],
    },
    // ========== Delete ==========
    {
      displayName: 'Table',
      name: 'table',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['delete'],
        },
      },
      default: '',
      required: true,
      description: 'Name of the table to delete data from',
    },
    {
      displayName: 'Delete Key',
      name: 'deleteKey',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['delete'],
        },
      },
      default: 'id',
      required: true,
      description: 'The column to use as the delete key',
    },
    {
      displayName: 'Delete Value',
      name: 'deleteValue',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['delete'],
        },
      },
      default: '',
      required: true,
      description: 'The value of the key to delete',
    },
    // ========== Select ==========
    {
      displayName: 'Table',
      name: 'table',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['select'],
        },
      },
      default: '',
      required: true,
      description: 'Name of the table to select data from',
    },
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      displayOptions: {
        show: {
          operation: ['select'],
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
          operation: ['select'],
          returnAll: [false],
        },
      },
      typeOptions: {
        minValue: 1,
      },
      default: 50,
      description: 'Max number of results to return',
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      displayOptions: {
        show: {
          operation: ['select'],
        },
      },
      default: {},
      options: [
        {
          displayName: 'Columns',
          name: 'columns',
          type: 'string',
          default: '*',
          description: 'Comma-separated list of columns to return (default: *)',
        },
        {
          displayName: 'Where',
          name: 'where',
          type: 'string',
          default: '',
          placeholder: 'status = "active" AND created_at > "2024-01-01"',
          description: 'WHERE clause to filter results',
        },
        {
          displayName: 'Order By',
          name: 'orderBy',
          type: 'string',
          default: '',
          placeholder: 'created_at DESC',
          description: 'ORDER BY clause to sort results',
        },
      ],
    },
  ],
  codex: {
    categories: ['Data & Storage'],
    resources: {
      primaryDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.mysql/' },
      ],
    },
  },
};

export default mySqlNode;