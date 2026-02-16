// lib/nodes/function/Function.node.ts
// Function Node - Run custom JavaScript code (legacy, replaced by Code node)
// Based on n8n-nodes-base.function

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const functionNode: INodeTypeDescription = {
  displayName: 'Function',
  name: 'n8n-nodes-base.function',
  group: ['transform'],
  version: 1,
  description: 'Run custom function code which gets executed once and allows you to add, remove, change and replace items',
  defaults: {
    name: 'Function',
    color: '#FF9922',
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
        codeAutocomplete: 'function',
        editor: 'jsEditor',
        rows: 10,
      },
      type: 'string',
      default: `// Code here will run only once, no matter how many input items there are.
// More info and help: https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.function/
// Tip: You can use luxon for dates and $jmespath for querying JSON structures

// Loop over inputs and add a new field called 'myNewField' to the JSON of each one
for (item of items) {
  item.json.myNewField = 1;
}

// You can write logs to the browser console
console.log('Done!');

return items;`,
      description: 'The JavaScript code to execute',
      noDataExpression: true,
    },
  ],
  codex: {
    categories: ['Development', 'Core Nodes'],
    subcategories: {
      'Core Nodes': ['Data Transformation'],
    },
    alias: ['Code', 'Javascript', 'Custom Code', 'Script', 'cpde'],
    resources: {
      primaryDocumentation: [
        {
          url: 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.code/',
        },
      ],
    },
  },
};