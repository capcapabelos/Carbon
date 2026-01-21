// lib/n8n/registry/definitions/transform.ts
// Definiciones de nodos de Transformación basados en n8n

import type { INodeTypeDescription } from '../../types';
import { NodeConnectionTypes } from '../../types';

// ============================================================================
// SET NODE
// ============================================================================

export const setNode: INodeTypeDescription = {
  displayName: 'Edit Fields (Set)',
  name: 'n8n-nodes-base.set',
  icon: 'fa:pen',
  iconColor: 'blue',
  group: ['transform'],
  description: 'Add or edit fields on an input item and optionally remove other fields',
  documentationUrl: 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.set/',
  version: [1, 2, 3, 3.1, 3.2, 3.3, 3.4],
  defaults: {
    name: 'Edit Fields',
  },
  inputs: [NodeConnectionTypes.Main],
  outputs: [NodeConnectionTypes.Main],
  properties: [
    {
      displayName: 'Mode',
      name: 'mode',
      type: 'options',
      default: 'manual',
      options: [
        { name: 'Manual Mapping', value: 'manual', description: 'Edit item fields one by one' },
        { name: 'JSON', value: 'raw', description: 'Customize item output with JSON' },
      ],
    },
    {
      displayName: 'Fields to Set',
      name: 'assignments',
      type: 'assignmentCollection',
      displayOptions: {
        show: {
          mode: ['manual'],
        },
      },
      default: {},
    },
    {
      displayName: 'JSON',
      name: 'jsonOutput',
      type: 'json',
      displayOptions: {
        show: {
          mode: ['raw'],
        },
      },
      default: '{}',
      description: 'The JSON to output for each item',
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'Include Other Input Fields',
          name: 'includeBinary',
          type: 'boolean',
          default: true,
          description: 'Whether to include fields from the input that are not being set',
        },
        {
          displayName: 'Ignore Type Conversion Errors',
          name: 'ignoreConversionErrors',
          type: 'boolean',
          default: false,
        },
      ],
    },
  ],
  codex: {
    categories: ['Core Nodes'],
    subcategories: {
      'Core Nodes': ['Data Transformation'],
    },
    alias: ['set', 'edit', 'map', 'transform', 'field'],
  },
};

// ============================================================================
// IF NODE
// ============================================================================

export const ifNode: INodeTypeDescription = {
  displayName: 'If',
  name: 'n8n-nodes-base.if',
  icon: 'fa:code-branch',
  iconColor: 'green',
  group: ['transform'],
  description: 'Route items to different branches based on conditions',
  documentationUrl: 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.if/',
  version: [1, 2],
  defaults: {
    name: 'If',
  },
  inputs: [NodeConnectionTypes.Main],
  outputs: [NodeConnectionTypes.Main, NodeConnectionTypes.Main],
  outputNames: ['true', 'false'],
  properties: [
    {
      displayName: 'Conditions',
      name: 'conditions',
      type: 'filter',
      default: {},
      typeOptions: {
        version: 2,
      },
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'Less Strict Type Validation',
          name: 'looseTypeValidation',
          type: 'boolean',
          default: true,
          description: 'Whether to try to cast values to the expected type',
        },
      ],
    },
  ],
  codex: {
    categories: ['Core Nodes'],
    subcategories: {
      'Core Nodes': ['Flow'],
    },
    alias: ['condition', 'branch', 'filter', 'router', 'conditional'],
  },
};

// ============================================================================
// SWITCH NODE
// ============================================================================

