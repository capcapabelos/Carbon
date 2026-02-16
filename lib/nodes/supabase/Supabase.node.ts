// lib/nodes/supabase/Supabase.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const supabaseNode: INodeTypeDescription = {
  displayName: 'Supabase',
  name: 'n8n-nodes-base.supabase',
  icon: 'file:supabase.svg',
  group: ['input'],
  version: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Add, get, delete and update data in a table',
  defaults: {
    name: 'Supabase',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'supabaseApi',
      required: true,
    },
  ],
  properties: [
    {
      displayName: 'Use Custom Schema',
      name: 'useCustomSchema',
      type: 'boolean',
      default: false,
      noDataExpression: true,
      description: 'Whether to use a database schema different from the default "public" schema',
    },
    {
      displayName: 'Schema',
      name: 'schema',
      type: 'string',
      default: 'public',
      noDataExpression: false,
      displayOptions: {
        show: { useCustomSchema: [true] },
      },
      description: 'Name of database schema to use for table',
    },
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        { name: 'Row', value: 'row' },
      ],
      default: 'row',
    },
    // Row Operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: { resource: ['row'] },
      },
      options: [
        { name: 'Create', value: 'create', description: 'Create a new row', action: 'Create a row' },
        { name: 'Delete', value: 'delete', description: 'Delete a row', action: 'Delete a row' },
        { name: 'Get', value: 'get', description: 'Get a row', action: 'Get a row' },
        { name: 'Get Many', value: 'getAll', description: 'Get many rows', action: 'Get many rows' },
        { name: 'Update', value: 'update', description: 'Update a row', action: 'Update a row' },
      ],
      default: 'create',
    },
    // Table Name
    {
      displayName: 'Table Name or ID',
      name: 'tableId',
      type: 'options',
      typeOptions: {
        loadOptionsMethod: 'getTables',
        loadOptionsDependsOn: ['useCustomSchema', 'schema'],
      },
      required: true,
      displayOptions: {
        show: {
          resource: ['row'],
          operation: ['create', 'delete', 'get', 'getAll', 'update'],
        },
      },
      default: '',
      description: 'Choose from the list, or specify an ID using an expression',
    },
    // Data to Send
    {
      displayName: 'Data to Send',
      name: 'dataToSend',
      type: 'options',
      options: [
        { name: 'Auto-Map Input Data to Columns', value: 'autoMapInputData', description: 'Use when node input properties match destination column names' },
        { name: 'Define Below for Each Column', value: 'defineBelow', description: 'Set the value for each destination column' },
      ],
      displayOptions: {
        show: {
          resource: ['row'],
          operation: ['create', 'update'],
        },
      },
      default: 'defineBelow',
    },
    // Inputs to Ignore
    {
      displayName: 'Inputs to Ignore',
      name: 'inputsToIgnore',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['row'],
          operation: ['create', 'update'],
          dataToSend: ['autoMapInputData'],
        },
      },
      default: '',
      placeholder: 'Enter properties...',
      description: 'List of input properties to avoid sending, separated by commas',
    },
    // Fields to Send
    {
      displayName: 'Fields to Send',
      name: 'fieldsUi',
      placeholder: 'Add Field',
      type: 'fixedCollection',
      typeOptions: {
        multipleValueButtonText: 'Add Field to Send',
        multipleValues: true,
      },
      displayOptions: {
        show: {
          resource: ['row'],
          operation: ['create', 'update'],
          dataToSend: ['defineBelow'],
        },
      },
      default: {},
      options: [
        {
          displayName: 'Field',
          name: 'fieldValues',
          values: [
            {
              displayName: 'Field Name or ID',
              name: 'fieldId',
              type: 'options',
              typeOptions: {
                loadOptionsMethod: 'getTableColumns',
                loadOptionsDependsOn: ['tableId'],
              },
              default: '',
              description: 'Choose from the list, or specify an ID using an expression',
            },
            {
              displayName: 'Field Value',
              name: 'fieldValue',
              type: 'string',
              default: '',
            },
          ],
        },
      ],
    },
    // Filter Type
    {
      displayName: 'Filter Type',
      name: 'filterType',
      type: 'options',
      options: [
        { name: 'Manual', value: 'manual' },
        { name: 'String', value: 'string' },
      ],
      displayOptions: {
        show: {
          resource: ['row'],
          operation: ['delete', 'getAll', 'update'],
        },
      },
      default: 'manual',
    },
    // Match Type
    {
      displayName: 'Match Type',
      name: 'matchType',
      type: 'options',
      options: [
        { name: 'Any Select Condition', value: 'anyFilter' },
        { name: 'All Select Conditions', value: 'allFilters' },
      ],
      displayOptions: {
        show: {
          resource: ['row'],
          operation: ['delete', 'getAll', 'update'],
          filterType: ['manual'],
        },
      },
      default: 'allFilters',
    },
    // Filters
    {
      displayName: 'Select Conditions',
      name: 'filters',
      type: 'fixedCollection',
      typeOptions: {
        multipleValues: true,
      },
      displayOptions: {
        show: {
          resource: ['row'],
          operation: ['delete', 'get', 'getAll', 'update'],
          filterType: ['manual'],
        },
      },
      default: {},
      placeholder: 'Add Condition',
      options: [
        {
          displayName: 'Conditions',
          name: 'conditions',
          values: [
            {
              displayName: 'Name or ID',
              name: 'keyName',
              type: 'options',
              typeOptions: {
                loadOptionsMethod: 'getTableColumns',
                loadOptionsDependsOn: ['tableId'],
              },
              default: '',
              description: 'Choose from the list, or specify an ID using an expression',
            },
            {
              displayName: 'Condition',
              name: 'condition',
              type: 'options',
              options: [
                { name: 'Equals', value: 'eq' },
                { name: 'Not Equals', value: 'neq' },
                { name: 'Greater Than', value: 'gt' },
                { name: 'Greater Than or Equal', value: 'gte' },
                { name: 'Less Than', value: 'lt' },
                { name: 'Less Than or Equal', value: 'lte' },
                { name: 'Like', value: 'like' },
                { name: 'ILike', value: 'ilike' },
                { name: 'Is', value: 'is' },
                { name: 'In', value: 'in' },
              ],
              default: 'eq',
            },
            {
              displayName: 'Value',
              name: 'keyValue',
              type: 'string',
              default: '',
            },
          ],
        },
      ],
    },
    // Filter String
    {
      displayName: 'Filter String',
      name: 'filterString',
      type: 'string',
      displayOptions: {
        show: {
          resource: ['row'],
          operation: ['delete', 'getAll', 'update'],
          filterType: ['string'],
        },
      },
      default: '',
      placeholder: 'column_name=eq.value',
      description: 'PostgREST filter string',
    },
    // Return All
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['row'],
          operation: ['getAll'],
        },
      },
      default: false,
      description: 'Whether to return all results or only up to a given limit',
    },
    // Limit
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      displayOptions: {
        show: {
          resource: ['row'],
          operation: ['getAll'],
          returnAll: [false],
        },
      },
      typeOptions: { minValue: 1 },
      default: 50,
      description: 'Max number of results to return',
    },
  ],
  codex: {
    categories: ['Data & Storage'],
    resources: {
      primaryDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.supabase/' },
      ],
      credentialDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/credentials/supabase/' },
      ],
    },
  },
};

export default supabaseNode;