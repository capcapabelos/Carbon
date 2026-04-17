// lib/nodes/code/descriptions/JavascriptCodeDescription.ts

import type { INodeProperties } from '@/lib/canvas/types/index';

const jsCodeRunOnceForAllItems = `// Loop over input items and add a new field called 'myNewField' to the JSON of each one
for (const item of $input.all()) {
  item.json.myNewField = 1;
}

return $input.all();`;

const jsCodeRunOnceForEachItem = `// Add a new field called 'myNewField' to the JSON of the item
$input.item.json.myNewField = 1;

return $input.item;`;

export const javascriptCodeDescription: INodeProperties[] = [
  {
    displayName: 'JavaScript',
    name: 'jsCode',
    typeOptions: {
      editor: 'jsEditor',
      editorIsReadOnly: '={{ $parameter.mode === "runOnceForEachItem" }}',
    },
    type: 'string',
    default: jsCodeRunOnceForAllItems,
    description:
      'JavaScript code to execute. ',
    noDataExpression: true,
    displayOptions: {
      show: {
        language: ['javaScript'],
        mode: ['runOnceForAllItems'],
      },
    },
  },
  {
    displayName: 'JavaScript',
    name: 'jsCode',
    typeOptions: {
      editor: 'jsEditor',
      editorIsReadOnly: '={{ $parameter.mode === "runOnceForAllItems" }}',
    },
    type: 'string',
    default: jsCodeRunOnceForEachItem,
    description:
      'JavaScript code to execute. ',
    noDataExpression: true,
    displayOptions: {
      show: {
        language: ['javaScript'],
        mode: ['runOnceForEachItem'],
      },
    },
  },
];
