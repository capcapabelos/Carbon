import type { INodeTypeDescription } from '@/lib/ai/tools/n8n/types';

export const microsoftExcelNode: INodeTypeDescription = {
  displayName: 'Microsoft Excel 365',
  name: 'n8n-nodes-base.microsoftExcel',
  icon: 'file:excel.svg',
  group: ['input'],
  version: [1, 2, 2.1, 2.2],
  defaultVersion: 2.2,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Consume Microsoft Excel API',
  defaults: {
    name: 'Microsoft Excel 365',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'microsoftExcelOAuth2Api',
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
          name: 'Table',
          value: 'table',
        },
        {
          name: 'Workbook',
          value: 'workbook',
        },
        {
          name: 'Worksheet',
          value: 'worksheet',
        },
      ],
      default: 'worksheet',
    },
    // ==================== WORKBOOK OPERATIONS ====================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['workbook'],
        },
      },
      options: [
        {
          name: 'Add Worksheet',
          value: 'addWorksheet',
          description: 'Add a new worksheet to a workbook',
          action: 'Add worksheet to workbook',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many workbooks',
          action: 'Get many workbooks',
        },
      ],
      default: 'getAll',
    },
    // ==================== WORKSHEET OPERATIONS ====================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['worksheet'],
        },
      },
      options: [
        {
          name: 'Append',
          value: 'append',
          description: 'Append data to a worksheet',
          action: 'Append data to worksheet',
        },
        {
          name: 'Clear',
          value: 'clear',
          description: 'Clear data from a worksheet',
          action: 'Clear data from worksheet',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a worksheet',
          action: 'Delete worksheet',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many worksheets',
          action: 'Get many worksheets',
        },
        {
          name: 'Read Rows',
          value: 'readRows',
          description: 'Read rows from a worksheet',
          action: 'Read rows from worksheet',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update rows in a worksheet',
          action: 'Update rows in worksheet',
        },
        {
          name: 'Upsert',
          value: 'upsert',
          description: 'Append or update rows in a worksheet',
          action: 'Upsert rows in worksheet',
        },
      ],
      default: 'readRows',
    },
    // ==================== TABLE OPERATIONS ====================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['table'],
        },
      },
      options: [
        {
          name: 'Add Row',
          value: 'addRow',
          description: 'Add rows to a table',
          action: 'Add rows to table',
        },
        {
          name: 'Convert to Range',
          value: 'convertToRange',
          description: 'Convert a table to a range',
          action: 'Convert table to range',
        },
        {
          name: 'Delete Row',
          value: 'deleteRow',
          description: 'Delete a row from a table',
          action: 'Delete row from table',
        },
        {
          name: 'Get Columns',
          value: 'getColumns',
          description: 'Retrieve a list of table columns',
          action: 'Get columns from table',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many tables',
          action: 'Get many tables',
        },
        {
          name: 'Get Rows',
          value: 'getRows',
          description: 'Retrieve a list of table rows',
          action: 'Get rows from table',
        },
        {
          name: 'Lookup',
          value: 'lookup',
          description: 'Look for a specific column value and return the matching row',
          action: 'Lookup row in table',
        },
      ],
      default: 'getRows',
    },
    // ==================== COMMON FIELDS ====================
    // Workbook (All operations)
    {
      displayName: 'Workbook',
      name: 'workbook',
      type: 'resourceLocator',
      default: { mode: 'list', value: '' },
      required: true,
      modes: [
        {
          displayName: 'From List',
          name: 'list',
          type: 'list',
          typeOptions: {
            searchListMethod: 'getWorkbooks',
            searchable: true,
          },
        },
        {
          displayName: 'By URL',
          name: 'url',
          type: 'string',
          extractValue: {
            type: 'regex',
            regex: 'https:\\/\\/[^/]+\\/[^/]+\\/[^/]+\\/([^/?]+)',
          },
          // Se eliminó el bloque 'validation' porque no existe en el tipo INodePropertyResourceMode
        },
        {
          displayName: 'By ID',
          name: 'id',
          type: 'string',
          placeholder: 'e.g. 01FUWX3BQ4ATCOZNR265GLA6IJJ2ANHRGE',
        },
      ],
      description: 'The workbook to use',
    },
    // Worksheet (for worksheet and table operations)
    {
      displayName: 'Worksheet',
      name: 'worksheet',
      type: 'resourceLocator',
      default: { mode: 'list', value: '' },
      required: true,
      displayOptions: {
        show: {
          resource: ['worksheet', 'table'],
        },
        hide: {
          operation: ['getAll'],
          resource: ['worksheet'],
        },
      },
      modes: [
        {
          displayName: 'From List',
          name: 'list',
          type: 'list',
          typeOptions: {
            searchListMethod: 'getWorksheets',
            searchable: true,
          },
        },
        {
          displayName: 'By Name',
          name: 'name',
          type: 'string',
          placeholder: 'e.g. Sheet1',
        },
        {
          displayName: 'By ID',
          name: 'id',
          type: 'string',
          placeholder: 'e.g. {00000000-0001-0000-0000-000000000000}',
        },
      ],
      description: 'The worksheet to use',
    },
    // Table (for table operations)
    {
      displayName: 'Table',
      name: 'table',
      type: 'resourceLocator',
      default: { mode: 'list', value: '' },
      required: true,
      displayOptions: {
        show: {
          resource: ['table'],
        },
        hide: {
          operation: ['getAll'],
        },
      },
      modes: [
        {
          displayName: 'From List',
          name: 'list',
          type: 'list',
          typeOptions: {
            searchListMethod: 'getTables',
            searchable: true,
          },
        },
        {
          displayName: 'By Name',
          name: 'name',
          type: 'string',
          placeholder: 'e.g. Table1',
        },
        {
          displayName: 'By ID',
          name: 'id',
          type: 'string',
          placeholder: 'e.g. {00000000-0001-0000-0000-000000000000}',
        },
      ],
      description: 'The table to use',
    },
    // Range for Read/Write operations
    {
      displayName: 'Range',
      name: 'range',
      type: 'string',
      default: '',
      placeholder: 'e.g. A1:B10',
      displayOptions: {
        show: {
          resource: ['worksheet'],
          operation: ['readRows', 'clear'],
        },
      },
      description: 'The range of cells to read/clear. If not specified, will read all data.',
    },
    // Data Mode
    {
      displayName: 'Data Mode',
      name: 'dataMode',
      type: 'options',
      options: [
        {
          name: 'Auto-Map Input Data to Columns',
          value: 'autoMap',
          description: 'Use when node input properties match destination column names',
        },
        {
          name: 'Map Each Column Manually',
          value: 'manual',
          description: 'Set the value for each column manually',
        },
        {
          name: 'Raw',
          value: 'raw',
          description: 'Send raw data as an array of arrays',
        },
      ],
      default: 'autoMap',
      displayOptions: {
        show: {
          resource: ['worksheet', 'table'],
          operation: ['append', 'update', 'upsert', 'addRow'],
        },
      },
      description: 'How to map input data to spreadsheet columns',
    },
    // Column To Match On (for update/upsert)
    {
      displayName: 'Column to Match On',
      name: 'columnToMatchOn',
      type: 'options',
      typeOptions: {
        loadOptionsMethod: 'getWorksheetColumnRow',
      },
      default: '',
      displayOptions: {
        show: {
          resource: ['worksheet'],
          operation: ['update', 'upsert'],
        },
      },
      description: 'The column to match on. Used to find the correct row to update.',
    },
    // Value of Column to Match On
    {
      displayName: 'Value of Column to Match On',
      name: 'valueToMatchOn',
      type: 'string',
      default: '',
      displayOptions: {
        show: {
          resource: ['worksheet'],
          operation: ['update', 'upsert'],
        },
      },
      description: 'Rows with a value in the specified column that matches this value will be updated',
    },
    // Return All
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      displayOptions: {
        show: {
          operation: ['getAll', 'readRows', 'getRows'],
        },
      },
      description: 'Whether to return all results or only up to a given limit',
    },
    // Limit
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
          operation: ['getAll', 'readRows', 'getRows'],
          returnAll: [false],
        },
      },
      description: 'Max number of results to return',
    },
    // Options
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          resource: ['worksheet'],
          operation: ['readRows', 'append', 'update', 'upsert'],
        },
      },
      options: [
        {
          displayName: 'Data Location on Sheet',
          name: 'dataLocationOnSheet',
          type: 'fixedCollection',
          placeholder: 'Add Data Location',
          default: { values: {} },
          options: [
            {
              displayName: 'Values',
              name: 'values',
              values: [
                {
                  displayName: 'Header Row',
                  name: 'headerRow',
                  type: 'number',
                  default: 1,
                  description: 'Row index where the header row is located (1-indexed)',
                },
                {
                  displayName: 'First Data Row',
                  name: 'firstDataRow',
                  type: 'number',
                  default: 2,
                  description: 'Row index where the first data row is located (1-indexed)',
                },
              ],
            },
          ],
          description: 'Specify where the header and data rows are located on the sheet',
        },
        {
          displayName: 'RAW Data',
          name: 'rawData',
          type: 'boolean',
          default: false,
          description: 'Whether to return the data exactly in the way it got received from the API',
        },
      ],
    },
  ],
  codex: {
    categories: ['Data & Storage', 'Productivity'],
    subcategories: {
      Productivity: ['Spreadsheets'],
      'Data & Storage': ['Spreadsheets'],
    },
    alias: ['excel', 'sheet', 'csv', 'spreadsheet', 'microsoft', 'xlsx', 'xls'],
    resources: {
      primaryDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.microsoftexcel/' },
      ],
      credentialDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/credentials/microsoft/' },
      ],
    },
  },
};

export default microsoftExcelNode;