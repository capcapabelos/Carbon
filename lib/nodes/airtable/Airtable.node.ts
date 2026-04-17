// lib/nodes/airtable/Airtable.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const airtableNode: INodeTypeDescription = {
  displayName: 'Airtable',
  name: 'airtable',
  icon: 'file:airtable.svg',
  group: ['input'],
  version: [1, 2, 2.1],
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Read, update, write and delete data from Airtable',
  defaults: {
    name: 'Airtable',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'airtableTokenApi',
      required: true,
      displayOptions: {
        show: {
          authentication: ['airtableTokenApi'],
        },
      },
    },
    {
      name: 'airtableOAuth2Api',
      required: true,
      displayOptions: {
        show: {
          authentication: ['airtableOAuth2Api'],
        },
      },
    },
  ],
  properties: [
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'options',
      options: [
        {
          name: 'Access Token',
          value: 'airtableTokenApi',
        },
        {
          name: 'OAuth2',
          value: 'airtableOAuth2Api',
        },
      ],
      default: 'airtableTokenApi',
    },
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
          name: 'Delete',
          value: 'delete',
          description: 'Delete a record',
          action: 'Delete a record',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a record',
          action: 'Get a record',
        },
        {
          name: 'Get Many',
          value: 'getMany',
          description: 'Get many records',
          action: 'Get many records',
        },
        {
          name: 'Search',
          value: 'search',
          description: 'Search records using a formula',
          action: 'Search records',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update a record',
          action: 'Update a record',
        },
        {
          name: 'Upsert',
          value: 'upsert',
          description: 'Create or update a record',
          action: 'Upsert a record',
        },
      ],
      default: 'getMany',
    },
    {
      displayName: 'Base',
      name: 'base',
      type: 'resourceLocator',
      default: { mode: 'list', value: '' },
      required: true,
      description: 'The Airtable base to operate on',
      modes: [
        {
          displayName: 'From List',
          name: 'list',
          type: 'list',
          typeOptions: {
            searchListMethod: 'baseSearch',
            searchable: true,
          },
        },
        {
          displayName: 'By URL',
          name: 'url',
          type: 'string',
          placeholder: 'https://airtable.com/appXXX/tblXXX/viwXXX',
        },
        {
          displayName: 'By ID',
          name: 'id',
          type: 'string',
          placeholder: 'appXXX',
        },
      ],
    },
    {
      displayName: 'Table',
      name: 'table',
      type: 'resourceLocator',
      default: { mode: 'list', value: '' },
      required: true,
      description: 'The Airtable table to operate on',
      modes: [
        {
          displayName: 'From List',
          name: 'list',
          type: 'list',
          typeOptions: {
            searchListMethod: 'tableSearch',
            searchable: true,
          },
        },
        {
          displayName: 'By URL',
          name: 'url',
          type: 'string',
          placeholder: 'https://airtable.com/appXXX/tblXXX',
        },
        {
          displayName: 'By ID',
          name: 'id',
          type: 'string',
          placeholder: 'tblXXX',
        },
      ],
    },
    {
      displayName: 'Record ID',
      name: 'recordId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          operation: ['get', 'delete', 'update'],
        },
      },
      description: 'ID of the record',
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
          operation: ['create', 'update', 'upsert'],
        },
      },
      description: 'Fields to set on the record',
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'Typecast',
          name: 'typecast',
          type: 'boolean',
          default: false,
          description: 'Whether to automatically convert field values to the appropriate type',
        },
        {
          displayName: 'Limit',
          name: 'limit',
          type: 'number',
          default: 50,
          description: 'Max number of results to return',
          typeOptions: {
            minValue: 1,
          },
        },
        {
          displayName: 'View',
          name: 'view',
          type: 'string',
          default: '',
          description: 'The name or ID of a view in the table',
        },
        {
          displayName: 'Filter By Formula',
          name: 'filterByFormula',
          type: 'string',
          default: '',
          description: 'A formula used to filter records',
        },
      ],
    },
  ],
  codex: {
    categories: ['Data & Storage'],
    subcategories: {
      'Data & Storage': ['Databases'],
    },
    alias: ['database', 'spreadsheet', 'table', 'base'],
  },
};

export default airtableNode;
