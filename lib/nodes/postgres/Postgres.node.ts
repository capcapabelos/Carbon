// lib/nodes/postgres/Postgres.node.ts
// Nodo Postgres para n8n - Get, add and update data in Postgres

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// 🔥 Importar SVG directamente
import postgresIcon from './postgres.svg';

/**
 * Postgres Node - Get, add and update data in Postgres
 */
export const postgresNode: INodeTypeDescription = {
  displayName: 'Postgres',
  name: 'n8n-nodes-base.postgres',
  icon: postgresIcon,
  iconColor: '#336791',
  group: ['input'],
  version: [1, 2, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6],
  defaultVersion: 2.6,
  subtitle: '={{$parameter["operation"]}}',
  description: 'Get, add and update data in Postgres',
  defaults: {
    name: 'Postgres',
  },

  credentials: [
    {
      name: 'postgres',
      displayName: 'Postgres',
      required: true,
    },
  ],

  inputs: ['main'],
  outputs: ['main'],

  codex: {
    categories: ['Development', 'Data & Storage'],
    alias: ['database', 'db', 'sql', 'postgresql', 'query'],
  },

  properties: [
    // ---------- Operation ----------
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
          description: 'Execute a SQL query',
          action: 'Execute a SQL query',
        },
        {
          name: 'Insert',
          value: 'insert',
          description: 'Insert rows into a table',
          action: 'Insert rows into a table',
        },
        {
          name: 'Insert or Update',
          value: 'upsert',
          description: 'Insert or update rows in a table',
          action: 'Insert or update rows in a table',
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

    // ============================================================================
    // EXECUTE QUERY
    // ============================================================================
    {
      displayName: 'Query',
      name: 'query',
      type: 'string',
      typeOptions: {
        rows: 5,
      },
      displayOptions: {
        show: {
          operation: ['executeQuery'],
        },
      },
      default: '',
      required: true,
      placeholder: 'SELECT * FROM users WHERE id = $1',
      description: 'The SQL query to execute. You can use $1, $2, etc. for parameters.',
    },

    // ============================================================================
    // SELECT / INSERT / UPDATE / DELETE
    // ============================================================================
    {
      displayName: 'Schema',
      name: 'schema',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['select', 'insert', 'update', 'delete', 'upsert'],
        },
      },
      default: 'public',
      required: true,
      description: 'Name of the schema the table belongs to',
    },
    {
      displayName: 'Table',
      name: 'table',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['select', 'insert', 'update', 'delete', 'upsert'],
        },
      },
      default: '',
      required: true,
      placeholder: 'e.g. users',
      description: 'Name of the table to operate on',
    },

    // ============================================================================
    // SELECT
    // ============================================================================
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      displayOptions: {
        show: {
          operation: ['select'],
        },
      },
      default: true,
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
      displayName: 'Columns',
      name: 'selectColumns',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['select'],
        },
      },
      default: '*',
      placeholder: 'e.g. id, name, email',
      description: 'Comma-separated list of columns to return. Use * for all columns.',
    },
    {
      displayName: 'Sort',
      name: 'sort',
      type: 'fixedCollection',
      typeOptions: {
        multipleValues: true,
      },
      placeholder: 'Add Sort Rule',
      default: {},
      displayOptions: {
        show: {
          operation: ['select'],
        },
      },
      options: [
        {
          name: 'values',
          displayName: 'Sort',
          values: [
            {
              displayName: 'Column',
              name: 'column',
              type: 'string',
              default: '',
              description: 'Column name to sort by',
            },
            {
              displayName: 'Direction',
              name: 'direction',
              type: 'options',
              options: [
                { name: 'ASC', value: 'ASC' },
                { name: 'DESC', value: 'DESC' },
              ],
              default: 'ASC',
              description: 'Sort direction',
            },
          ],
        },
      ],
    },

    // ============================================================================
    // WHERE CONDITIONS (SELECT, UPDATE, DELETE)
    // ============================================================================
    {
      displayName: 'Where',
      name: 'where',
      type: 'fixedCollection',
      typeOptions: {
        multipleValues: true,
      },
      placeholder: 'Add Condition',
      default: {},
      displayOptions: {
        show: {
          operation: ['select', 'update', 'delete'],
        },
      },
      options: [
        {
          name: 'values',
          displayName: 'Conditions',
          values: [
            {
              displayName: 'Column',
              name: 'column',
              type: 'string',
              default: '',
              description: 'Column name',
            },
            {
              displayName: 'Operator',
              name: 'operator',
              type: 'options',
              options: [
                { name: 'Equal', value: '=' },
                { name: 'Not Equal', value: '!=' },
                { name: 'Greater Than', value: '>' },
                { name: 'Greater Than or Equal', value: '>=' },
                { name: 'Less Than', value: '<' },
                { name: 'Less Than or Equal', value: '<=' },
                { name: 'Like', value: 'LIKE' },
                { name: 'ILike', value: 'ILIKE' },
                { name: 'Is Null', value: 'IS NULL' },
                { name: 'Is Not Null', value: 'IS NOT NULL' },
                { name: 'In', value: 'IN' },
              ],
              default: '=',
              description: 'Comparison operator',
            },
            {
              displayName: 'Value',
              name: 'value',
              type: 'string',
              default: '',
              description: 'Value to compare against',
            },
          ],
        },
      ],
    },

    // ============================================================================
    // INSERT / UPSERT
    // ============================================================================
    {
      displayName: 'Columns',
      name: 'insertColumns',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['insert', 'upsert'],
        },
      },
      default: '',
      required: true,
      placeholder: 'e.g. name, email, age',
      description: 'Comma-separated list of columns to insert data into',
    },

    // ============================================================================
    // UPDATE
    // ============================================================================
    {
      displayName: 'Columns',
      name: 'updateColumns',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['update'],
        },
      },
      default: '',
      required: true,
      placeholder: 'e.g. name, email',
      description: 'Comma-separated list of columns to update',
    },

    // ============================================================================
    // UPSERT
    // ============================================================================
    {
      displayName: 'Conflict Column',
      name: 'conflictColumn',
      type: 'string',
      displayOptions: {
        show: {
          operation: ['upsert'],
        },
      },
      default: 'id',
      required: true,
      description: 'The column to use for conflict detection (usually the primary key)',
    },

    // ============================================================================
    // OPTIONS
    // ============================================================================
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'Query Parameters',
          name: 'queryParams',
          type: 'string',
          default: '',
          placeholder: 'e.g. value1, value2',
          description: 'Comma-separated list of values for parameterized queries ($1, $2, etc.)',
        },
        {
          displayName: 'Connection Timeout',
          name: 'connectionTimeout',
          type: 'number',
          default: 30,
          description: 'Number of seconds to wait for connection',
        },
        {
          displayName: 'Query Timeout',
          name: 'queryTimeout',
          type: 'number',
          default: 60,
          description: 'Number of seconds to wait for query to complete',
        },
      ],
    },
  ],
};

export default postgresNode;