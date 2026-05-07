// lib/nodes/merge/Merge.node.ts
// Merge Node - Combine data from multiple streams
// Based on n8n-nodes-base.merge (v3)

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const mergeNode: INodeTypeDescription = {
  displayName: 'Merge',
  name: 'n8n-nodes-base.merge',
  group: ['transform'],
  version: [3, 3.1, 3.2],
  defaultVersion: 3.2,
  description: 'Merges data of multiple streams once data from both is available',
  subtitle: '={{$parameter["mode"]}}',
  defaults: {
    name: 'Merge',
  },
  icon: 'fa:code-branch',
  iconColor: 'azure',
  inputs: ['main', 'main'],
  outputs: ['main'],
  properties: [
    // Mode
    {
      displayName: 'Mode',
      name: 'mode',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Append',
          value: 'append',
          description: 'Output items of each input, one after the other',
        },
        {
          name: 'Combine',
          value: 'combine',
          description: 'Merge matching items together',
        },
        {
          name: 'SQL Query',
          value: 'combineBySql',
          description: 'Write a query to do the merge',
        },
        {
          name: 'Choose Branch',
          value: 'chooseBranch',
          description: 'Output data from a specific branch, without modifying it',
        },
      ],
      default: 'append',
      description: 'How input data should be merged',
    },
    // Combine By
    {
      displayName: 'Combine By',
      name: 'combineBy',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Matching Fields',
          value: 'combineByFields',
          description: 'Combine items with the same field values',
        },
        {
          name: 'Position',
          value: 'combineByPosition',
          description: 'Combine items based on their order',
        },
        {
          name: 'All Possible Combinations',
          value: 'combineAll',
          description: 'Every pairing of every two items (cross join)',
        },
      ],
      default: 'combineByFields',
      description: 'How input data should be merged',
      displayOptions: {
        show: { mode: ['combine'] },
      },
    },
    // Join Mode (for combineByFields)
    {
      displayName: 'Output Type',
      name: 'joinMode',
      type: 'options',
      displayOptions: {
        show: { mode: ['combine'], combineBy: ['combineByFields'] },
      },
      options: [
        {
          name: 'Keep Matches',
          value: 'keepMatches',
          description: 'Items that match (inner join)',
        },
        {
          name: 'Keep Non-Matches',
          value: 'keepNonMatches',
          description: 'Items that do not match',
        },
        {
          name: 'Keep Everything',
          value: 'keepEverything',
          description: 'Items from both inputs (outer join)',
        },
        {
          name: 'Enrich Input 1',
          value: 'enrichInput1',
          description: 'All items from Input 1 with matching data from Input 2 (left join)',
        },
        {
          name: 'Enrich Input 2',
          value: 'enrichInput2',
          description: 'All items from Input 2 with matching data from Input 1 (right join)',
        },
      ],
      default: 'keepMatches',
      description: 'How to filter the merge results',
    },
    // Matching Fields
    {
      displayName: 'Fields to Match',
      name: 'mergeByFields',
      type: 'fixedCollection',
      placeholder: 'Add Fields to Match',
      default: { values: [{ field1: '', field2: '' }] },
      typeOptions: {
        multipleValues: true,
      },
      displayOptions: {
        show: { mode: ['combine'], combineBy: ['combineByFields'] },
      },
      options: [
        {
          name: 'values',
          displayName: 'Values',
          values: [
            {
              displayName: 'Input 1 Field',
              name: 'field1',
              type: 'string',
              default: '',
              placeholder: 'e.g. id',
              hint: 'Enter the field name as text',
              requiresDataPath: 'single',
            },
            {
              displayName: 'Input 2 Field',
              name: 'field2',
              type: 'string',
              default: '',
              placeholder: 'e.g. id',
              hint: 'Enter the field name as text',
              requiresDataPath: 'single',
            },
          ],
        },
      ],
    },
    // SQL Query
    {
      displayName: 'Query',
      name: 'query',
      type: 'string',
      displayOptions: {
        show: { mode: ['combineBySql'] },
      },
      default: 'SELECT * FROM input1 LEFT JOIN input2 ON input1.name = input2.id',
      description: 'Input data is available as tables named input1, input2, etc.',
      noDataExpression: true,
      typeOptions: {
        rows: 5,
        editor: 'sqlEditor',
      },
    },
    // Choose Branch: Output
    {
      displayName: 'Output Type',
      name: 'chooseBranchMode',
      type: 'options',
      displayOptions: {
        show: { mode: ['chooseBranch'] },
      },
      options: [
        {
          name: 'Input 1',
          value: 'input1',
        },
        {
          name: 'Input 2',
          value: 'input2',
        },
      ],
      default: 'input1',
      description: 'Which input branch to use for the output',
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
          displayName: 'Clash Handling',
          name: 'clashHandling',
          type: 'fixedCollection',
          default: {
            values: { resolveClash: 'preferInput2', mergeMode: 'deepMerge' },
          },
          options: [
            {
              name: 'values',
              displayName: 'Values',
              values: [
                {
                  displayName: 'When Field Values Clash',
                  name: 'resolveClash',
                  type: 'options',
                  default: 'preferInput2',
                  options: [
                    { name: 'Always Add Input Number to Field Names', value: 'addSuffix' },
                    { name: 'Prefer Input 1 Version', value: 'preferInput1' },
                    { name: 'Prefer Input 2 Version', value: 'preferInput2' },
                  ],
                },
                {
                  displayName: 'Merging Nested Fields',
                  name: 'mergeMode',
                  type: 'options',
                  default: 'deepMerge',
                  options: [
                    { name: 'Deep Merge', value: 'deepMerge' },
                    { name: 'Shallow Merge', value: 'shallowMerge' },
                  ],
                  displayOptions: {
                    hide: { resolveClash: ['addSuffix'] },
                  },
                },
              ],
            },
          ],
        },
        {
          displayName: 'Fuzzy Compare',
          name: 'fuzzyCompare',
          type: 'boolean',
          default: false,
          description: 'Whether to tolerate type differences when comparing fields (e.g. the number 3 and the string "3" are treated as the same)',
        },
        {
          displayName: 'Disable Dot Notation',
          name: 'disableDotNotation',
          type: 'boolean',
          default: false,
          description: 'Whether to disallow referencing child fields using `parent.child` in the field name',
        },
        {
          displayName: 'Multiple Matches',
          name: 'multipleMatches',
          type: 'options',
          default: 'all',
          options: [
            { name: 'Include All Matches', value: 'all' },
            { name: 'Include First Match Only', value: 'first' },
          ],
          description: 'How to handle items with multiple matches',
        },
      ],
    },
  ],
  codex: {
    categories: ['Core Nodes'],
    subcategories: {
      'Core Nodes': ['Flow'],
    },
    alias: ['Join', 'Concatenate', 'Wait', 'Combine'],
    resources: {
      primaryDocumentation: [
        {
          url: 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.merge/',
        },
      ],
    },
  },
};
