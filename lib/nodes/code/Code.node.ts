// lib/nodes/code/Code.node.ts

import type {
  INodeTypeDescription,
  INodeProperties,
  INodePropertyOptions,
} from '@/lib/ai/tools/n8n/types';
import { javascriptCodeDescription } from './descriptions/JavascriptCodeDescription';
import { pythonCodeDescription } from './descriptions/PythonCodeDescription';

export type CodeExecutionMode = 'runOnceForAllItems' | 'runOnceForEachItem';
export type CodeNodeEditorLanguage = 'javaScript' | 'python' | 'pythonNative';

const codeNodeProperties: INodeProperties[] = [
  {
    displayName: 'Mode',
    name: 'mode',
    type: 'options',
    noDataExpression: true,
    options: [
      {
        name: 'Run Once for All Items',
        value: 'runOnceForAllItems',
        description: 'Run this code only once, no matter how many input items there are',
      },
      {
        name: 'Run Once for Each Item',
        value: 'runOnceForEachItem',
        description: 'Run this code as many times as there are input items',
      },
    ] as INodePropertyOptions[],
    default: 'runOnceForAllItems',
  },
  {
    displayName: 'Language',
    name: 'language',
    type: 'options',
    noDataExpression: true,
    displayOptions: {
      show: {
        '@version': [2],
      },
    },
    options: [
      {
        name: 'JavaScript',
        value: 'javaScript',
        description: 'Code in JavaScript',
      },
      {
        name: 'Python',
        value: 'pythonNative',
        description: 'Code in Python',
      },
    ] as INodePropertyOptions[],
    default: 'javaScript',
  },
  {
    displayName: 'Language',
    name: 'language',
    type: 'hidden',
    displayOptions: {
      show: {
        '@version': [1],
      },
    },
    default: 'javaScript',
  },
  ...javascriptCodeDescription,
  ...pythonCodeDescription,
];

export const codeNodeDescription: INodeTypeDescription = {
  displayName: 'Code',
  name: 'code',
  icon: 'file:code.svg',
  iconColor: '#1F2937',
  group: ['transform'],
  version: [1, 2],
  defaultVersion: 2,
  description: 'Run custom JavaScript or Python code',
  defaults: {
    name: 'Code',
    color: '#1F2937',
  },
  inputs: ['main'],
  outputs: ['main'],
  parameterPane: 'wide',
  properties: codeNodeProperties,
  codex: {
    categories: ['Development', 'Core Nodes'],
    subcategories: {
      'Core Nodes': ['Helpers', 'Data Transformation'],
    },
    alias: ['code', 'cpde', 'Javascript', 'JS', 'Python', 'Script', 'Custom Code', 'Function'],
    resources: {
      primaryDocumentation: [
        {
          url: 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.code/',
        },
      ],
    },
  },
};

// Node class export (para compatibilidad)
export class CodeNode {
  description = codeNodeDescription;
}

// Exportar descripción directamente para el registry
export const codeNode = codeNodeDescription;