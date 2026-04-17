// lib/nodes/microsoft-sql/MicrosoftSql.node.ts

import type {
  INodeTypeDescription,
  INodeProperties,
} from '@/lib/canvas/types/index';

const operationOptions: INodeProperties = {
  displayName: 'Operation',
  name: 'operation',
  type: 'options',
  noDataExpression: true,
  options: [
    {
      name: 'Execute Query',
      value: 'executeQuery',
      description: 'Execute an SQL query',
      action: 'Execute a SQL query',
    },
    {
      name: 'Insert',
      value: 'insert',
      description: 'Insert rows in database',
      action: 'Insert rows in database',
    },
    {
      name: 'Update',
      value: 'update',
      description: 'Update rows in database',
      action: 'Update rows in database',
    },
    {
      name: 'Delete',
      value: 'delete',
      description: 'Delete rows in database',
      action: 'Delete rows in database',
    },
  ],
  default: 'executeQuery',
};

const executeQueryFields: INodeProperties[] = [
  {
    displayName: 'Query',
    name: 'query',
    type: 'string',
    noDataExpression: true,
    typeOptions: {
      editor: 'sqlEditor',
      sqlDialect: 'MSSQL',
      rows: 5,
    },
    displayOptions: {
      show: {
        operation: ['executeQuery'],
      },
    },
    default: '',
    placeholder: 'SELECT id, name FROM product WHERE id < 40',
    required: true,
    description: 'The SQL query to execute',
  },
];

const insertFields: INodeProperties[] = [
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
    description: 'Name of the table in which to insert data to',
  },
  {
    displayName: 'Columns',
    name: 'columns',
    type: 'string',
    requiresDataPath: 'multiple',
    displayOptions: {
      show: {
        operation: ['insert'],
      },
    },
    default: '',
    placeholder: 'id,name,description',
    required: true,
    description: 'Comma-separated list of the properties which should be used as columns for the new rows',
  },
];

const updateFields: INodeProperties[] = [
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
    description: 'Name of the table in which to update data in',
  },
  {
    displayName: 'Update Key',
    name: 'updateKey',
    type: 'string',
    requiresDataPath: 'single',
    displayOptions: {
      show: {
        operation: ['update'],
      },
    },
    default: 'id',
    required: true,
    description: 'Name of the property which decides which rows in the database should be updated. Normally that would be "id".',
  },
  {
    displayName: 'Columns',
    name: 'columns',
    type: 'string',
    requiresDataPath: 'multiple',
    displayOptions: {
      show: {
        operation: ['update'],
      },
    },
    default: '',
    placeholder: 'name,description',
    required: true,
    description: 'Comma-separated list of the properties which should be used as columns for rows to update',
  },
];

const deleteFields: INodeProperties[] = [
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
    description: 'Name of the table in which to delete data',
  },
  {
    displayName: 'Delete Key',
    name: 'deleteKey',
    type: 'string',
    requiresDataPath: 'single',
    displayOptions: {
      show: {
        operation: ['delete'],
      },
    },
    default: 'id',
    required: true,
    description: 'Name of the property which decides which rows in the database should be deleted. Normally that would be "id".',
  },
];

export const microsoftSqlNode: INodeTypeDescription = {
  displayName: 'Microsoft SQL',
  name: 'microsoftSql',
  icon: 'file:mssql.svg',
  group: ['input'],
  version: 1,
  description: 'Get, add and update data in Microsoft SQL',
  defaults: {
    name: 'Microsoft SQL',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  parameterPane: 'wide',
  credentials: [
    {
      name: 'microsoftSql',
      required: true,
    },
  ],
  properties: [
    operationOptions,
    ...executeQueryFields,
    ...insertFields,
    ...updateFields,
    ...deleteFields,
  ],
};
