// lib/nodes/oracle/OracleSql.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const oracleSqlNode: INodeTypeDescription = {
  displayName: 'Oracle',
  name: 'oracleSql',
  icon: 'file:oracle.svg',
  group: ['transform'],
  version: 1,
  subtitle: '={{$parameter["operation"]}}',
  description: 'Execute SQL queries on Oracle Database',
  defaults: {
    name: 'Oracle',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'oracleDBApi',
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
          name: 'Execute Query',
          value: 'executeQuery',
          description: 'Execute a raw SQL query',
          action: 'Execute a SQL query',
        },
        {
          name: 'Select',
          value: 'select',
          description: 'Select rows from a table',
          action: 'Select rows',
        },
        {
          name: 'Insert',
          value: 'insert',
          description: 'Insert rows into a table',
          action: 'Insert rows',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update rows in a table',
          action: 'Update rows',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete rows from a table',
          action: 'Delete rows',
        },
        {
          name: 'Upsert',
          value: 'upsert',
          description: 'Insert or update rows (MERGE)',
          action: 'Upsert rows',
        },
        {
          name: 'Call Procedure',
          value: 'callProcedure',
          description: 'Call a stored procedure',
          action: 'Call stored procedure',
        },
      ],
      default: 'select',
    },
    {
      displayName: 'Query',
      name: 'query',
      type: 'string',
      typeOptions: {
        rows: 5,
      },
      default: '',
      required: true,
      displayOptions: {
        show: {
          operation: ['executeQuery'],
        },
      },
      placeholder: 'SELECT * FROM employees WHERE department_id = :dept_id',
      description: 'SQL query to execute. Use :param for bind variables',
    },
    {
      displayName: 'Schema',
      name: 'schema',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          operation: ['select', 'insert', 'update', 'delete', 'upsert'],
        },
      },
      description: 'Database schema name',
    },
    {
      displayName: 'Table',
      name: 'table',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          operation: ['select', 'insert', 'update', 'delete', 'upsert'],
        },
      },
      description: 'Table name',
    },
    {
      displayName: 'Columns',
      name: 'columns',
      type: 'string',
      default: '*',
      displayOptions: {
        show: {
          operation: ['select'],
        },
      },
      placeholder: 'column1, column2, column3',
      description: 'Columns to select (comma-separated, or * for all)',
    },
    {
      displayName: 'Where Conditions',
      name: 'where',
      type: 'fixedCollection',
      typeOptions: {
        multipleValues: true,
      },
      default: {},
      displayOptions: {
        show: {
          operation: ['select', 'update', 'delete'],
        },
      },
      options: [
        {
          name: 'conditions',
          displayName: 'Conditions',
          values: [
            {
              displayName: 'Column',
              name: 'column',
              type: 'string',
              default: '',
            },
            {
              displayName: 'Operator',
              name: 'operator',
              type: 'options',
              options: [
                { name: 'Equals', value: '=' },
                { name: 'Not Equals', value: '!=' },
                { name: 'Greater Than', value: '>' },
                { name: 'Less Than', value: '<' },
                { name: 'Greater or Equal', value: '>=' },
                { name: 'Less or Equal', value: '<=' },
                { name: 'Like', value: 'LIKE' },
                { name: 'In', value: 'IN' },
                { name: 'Is Null', value: 'IS NULL' },
                { name: 'Is Not Null', value: 'IS NOT NULL' },
              ],
              default: '=',
            },
            {
              displayName: 'Value',
              name: 'value',
              type: 'string',
              default: '',
            },
          ],
        },
      ],
      description: 'Conditions for WHERE clause',
    },
    {
      displayName: 'Data',
      name: 'data',
      type: 'json',
      default: '{}',
      required: true,
      displayOptions: {
        show: {
          operation: ['insert', 'update', 'upsert'],
        },
      },
      description: 'Data to insert or update as JSON object',
    },
    {
      displayName: 'Match Columns',
      name: 'matchColumns',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          operation: ['upsert'],
        },
      },
      placeholder: 'id, email',
      description: 'Columns to match for update vs insert (comma-separated)',
    },
    {
      displayName: 'Procedure Schema',
      name: 'procedureSchema',
      type: 'string',
      default: '',
      displayOptions: {
        show: {
          operation: ['callProcedure'],
        },
      },
      description: 'Schema containing the procedure (optional)',
    },
    {
      displayName: 'Procedure Name',
      name: 'procedureName',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          operation: ['callProcedure'],
        },
      },
      description: 'Name of the stored procedure',
    },
    {
      displayName: 'Arguments',
      name: 'args',
      type: 'json',
      default: '{}',
      displayOptions: {
        show: {
          operation: ['callProcedure'],
        },
      },
      description: 'Procedure arguments as JSON object',
    },
    {
      displayName: 'Bind Parameters',
      name: 'bindParams',
      type: 'json',
      default: '{}',
      displayOptions: {
        show: {
          operation: ['executeQuery'],
        },
      },
      description: 'Bind parameters as JSON object (e.g. {"dept_id": 10})',
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'Order By',
          name: 'orderBy',
          type: 'string',
          default: '',
          placeholder: 'column1 ASC, column2 DESC',
          description: 'ORDER BY clause',
        },
        {
          displayName: 'Limit',
          name: 'limit',
          type: 'number',
          typeOptions: {
            minValue: 1,
          },
          default: 100,
          description: 'Maximum rows to return',
        },
        {
          displayName: 'Auto Commit',
          name: 'autoCommit',
          type: 'boolean',
          default: true,
          description: 'Whether to auto-commit the transaction',
        },
      ],
    },
  ],
  codex: {
    categories: ['Data & Storage'],
    subcategories: {
      'Data & Storage': ['Databases'],
    },
    alias: ['database', 'db', 'sql', 'rdbms'],
  },
};

export default oracleSqlNode;
