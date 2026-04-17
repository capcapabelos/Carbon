// lib/nodes/code/descriptions/PythonCodeDescription.ts

import type { INodeProperties } from '@/lib/canvas/types/index';

const pythonCodeRunOnceForAllItems = `# Loop over input items and add a new field called 'myNewField' to the JSON of each one
for item in _input.all():
    item.json['myNewField'] = 1

return _input.all()`;

const pythonCodeRunOnceForEachItem = `# Add a new field called 'myNewField' to the JSON of the item
_input.item.json['myNewField'] = 1

return _input.item`;

export const pythonCodeDescription: INodeProperties[] = [
  {
    displayName: 'Python',
    name: 'pythonCode',
    typeOptions: {
      editor: 'pyEditor',
      editorIsReadOnly: '={{ $parameter.mode === "runOnceForEachItem" }}',
    },
    type: 'string',
    default: pythonCodeRunOnceForAllItems,
    description:
      'Python code to execute. ',
    noDataExpression: true,
    displayOptions: {
      show: {
        language: ['python', 'pythonNative'],
        mode: ['runOnceForAllItems'],
      },
    },
  },
  {
    displayName: 'Python',
    name: 'pythonCode',
    typeOptions: {
      editor: 'pyEditor',
      editorIsReadOnly: '={{ $parameter.mode === "runOnceForAllItems" }}',
    },
    type: 'string',
    default: pythonCodeRunOnceForEachItem,
    description:
      'Python code to execute. ',
    noDataExpression: true,
    displayOptions: {
      show: {
        language: ['python', 'pythonNative'],
        mode: ['runOnceForEachItem'],
      },
    },
  },
];
