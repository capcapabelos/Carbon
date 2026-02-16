// lib/nodes/googleSheets/GoogleSheets.node.ts
import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const googleSheetsNode: INodeTypeDescription = {
  displayName: 'Google Sheets',
  name: 'n8n-nodes-base.googleSheets',
  icon: 'file:googleSheets.svg',
  group: ['input', 'output'],
  version: [1, 2, 3, 4, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7],
  defaultVersion: 4.7,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Read, update and write data to Google Sheets',
  defaults: {
    name: 'Google Sheets',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'googleSheetsOAuth2Api',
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
          name: 'Document',
          value: 'document',
          description: 'Operations on the spreadsheet document',
        },
        {
          name: 'Sheet Within Document',
          value: 'sheet',
          description: 'Operations on a sheet',
        },
      ],
      default: 'sheet',
    },
    // Document Operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['document'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Create a new spreadsheet',
          action: 'Create a spreadsheet',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a spreadsheet',
          action: 'Delete a spreadsheet',
        },
      ],
      default: 'create',
    },
    // Sheet Operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['sheet'],
        },
      },
      options: [
        {
          name: 'Append or Update Row',
          value: 'appendOrUpdate',
          description: 'Append a new row or update an existing one',
          action: 'Append or update row in sheet',
        },
        {
          name: 'Append Row',
          value: 'append',
          description: 'Append a new row to the sheet',
          action: 'Append row to sheet',
        },
        {
          name: 'Clear',
          value: 'clear',
          description: 'Clear data from a sheet',
          action: 'Clear sheet',
        },
        {
          name: 'Create',
          value: 'create',
          description: 'Create a new sheet',
          action: 'Create sheet',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a sheet',
          action: 'Delete sheet',
        },
        {
          name: 'Delete Rows or Columns',
          value: 'remove',
          description: 'Delete rows or columns from a sheet',
          action: 'Delete rows or columns',
        },
        {
          name: 'Get Many Rows',
          value: 'read',
          description: 'Read all rows in a sheet',
          action: 'Get many rows from sheet',
        },
        {
          name: 'Update Row',
          value: 'update',
          description: 'Update an existing row',
          action: 'Update row in sheet',
        },
      ],
      default: 'read',
    },
    // Document ID
    {
      displayName: 'Document',
      name: 'documentId',
      type: 'resourceLocator',
      default: { mode: 'list', value: '' },
      required: true,
      modes: [
        {
          displayName: 'From List',
          name: 'list',
          type: 'list',
          typeOptions: {
            searchListMethod: 'spreadSheetsSearch',
            searchable: true,
          },
        },
        {
          displayName: 'By URL',
          name: 'url',
          type: 'string',
          placeholder: 'https://docs.google.com/spreadsheets/d/...',
        },
        {
          displayName: 'By ID',
          name: 'id',
          type: 'string',
          placeholder: '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms',
        },
      ],
      description: 'The Google Sheets spreadsheet',
    },
    // Sheet Name
    {
      displayName: 'Sheet',
      name: 'sheetName',
      type: 'resourceLocator',
      default: { mode: 'list', value: '' },
      required: true,
      typeOptions: {
        loadOptionsDependsOn: ['documentId.value'],
      },
      modes: [
        {
          displayName: 'From List',
          name: 'list',
          type: 'list',
          typeOptions: {
            searchListMethod: 'sheetsSearch',
            searchable: false,
          },
        },
        {
          displayName: 'By URL',
          name: 'url',
          type: 'string',
        },
        {
          displayName: 'By ID',
          name: 'id',
          type: 'string',
        },
        {
          displayName: 'By Name',
          name: 'name',
          type: 'string',
          placeholder: 'Sheet1',
        },
      ],
      displayOptions: {
        show: {
          resource: ['sheet'],
        },
      },
      description: 'The sheet within the document',
    },
    // Title for create
    {
      displayName: 'Title',
      name: 'title',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['document'],
          operation: ['create'],
        },
      },
      description: 'The title of the new spreadsheet',
    },
    // Columns
    {
      displayName: 'Mapping Column Mode',
      name: 'mappingColumnMode',
      type: 'options',
      options: [
        {
          name: 'Map Each Column Manually',
          value: 'manual',
        },
        {
          name: 'Map Automatically',
          value: 'auto',
          description: 'Map data based on column names',
        },
        {
          name: 'Raw Data',
          value: 'raw',
          description: 'Send raw array data',
        },
      ],
      default: 'auto',
      displayOptions: {
        show: {
          resource: ['sheet'],
          operation: ['append', 'appendOrUpdate', 'update'],
        },
      },
    },
    // Options
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add option',
      default: {},
      options: [
        {
          displayName: 'Cell Format',
          name: 'cellFormat',
          type: 'options',
          options: [
            { name: 'Let Google Decide', value: 'USER_ENTERED' },
            { name: 'As Provided', value: 'RAW' },
          ],
          default: 'USER_ENTERED',
          description: 'How the input data should be interpreted',
        },
        {
          displayName: 'Data Location on Sheet',
          name: 'dataLocationOnSheet',
          type: 'fixedCollection',
          placeholder: 'Select Range',
          default: {},
          options: [
            {
              displayName: 'Values',
              name: 'values',
              values: [
                {
                  displayName: 'Header Row',
                  name: 'headerRow',
                  type: 'number',
                  typeOptions: { minValue: 1 },
                  default: 1,
                  description: 'Row index containing column headers',
                },
                {
                  displayName: 'First Data Row',
                  name: 'firstDataRow',
                  type: 'number',
                  typeOptions: { minValue: 1 },
                  default: 2,
                  description: 'First row containing actual data',
                },
              ],
            },
          ],
        },
        {
          displayName: 'Range',
          name: 'range',
          type: 'string',
          default: '',
          placeholder: 'A:Z',
          description: 'The range to read from or write to (e.g., A1:Z100)',
        },
        {
          displayName: 'Value Render Mode',
          name: 'valueRenderMode',
          type: 'options',
          options: [
            { name: 'Formatted Value', value: 'FORMATTED_VALUE' },
            { name: 'Formula', value: 'FORMULA' },
            { name: 'Unformatted Value', value: 'UNFORMATTED_VALUE' },
          ],
          default: 'UNFORMATTED_VALUE',
          description: 'How values should be rendered in the output',
        },
      ],
    },
  ],
  codex: {
    categories: ['Data & Storage', 'Productivity'],
    alias: ['CSV', 'Sheet', 'Spreadsheet', 'GS'],
    resources: {
      primaryDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.googlesheets/' },
      ],
      credentialDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/credentials/google/oauth-single-service/' },
      ],
    },
  },
};

export default googleSheetsNode;