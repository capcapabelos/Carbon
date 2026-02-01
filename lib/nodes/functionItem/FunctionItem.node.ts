// lib/nodes/functionItem/FunctionItem.node.ts
// Function Item Node - Run custom JavaScript code per item (legacy, replaced by Code node)
// Based on n8n-nodes-base.functionItem

import type { INodeTypeDescription } from '@/lib/ai/tools/n8n/types';

export const functionItemNode: INodeTypeDescription = {
  displayName: 'Function Item',
  name: 'n8n-nodes-base.functionItem',
  group: ['transform'],
  version: 1,
  description: 'Run custom function code which gets executed once per item',
  defaults: {
    name: 'Function Item',
    color: '#ddbb33',
  },
  icon: 'fa:code',
  inputs: ['main'],
  outputs: ['main'],
  hidden: true, // Deprecated - replaced by Code node
  usableAsTool: true,
  properties: [
    // Notice about deprecation
    {
      displayName: "A newer version of this node type is available, called the 'Code' node",
      name: 'notice',
      type: 'notice',
      default: '',
    },
    // JavaScript Code
    {
      displayName: 'JavaScript Code',
      name: 'functionCode',
      typeOptions: {
        alwaysOpenEditWindow: true,
        codeAutocomplete: 'functionItem',
        editor: 'jsEditor',
        rows: 10,
      },
      type: 'string',
      default: `// Code here will run once per input item.
// More info and help: https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.functionitem/
// Tip: You can use luxon for dates and $jmespath for querying JSON structures

// Add a new field called 'myNewField' to the JSON of the item
item.myNewField = 1;

// You can write logs to the browser console
console.log('Done!');

return item;`,
      description: 'The JavaScript code to execute for each item',
      noDataExpression: true,
    },
  ],
  codex: {
    categories: ['Development', 'Core Nodes'],
    subcategories: {
      'Core Nodes': ['Data Transformation'],
    },
    alias: ['Javascript', 'Code', 'Custom Code', 'JS'],
    resources: {
      primaryDocumentation: [
        {
          url: 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.code/',
        },
      ],
    },
  },
};