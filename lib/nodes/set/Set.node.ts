// lib/nodes/set/Set.node.ts
// Set Node - Add or edit fields on an input item
// Based on n8n-nodes-base.set

import type { INodeTypeDescription } from '@/lib/ai/tools/n8n/types';

export const setNode: INodeTypeDescription = {
  displayName: 'Edit Fields (Set)',
  name: 'n8n-nodes-base.set',
  group: ['input'],
  version: [3, 3.1, 3.2, 3.3, 3.4],
  defaultVersion: 3.4,
  description: 'Modify, add, or remove item fields',
  subtitle: '={{$parameter["mode"]}}',
  defaults: {
    name: 'Edit Fields',
  },
  icon: 'fa:pen',
  iconColor: 'blue',
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  properties: [
    // Mode
    {
      displayName: 'Mode',
      name: 'mode',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Manual Mapping',
          value: 'manual',
          description: 'Edit item fields one by one',
          action: 'Edit item fields one by one',
        },
        {
          name: 'JSON',
          value: 'raw',
          description: 'Customize item output with JSON',
          action: 'Customize item output with JSON',
        },
      ],
      default: 'manual',
    },
    // Duplicate Item
    {
      displayName: 'Duplicate Item',
      name: 'duplicateItem',
      type: 'boolean',
      default: false,
      isNodeSetting: true,
      description: 'Whether this item should be duplicated a set number of times',
    },
    {
      displayName: 'Duplicate Item Count',
      name: 'duplicateCount',
      type: 'number',
      default: 0,
      typeOptions: {
        minValue: 0,
      },
      description: 'How many times the item should be duplicated',
      isNodeSetting: true,
      displayOptions: {
        show: {
          duplicateItem: [true],
        },
      },
    },
    // JSON Output (raw mode)
    {
      displayName: 'JSON',
      name: 'jsonOutput',
      type: 'json',
      default: '{}',
      description: 'JSON data to output',
      displayOptions: {
        show: {
          mode: ['raw'],
        },
      },
      typeOptions: {
        rows: 5,
      },
    },
    // Fields (manual mode)
    {
      displayName: 'Fields to Set',
      name: 'fields',
      placeholder: 'Add Field',
      type: 'fixedCollection',
      description: 'Edit item fields',
      typeOptions: {
        multipleValues: true,
        sortable: true,
      },
      displayOptions: {
        show: {
          mode: ['manual'],
        },
      },
      default: {},
      options: [
        {
          name: 'values',
          displayName: 'Values',
          values: [
            {
              displayName: 'Name',
              name: 'name',
              type: 'string',
              default: '',
              placeholder: 'e.g. fieldName',
              description: 'Name of the field to set',
              requiresDataPath: 'single',
            },
            {
              displayName: 'Type',
              name: 'type',
              type: 'options',
              options: [
                { name: 'String', value: 'stringValue' },
                { name: 'Number', value: 'numberValue' },
                { name: 'Boolean', value: 'booleanValue' },
                { name: 'Array', value: 'arrayValue' },
                { name: 'Object', value: 'objectValue' },
              ],
              default: 'stringValue',
              description: 'The type of the field',
            },
            {
              displayName: 'Value',
              name: 'stringValue',
              type: 'string',
              default: '',
              displayOptions: {
                show: {
                  type: ['stringValue'],
                },
              },
              description: 'The string value to set',
            },
            {
              displayName: 'Value',
              name: 'numberValue',
              type: 'number',
              default: 0,
              displayOptions: {
                show: {
                  type: ['numberValue'],
                },
              },
              description: 'The number value to set',
            },
            {
              displayName: 'Value',
              name: 'booleanValue',
              type: 'boolean',
              default: false,
              displayOptions: {
                show: {
                  type: ['booleanValue'],
                },
              },
              description: 'The boolean value to set',
            },
            {
              displayName: 'Value',
              name: 'arrayValue',
              type: 'json',
              default: '[]',
              displayOptions: {
                show: {
                  type: ['arrayValue'],
                },
              },
              description: 'The array value to set',
            },
            {
              displayName: 'Value',
              name: 'objectValue',
              type: 'json',
              default: '={}',
              displayOptions: {
                show: {
                  type: ['objectValue'],
                },
              },
              description: 'The object value to set',
            },
          ],
        },
      ],
    },
    // Include Other Input Fields
    {
      displayName: 'Include Other Input Fields',
      name: 'includeOtherFields',
      type: 'boolean',
      default: false,
      description: "Whether to pass to the output all the input fields (along with the fields set in 'Fields to Set')",
    },
    // Input Fields to Include
    {
      displayName: 'Input Fields to Include',
      name: 'include',
      type: 'options',
      description: 'How to select the fields you want to include in your output items',
      default: 'all',
      displayOptions: {
        show: {
          includeOtherFields: [true],
        },
      },
      options: [
        {
          name: 'All',
          value: 'all',
          description: 'Include all unchanged fields from the input',
        },
        {
          name: 'Selected',
          value: 'selected',
          description: 'Include the fields listed in the parameter "Fields to Include"',
        },
        {
          name: 'All Except',
          value: 'except',
          description: 'Exclude the fields listed in the parameter "Fields to Exclude"',
        },
      ],
    },
    // Fields to Include
    {
      displayName: 'Fields to Include',
      name: 'includeFields',
      type: 'string',
      default: '',
      placeholder: 'e.g. fieldToInclude1,fieldToInclude2',
      description: 'Comma-separated list of the field names you want to include in the output',
      requiresDataPath: 'multiple',
      displayOptions: {
        show: {
          include: ['selected'],
          includeOtherFields: [true],
        },
      },
    },
    // Fields to Exclude
    {
      displayName: 'Fields to Exclude',
      name: 'excludeFields',
      type: 'string',
      default: '',
      placeholder: 'e.g. fieldToExclude1,fieldToExclude2',
      description: 'Comma-separated list of the field names you want to exclude from the output',
      requiresDataPath: 'multiple',
      displayOptions: {
        show: {
          include: ['except'],
          includeOtherFields: [true],
        },
      },
    },
    // Options
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'Strip Binary Data',
          name: 'stripBinary',
          type: 'boolean',
          default: true,
          description: 'Whether binary data should be stripped from the input item',
          displayOptions: {
            show: {
              '/includeOtherFields': [true],
            },
          },
        },
        {
          displayName: 'Ignore Type Conversion Errors',
          name: 'ignoreConversionErrors',
          type: 'boolean',
          default: false,
          description: 'Whether to ignore field type errors and apply a less strict type conversion',
          displayOptions: {
            show: {
              '/mode': ['manual'],
            },
          },
        },
        {
          displayName: 'Support Dot Notation',
          name: 'dotNotation',
          type: 'boolean',
          default: true,
          description: 'Whether to use dot-notation in property names. "a.b" will set property "b" underneath "a".',
        },
      ],
    },
  ],
  codex: {
    categories: ['Core Nodes'],
    subcategories: {
      'Core Nodes': ['Data Transformation'],
    },
    alias: ['Set', 'JS', 'JSON', 'Filter', 'Transform', 'Map'],
    resources: {
      primaryDocumentation: [
        {
          url: 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.set/',
        },
      ],
    },
  },
};