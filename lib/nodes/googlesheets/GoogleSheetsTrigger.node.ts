// lib/nodes/googleSheets/GoogleSheetsTrigger.node.ts
import type { INodeTypeDescription } from '@/lib/ai/tools/n8n/types';

export const googleSheetsTriggerNode: INodeTypeDescription = {
  displayName: 'Google Sheets Trigger',
  name: 'n8n-nodes-base.googleSheetsTrigger',
  icon: 'file:googleSheets.svg',
  group: ['trigger'],
  version: 1,
  subtitle: '={{$parameter["event"]}}',
  description: 'Starts the workflow when Google Sheets events occur',
  defaults: {
    name: 'Google Sheets Trigger',
  },
  inputs: [],
  outputs: ['main'],
  polling: true,
  credentials: [
    {
      name: 'googleSheetsTriggerOAuth2Api',
      required: true,
      displayOptions: {
        show: {
          authentication: ['triggerOAuth2'],
        },
      },
    },
  ],
  properties: [
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'hidden',
      options: [
        {
          name: 'OAuth2 (recommended)',
          value: 'triggerOAuth2',
        },
      ],
      default: 'triggerOAuth2',
    },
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
        },
        {
          displayName: 'By ID',
          name: 'id',
          type: 'string',
        },
      ],
    },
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
      ],
    },
    {
      displayName: 'Trigger On',
      name: 'event',
      type: 'options',
      options: [
        {
          name: 'Row Added',
          value: 'rowAdded',
        },
        {
          name: 'Row Updated',
          value: 'rowUpdate',
        },
        {
          name: 'Row Added or Updated',
          value: 'anyUpdate',
        },
      ],
      default: 'anyUpdate',
      required: true,
      description: 'What event to trigger on',
    },
    {
      displayName: 'Include in Output',
      name: 'includeInOutput',
      type: 'options',
      default: 'new',
      options: [
        { name: 'New Version', value: 'new' },
        { name: 'Old Version', value: 'old' },
        { name: 'Both Versions', value: 'both' },
      ],
      displayOptions: {
        hide: {
          event: ['rowAdded'],
        },
      },
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add option',
      default: {},
      options: [
        {
          displayName: 'Columns to Watch',
          name: 'columnsToWatch',
          type: 'multiOptions',
          typeOptions: {
            loadOptionsDependsOn: ['sheetName.value'],
            loadOptionsMethod: 'getSheetHeaderRowAndSkipEmpty',
          },
          default: [],
          displayOptions: {
            show: {
              '/event': ['anyUpdate', 'rowUpdate'],
            },
          },
        },
        {
          displayName: 'Data Location on Sheet',
          name: 'dataLocationOnSheet',
          type: 'fixedCollection',
          placeholder: 'Select Range',
          default: { values: { rangeDefinition: 'specifyRangeA1' } },
          options: [
            {
              displayName: 'Values',
              name: 'values',
              values: [
                {
                  displayName: 'Range Definition',
                  name: 'rangeDefinition',
                  type: 'options',
                  options: [
                    { name: 'Specify Range (A1 Notation)', value: 'specifyRangeA1' },
                    { name: 'Specify Range (Rows)', value: 'specifyRange' },
                  ],
                  default: 'specifyRangeA1',
                },
                {
                  displayName: 'Header Row',
                  name: 'headerRow',
                  type: 'number',
                  typeOptions: { minValue: 1 },
                  default: 1,
                  displayOptions: {
                    show: { rangeDefinition: ['specifyRange'] },
                  },
                },
                {
                  displayName: 'First Data Row',
                  name: 'firstDataRow',
                  type: 'number',
                  typeOptions: { minValue: 1 },
                  default: 2,
                  displayOptions: {
                    show: { rangeDefinition: ['specifyRange'] },
                  },
                },
                {
                  displayName: 'Range',
                  name: 'range',
                  type: 'string',
                  default: '',
                  placeholder: 'A:Z',
                  displayOptions: {
                    show: { rangeDefinition: ['specifyRangeA1'] },
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
  codex: {
    categories: ['Data & Storage', 'Productivity'],
    alias: ['CSV', 'Spreadsheet', 'GS'],
    resources: {
      primaryDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/trigger-nodes/n8n-nodes-base.googlesheetstrigger/' },
      ],
    },
  },
};

export default googleSheetsTriggerNode;