export const switchNode: INodeTypeDescription = {
  displayName: 'Switch',
  name: 'n8n-nodes-base.switch',
  icon: 'fa:code-branch',
  iconColor: 'orange',
  group: ['transform'],
  description: 'Route items to different branches based on multiple conditions',
  documentationUrl: 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.switch/',
  version: [1, 2, 3],
  defaults: {
    name: 'Switch',
  },
  inputs: [NodeConnectionTypes.Main],
  // Los outputs son dinámicos, pero por defecto son 4
  outputs: `={{Array.from({length: $parameter["numberOutputs"] || 4}, (_, i) => ({ type: "main" }))}}`,
  properties: [
    {
      displayName: 'Mode',
      name: 'mode',
      type: 'options',
      default: 'rules',
      options: [
        { name: 'Rules', value: 'rules', description: 'Use rules to determine output' },
        { name: 'Expression', value: 'expression', description: 'Use an expression to determine output' },
      ],
    },
    {
      displayName: 'Routing Rules',
      name: 'rules',
      type: 'fixedCollection',
      typeOptions: {
        multipleValues: true,
        sortable: true,
      },
      displayOptions: {
        show: {
          mode: ['rules'],
        },
      },
      default: {},
      options: [
        {
          name: 'rules',
          displayName: 'Rules',
          values: [
            {
              displayName: 'Output',
              name: 'output',
              type: 'number',
              default: 0,
            },
            {
              displayName: 'Conditions',
              name: 'conditions',
              type: 'filter',
              default: {},
            },
          ],
        },
      ],
    },
    {
      displayName: 'Number of Outputs',
      name: 'numberOutputs',
      type: 'number',
      default: 4,
      typeOptions: {
        minValue: 2,
        maxValue: 10,
      },
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'Fallback Output',
          name: 'fallbackOutput',
          type: 'options',
          default: 'none',
          options: [
            { name: 'None', value: 'none' },
            { name: 'Extra Output', value: 'extra' },
          ],
        },
        {
          displayName: 'Send to All Matching',
          name: 'allMatchingOutputs',
          type: 'boolean',
          default: false,
        },
      ],
    },
  ],
  codex: {
    categories: ['Core Nodes'],
    subcategories: {
      'Core Nodes': ['Flow'],
    },
    alias: ['router', 'branch', 'conditional', 'case'],
  },
};

// ============================================================================
// MERGE NODE
// ============================================================================

export const mergeNode: INodeTypeDescription = {
  displayName: 'Merge',
  name: 'n8n-nodes-base.merge',
  icon: 'fa:code-branch',
  iconColor: 'light-blue',
  group: ['transform'],
  description: 'Combine data from multiple branches into one',
  documentationUrl: 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.merge/',
  version: [1, 2, 2.1, 3],
  defaults: {
    name: 'Merge',
  },
  inputs: [
    { type: NodeConnectionTypes.Main, displayName: 'Input 1' },
    { type: NodeConnectionTypes.Main, displayName: 'Input 2' },
  ],
  outputs: [NodeConnectionTypes.Main],
  properties: [
    {
      displayName: 'Mode',
      name: 'mode',
      type: 'options',
      default: 'append',
      options: [
        { name: 'Append', value: 'append', description: 'Combine items from both inputs' },
        { name: 'Combine', value: 'combine', description: 'Match items by position or field' },
        { name: 'Choose Branch', value: 'chooseBranch', description: 'Choose which branch to output' },
        { name: 'SQL Query', value: 'combineBySql', description: 'Write a SQL query to combine' },
      ],
    },
    {
      displayName: 'Combine By',
      name: 'mergeByFields',
      type: 'fixedCollection',
      displayOptions: {
        show: {
          mode: ['combine'],
        },
      },
      default: {},
      options: [
        {
          name: 'values',
          displayName: 'Values',
          values: [
            {
              displayName: 'Field 1',
              name: 'field1',
              type: 'string',
              default: '',
            },
            {
              displayName: 'Field 2',
              name: 'field2',
              type: 'string',
              default: '',
            },
          ],
        },
      ],
    },
    {
      displayName: 'Join Mode',
      name: 'joinMode',
      type: 'options',
      displayOptions: {
        show: {
          mode: ['combine'],
        },
      },
      default: 'keepMatches',
      options: [
        { name: 'Keep Matches', value: 'keepMatches' },
        { name: 'Keep Non-Matches', value: 'keepNonMatches' },
        { name: 'Keep Everything', value: 'keepEverything' },
        { name: 'Enrich Input 1', value: 'enrichInput1' },
        { name: 'Enrich Input 2', value: 'enrichInput2' },
      ],
    },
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
          type: 'options',
          default: 'addSuffix',
          options: [
            { name: 'Add Suffix', value: 'addSuffix' },
            { name: 'Prefer Input 1', value: 'preferInput1' },
            { name: 'Prefer Input 2', value: 'preferInput2' },
          ],
        },
        {
          displayName: 'Fuzzy Compare',
          name: 'fuzzyCompare',
          type: 'boolean',
          default: false,
        },
      ],
    },
  ],
  codex: {
    categories: ['Core Nodes'],
    subcategories: {
      'Core Nodes': ['Flow'],
    },
    alias: ['join', 'combine', 'append', 'concat', 'union'],
  },
};

// ============================================================================
// CODE NODE
// ============================================================================

