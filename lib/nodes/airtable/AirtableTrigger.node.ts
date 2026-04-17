// lib/nodes/airtable/AirtableTrigger.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const airtableTriggerNode: INodeTypeDescription = {
  displayName: 'Airtable Trigger',
  name: 'airtableTrigger',
  icon: 'file:airtable.svg',
  group: ['trigger'],
  version: 1,
  subtitle: '={{$parameter["event"]}}',
  description: 'Triggers when Airtable records are created or updated',
  defaults: {
    name: 'Airtable Trigger',
  },
  inputs: [],
  outputs: ['main'],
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
  polling: true,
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
      displayName: 'Base',
      name: 'base',
      type: 'resourceLocator',
      default: { mode: 'list', value: '' },
      required: true,
      description: 'The Airtable base to monitor',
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
      description: 'The Airtable table to monitor',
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
          displayName: 'By ID',
          name: 'id',
          type: 'string',
          placeholder: 'tblXXX',
        },
      ],
    },
    {
      displayName: 'Trigger Field',
      name: 'triggerField',
      type: 'string',
      default: 'Last Modified',
      required: true,
      description: 'A date/time field that tracks when records are modified',
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'Filter By Formula',
          name: 'filterByFormula',
          type: 'string',
          default: '',
          description: 'Only trigger for records matching this formula',
        },
        {
          displayName: 'View',
          name: 'view',
          type: 'string',
          default: '',
          description: 'Only trigger for records in this view',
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

export default airtableTriggerNode;
