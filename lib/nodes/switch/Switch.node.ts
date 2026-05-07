// lib/nodes/switch/Switch.node.ts
// Switch Node - Route items depending on defined expression or rules
// Based on n8n-nodes-base.switch (v3)

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const switchNode: INodeTypeDescription = {
  displayName: 'Switch',
  name: 'n8n-nodes-base.switch',
  group: ['transform'],
  version: [3, 3.1, 3.2, 3.3, 3.4],
  defaultVersion: 3.4,
  description: 'Route items depending on defined expression or rules',
  subtitle: '={{$parameter["mode"]}}',
  defaults: {
    name: 'Switch',
    color: '#506000',
  },
  icon: 'fa:map-signs',
  iconColor: 'light-blue',
  inputs: ['main'],
  outputs: ['main', 'main', 'main', 'main'],
  properties: [
    // Mode
    {
      displayName: 'Mode',
      name: 'mode',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Rules',
          value: 'rules',
          description: 'Build a matching rule for each output',
        },
        {
          name: 'Expression',
          value: 'expression',
          description: 'Write an expression to return the output index',
        },
      ],
      default: 'rules',
      description: 'How data should be routed',
    },
    // Number of Outputs (expression mode)
    {
      displayName: 'Number of Outputs',
      name: 'numberOutputs',
      type: 'number',
      noDataExpression: true,
      displayOptions: {
        show: {
          mode: ['expression'],
        },
      },
      default: 4,
      description: 'How many outputs to create',
    },
    // Output Index (expression mode)
    {
      displayName: 'Output Index',
      name: 'output',
      type: 'number',
      hint: 'The index to route the item to, starts at 0',
      displayOptions: {
        show: {
          mode: ['expression'],
        },
      },
      default: '={{}}',
      description: 'The output index to send the input item to. Use an expression to calculate which input item should be routed to which output. The expression must return a number.',
    },
    // Routing Rules (rules mode)
    {
      displayName: 'Routing Rules',
      name: 'rules',
      placeholder: 'Add Routing Rule',
      type: 'fixedCollection',
      typeOptions: {
        multipleValues: true,
        sortable: true,
      },
      default: {
        values: [
          {
            conditions: {
              options: {
                caseSensitive: true,
                leftValue: '',
                typeValidation: 'strict',
              },
              conditions: [
                {
                  leftValue: '',
                  rightValue: '',
                  operator: {
                    type: 'string',
                    operation: 'equals',
                  },
                },
              ],
              combinator: 'and',
            },
          },
        ],
      },
      displayOptions: {
        show: {
          mode: ['rules'],
        },
      },
      options: [
        {
          name: 'values',
          displayName: 'Routing Rule',
          values: [
            {
              displayName: 'Conditions',
              name: 'conditions',
              placeholder: 'Add Condition',
              type: 'filter',
              default: {},
              typeOptions: {
                multipleValues: false,
                filter: {
                  caseSensitive: '={{!$parameter.options.ignoreCase}}',
                  typeValidation: 'strict',
                },
              },
            },
            {
              displayName: 'Rename Output',
              name: 'renameOutput',
              type: 'boolean',
              default: false,
            },
            {
              displayName: 'Output Name',
              name: 'outputKey',
              type: 'string',
              default: '',
              description: 'The label of output to which to send data to if rule matches',
              displayOptions: {
                show: {
                  renameOutput: [true],
                },
              },
            },
          ],
        },
      ],
    },
    // Options
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add option',
      default: {},
      displayOptions: {
        show: {
          mode: ['rules'],
        },
      },
      options: [
        {
          displayName: 'Fallback Output',
          name: 'fallbackOutput',
          type: 'options',
          default: 'none',
          options: [
            {
              name: 'None (default)',
              value: 'none',
              description: 'Items will be ignored',
            },
            {
              name: 'Extra Output',
              value: 'extra',
              description: 'Items will be sent to the extra, separate, output',
            },
          ],
          description: 'If no rule matches the item will be sent to this output, by default they will be ignored',
        },
        {
          displayName: 'Ignore Case',
          description: 'Whether to ignore letter case when evaluating conditions',
          name: 'ignoreCase',
          type: 'boolean',
          default: true,
        },
        {
          displayName: 'Rename Fallback Output',
          name: 'renameFallbackOutput',
          type: 'string',
          placeholder: 'e.g. Fallback',
          default: '',
          displayOptions: {
            show: {
              fallbackOutput: ['extra'],
            },
          },
        },
        {
          displayName: 'Send data to all matching outputs',
          name: 'allMatchingOutputs',
          type: 'boolean',
          default: false,
          description: 'Whether to send data to all outputs meeting conditions (and not just the first one)',
        },
      ],
    },
  ],
  codex: {
    categories: ['Core Nodes'],
    subcategories: {
      'Core Nodes': ['Flow'],
    },
    alias: ['Filter', 'Route', 'IF', 'Path', 'Conditional'],
    resources: {
      primaryDocumentation: [
        {
          url: 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.switch/',
        },
      ],
    },
  },
};