export const codeNode: INodeTypeDescription = {
  displayName: 'Code',
  name: 'n8n-nodes-base.code',
  icon: 'fa:code',
  iconColor: 'pink-red',
  group: ['transform'],
  description: 'Run custom JavaScript or Python code',
  documentationUrl: 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.code/',
  version: [1, 2],
  defaults: {
    name: 'Code',
  },
  inputs: [NodeConnectionTypes.Main],
  outputs: [NodeConnectionTypes.Main],
  properties: [
    {
      displayName: 'Mode',
      name: 'mode',
      type: 'options',
      default: 'runOnceForAllItems',
      options: [
        { name: 'Run Once for All Items', value: 'runOnceForAllItems' },
        { name: 'Run Once for Each Item', value: 'runOnceForEachItem' },
      ],
    },
    {
      displayName: 'Language',
      name: 'language',
      type: 'options',
      default: 'javaScript',
      options: [
        { name: 'JavaScript', value: 'javaScript' },
        { name: 'Python', value: 'python' },
      ],
    },
    {
      displayName: 'JavaScript Code',
      name: 'jsCode',
      type: 'string',
      typeOptions: {
        editor: 'codeNodeEditor',
        rows: 10,
      },
      displayOptions: {
        show: {
          language: ['javaScript'],
        },
      },
      default: `// Loop over input items and add a new field called 'myNewField' to the JSON of each one
for (const item of $input.all()) {
  item.json.myNewField = 1;
}

return $input.all();`,
      description: 'JavaScript code to execute',
    },
    {
      displayName: 'Python Code',
      name: 'pythonCode',
      type: 'string',
      typeOptions: {
        editor: 'codeNodeEditor',
        rows: 10,
      },
      displayOptions: {
        show: {
          language: ['python'],
        },
      },
      default: `# Loop over input items and add a new field called 'myNewField' to the JSON of each one
for item in _input.all():
    item.json['myNewField'] = 1

return _input.all()`,
      description: 'Python code to execute',
    },
  ],
  codex: {
    categories: ['Core Nodes', 'Development'],
    subcategories: {
      'Core Nodes': ['Data Transformation'],
    },
    alias: ['javascript', 'js', 'python', 'script', 'function', 'custom'],
  },
};

// ============================================================================
// FILTER NODE
// ============================================================================

export const filterNode: INodeTypeDescription = {
  displayName: 'Filter',
  name: 'n8n-nodes-base.filter',
  icon: 'fa:filter',
  iconColor: 'light-green',
  group: ['transform'],
  description: 'Remove items that do not match the specified conditions',
  documentationUrl: 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.filter/',
  version: [1, 2],
  defaults: {
    name: 'Filter',
  },
  inputs: [NodeConnectionTypes.Main],
  outputs: [NodeConnectionTypes.Main, NodeConnectionTypes.Main],
  outputNames: ['Kept', 'Discarded'],
  properties: [
    {
      displayName: 'Conditions',
      name: 'conditions',
      type: 'filter',
      default: {},
      typeOptions: {
        version: 2,
      },
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'Less Strict Type Validation',
          name: 'looseTypeValidation',
          type: 'boolean',
          default: true,
        },
      ],
    },
  ],
  codex: {
    categories: ['Core Nodes'],
    subcategories: {
      'Core Nodes': ['Data Transformation'],
    },
    alias: ['remove', 'exclude', 'condition', 'where'],
  },
};

// ============================================================================
// SPLIT IN BATCHES
// ============================================================================

export const splitInBatches: INodeTypeDescription = {
  displayName: 'Split In Batches',
  name: 'n8n-nodes-base.splitInBatches',
  icon: 'fa:th-large',
  iconColor: 'orange',
  group: ['organization'],
  description: 'Split data into batches for processing',
  documentationUrl: 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.splitinbatches/',
  version: [1, 2, 3],
  defaults: {
    name: 'Split In Batches',
  },
  inputs: [NodeConnectionTypes.Main],
  outputs: [NodeConnectionTypes.Main, NodeConnectionTypes.Main],
  outputNames: ['Loop', 'Done'],
  properties: [
    {
      displayName: 'Batch Size',
      name: 'batchSize',
      type: 'number',
      default: 10,
      typeOptions: {
        minValue: 1,
      },
      description: 'Number of items per batch',
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'Reset',
          name: 'reset',
          type: 'boolean',
          default: false,
          description: 'Whether to reset the loop on each run',
        },
      ],
    },
  ],
  codex: {
    categories: ['Core Nodes'],
    subcategories: {
      'Core Nodes': ['Flow'],
    },
    alias: ['batch', 'loop', 'chunk', 'paginate'],
  },
};

// ============================================================================
// EXPORTS
// ============================================================================

export const transformNodes: INodeTypeDescription[] = [
  setNode,
  ifNode,
  switchNode,
  mergeNode,
  codeNode,
  filterNode,
  splitInBatches,
];