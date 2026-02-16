// lib/nodes/langchain-code/LangChainCode.node.ts

import type {
  INodeTypeDescription,
  INodeProperties,
  INodePropertyOptions,
  INodePropertyCollection,
} from '@/lib/canvas/types/index';
import { connectorTypes } from './types';
import { DEFAULT_CODE_EXECUTE, DEFAULT_CODE_SUPPLY_DATA } from './default-code';

/**
 * Build connector type options for inputs/outputs
 */
const connectorTypeOptions: INodePropertyOptions[] = Object.keys(connectorTypes).map((key) => ({
  name: connectorTypes[key],
  value: key,
}));

/**
 * Input configuration collection
 */
const inputCollection: INodePropertyCollection = {
  name: 'input',
  displayName: 'Input',
  values: [
    {
      displayName: 'Type',
      name: 'type',
      type: 'options',
      options: connectorTypeOptions,
      noDataExpression: true,
      default: '',
      required: true,
      description: 'The type of the input',
    },
    {
      displayName: 'Max Connections',
      name: 'maxConnections',
      type: 'number',
      noDataExpression: true,
      default: -1,
      required: true,
      description: 'How many nodes of this type are allowed to be connected. Set it to -1 for unlimited.',
    },
    {
      displayName: 'Required',
      name: 'required',
      type: 'boolean',
      noDataExpression: true,
      default: false,
      required: true,
      description: 'Whether the input needs a connection',
    },
  ],
};

/**
 * Output configuration collection
 */
const outputCollection: INodePropertyCollection = {
  name: 'output',
  displayName: 'Output',
  values: [
    {
      displayName: 'Type',
      name: 'type',
      type: 'options',
      options: connectorTypeOptions,
      noDataExpression: true,
      default: '',
      required: true,
      description: 'The type of the output',
    },
  ],
};

/**
 * Node properties for LangChain Code node
 */
const langChainCodeProperties: INodeProperties[] = [
  // Code sections
  {
    displayName: 'Code',
    name: 'code',
    placeholder: 'Add Code',
    type: 'fixedCollection',
    noDataExpression: true,
    default: {},
    options: [
      {
        name: 'execute',
        displayName: 'Execute',
        values: [
          {
            displayName: 'JavaScript - Execute',
            name: 'code',
            type: 'string',
            typeOptions: {
              editor: 'jsEditor',
            },
            default: DEFAULT_CODE_EXECUTE,
            hint: 'This code will only run and return data if a "Main" input & output got created.',
            noDataExpression: true,
          },
        ],
      },
      {
        name: 'supplyData',
        displayName: 'Supply Data',
        values: [
          {
            displayName: 'JavaScript - Supply Data',
            name: 'code',
            type: 'string',
            typeOptions: {
              editor: 'jsEditor',
            },
            default: DEFAULT_CODE_SUPPLY_DATA,
            hint: 'This code will only run and return data if an output got created which is not "Main".',
            noDataExpression: true,
          },
        ],
      },
    ],
  },
  
  // Notice
  {
    displayName:
      'You can import LangChain and use all available functionality. Debug by using <code>console.log()</code> statements and viewing their output in the browser console.',
    name: 'notice',
    type: 'notice',
    default: '',
  },
  
  // Inputs configuration
  {
    displayName: 'Inputs',
    name: 'inputs',
    placeholder: 'Add Input',
    type: 'fixedCollection',
    noDataExpression: true,
    typeOptions: {
      multipleValues: true,
      sortable: true,
    },
    description: 'The input to add',
    default: {},
    options: [inputCollection],
  },
  
  // Outputs configuration
  {
    displayName: 'Outputs',
    name: 'outputs',
    placeholder: 'Add Output',
    type: 'fixedCollection',
    noDataExpression: true,
    typeOptions: {
      multipleValues: true,
      sortable: true,
    },
    description: 'The output to add',
    default: {},
    options: [outputCollection],
  },
];

/**
 * Dynamic inputs expression
 * Transforms input configuration to actual node inputs
 * 
 * 🔥 FIX: Using `as const` to ensure TypeScript recognizes this as a template literal type
 */
const dynamicInputsExpression = `={{ ((values) => { 
  const connectorTypes = ${JSON.stringify(connectorTypes)}; 
  return values.map(value => { 
    return { 
      type: value.type, 
      required: value.required, 
      maxConnections: value.maxConnections === -1 ? undefined : value.maxConnections, 
      displayName: connectorTypes[value.type] !== 'Main' ? connectorTypes[value.type] : undefined 
    } 
  }) 
})($parameter.inputs.input) }}` as const;

/**
 * Dynamic outputs expression
 * Transforms output configuration to actual node outputs
 * 
 * 🔥 FIX: Using `as const` to ensure TypeScript recognizes this as a template literal type
 */
const dynamicOutputsExpression = `={{ ((values) => { 
  const connectorTypes = ${JSON.stringify(connectorTypes)}; 
  return values.map(value => { 
    return { 
      type: value.type, 
      displayName: connectorTypes[value.type] !== 'Main' ? connectorTypes[value.type] : undefined 
    } 
  }) 
})($parameter.outputs.output) }}` as const;

/**
 * LangChain Code Node Description
 */
export const langChainCodeNodeDescription: INodeTypeDescription = {
  displayName: 'LangChain Code',
  name: 'langchainCode',
  icon: 'fa:code',
  iconColor: '#1F2937',
  group: ['transform'],
  version: 1,
  description: 'Execute custom LangChain code with full access to LangChain libraries',
  defaults: {
    name: 'LangChain Code',
    color: '#1F2937',
  },
  codex: {
    categories: ['AI'],
    subcategories: {
      AI: ['Miscellaneous', 'Agents', 'Chains'],
    },
    alias: ['langchain', 'code', 'javascript', 'js', 'custom', 'script', 'ai code'],
    resources: {
      primaryDocumentation: [
        {
          url: 'https://docs.n8n.io/integrations/builtin/cluster-nodes/root-nodes/n8n-nodes-langchain.code/',
        },
      ],
    },
  },
  // Dynamic inputs based on configuration
  inputs: dynamicInputsExpression,
  // Dynamic outputs based on configuration
  outputs: dynamicOutputsExpression,
  properties: langChainCodeProperties,
};

/**
 * LangChain Code Node Class (para compatibilidad)
 */
export class LangChainCodeNode {
  description = langChainCodeNodeDescription;
}

// Exportar descripción directamente para el registry
export const langChainCodeNode = langChainCodeNodeDescription;