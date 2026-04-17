// lib/nodes/cortex/Cortex.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const cortexNode: INodeTypeDescription = {
  displayName: 'Cortex',
  name: 'n8n-nodes-base.cortex',
  icon: 'file:cortex.svg',
  group: ['transform'],
  version: [1],
  defaultVersion: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Apply the Cortex analyzer/responder on the given entity',
  defaults: {
    name: 'Cortex',
  },
  inputs: ['main'],
  outputs: ['main'],
  credentials: [
    {
      name: 'cortexApi',
      required: true,
    },
  ],
  properties: [
    // ---------------------------------------------------------------
    // Resource
    // ---------------------------------------------------------------
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        { name: 'Analyzer', value: 'analyzer' },
        { name: 'Job', value: 'job' },
        { name: 'Responder', value: 'responder' },
      ],
      default: 'analyzer',
      required: true,
      description: 'Choose a resource',
    },

    // ---------------------------------------------------------------
    // Analyzer Operations
    // ---------------------------------------------------------------
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: { resource: ['analyzer'] },
      },
      options: [
        {
          name: 'Execute',
          value: 'execute',
          description: 'Execute an analyzer on an observable',
          action: 'Execute an analyzer',
        },
      ],
      default: 'execute',
    },

    // ---------------------------------------------------------------
    // Job Operations
    // ---------------------------------------------------------------
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: { resource: ['job'] },
      },
      options: [
        {
          name: 'Get',
          value: 'get',
          description: 'Get job details',
          action: 'Get a job',
        },
        {
          name: 'Report',
          value: 'report',
          description: 'Get job report',
          action: 'Get a job report',
        },
      ],
      default: 'get',
    },

    // ---------------------------------------------------------------
    // Responder Operations
    // ---------------------------------------------------------------
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: { resource: ['responder'] },
      },
      options: [
        {
          name: 'Execute',
          value: 'execute',
          description: 'Execute a responder on an entity',
          action: 'Execute a responder',
        },
      ],
      default: 'execute',
    },

    // ---------------------------------------------------------------
    // Analyzer Fields
    // ---------------------------------------------------------------
    {
      displayName: 'Analyzer',
      name: 'analyzer',
      type: 'options',
      default: '',
      required: true,
      typeOptions: {
        loadOptionsMethod: 'loadActiveAnalyzers',
      },
      displayOptions: {
        show: {
          resource: ['analyzer'],
          operation: ['execute'],
        },
      },
      description: 'Choose the analyzer',
    },
    {
      displayName: 'Observable Type',
      name: 'observableType',
      type: 'options',
      default: '',
      required: true,
      typeOptions: {
        loadOptionsMethod: 'loadObservableOptions',
      },
      displayOptions: {
        show: {
          resource: ['analyzer'],
          operation: ['execute'],
        },
      },
      description: 'Choose the observable type',
    },
    {
      displayName: 'Observable Value',
      name: 'observableValue',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['analyzer'],
          operation: ['execute'],
        },
        hide: {
          observableType: ['file'],
        },
      },
      description: 'The value of the observable',
    },
    {
      displayName: 'TLP',
      name: 'tlp',
      type: 'options',
      options: [
        { name: 'White', value: 0 },
        { name: 'Green', value: 1 },
        { name: 'Amber', value: 2 },
        { name: 'Red', value: 3 },
      ],
      default: 2,
      required: true,
      displayOptions: {
        show: {
          resource: ['analyzer'],
          operation: ['execute'],
        },
      },
      description: 'Traffic Light Protocol level',
    },
    {
      displayName: 'Binary File',
      name: 'binaryData',
      type: 'boolean',
      default: false,
      displayOptions: {
        show: {
          resource: ['analyzer'],
          operation: ['execute'],
          observableType: ['file'],
        },
      },
      description: 'Whether the data to upload should be taken from binary field',
    },
    {
      displayName: 'Input Binary Field',
      name: 'binaryPropertyName',
      type: 'string',
      default: 'data',
      displayOptions: {
        show: {
          resource: ['analyzer'],
          operation: ['execute'],
          observableType: ['file'],
          binaryData: [true],
        },
      },
      description: 'Name of the binary property that contains the data to upload',
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['analyzer'],
          operation: ['execute'],
        },
      },
      options: [
        {
          displayName: 'Force',
          name: 'force',
          type: 'boolean',
          default: false,
          description: 'Whether to force re-execution of the analyzer',
        },
        {
          displayName: 'Timeout (Seconds)',
          name: 'timeout',
          type: 'number',
          default: 0,
          description: 'Timeout in seconds to wait for the job report',
        },
      ],
    },

    // ---------------------------------------------------------------
    // Job Fields
    // ---------------------------------------------------------------
    {
      displayName: 'Job ID',
      name: 'jobId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['job'],
          operation: ['get', 'report'],
        },
      },
      description: 'The ID of the job',
    },

    // ---------------------------------------------------------------
    // Responder Fields
    // ---------------------------------------------------------------
    {
      displayName: 'Responder',
      name: 'responder',
      type: 'options',
      default: '',
      required: true,
      typeOptions: {
        loadOptionsMethod: 'loadActiveResponders',
      },
      displayOptions: {
        show: {
          resource: ['responder'],
          operation: ['execute'],
        },
      },
      description: 'Choose the responder',
    },
    {
      displayName: 'Entity Type',
      name: 'entityType',
      type: 'options',
      default: '',
      required: true,
      typeOptions: {
        loadOptionsMethod: 'loadDataTypeOptions',
      },
      displayOptions: {
        show: {
          resource: ['responder'],
          operation: ['execute'],
        },
      },
      description: 'Choose the entity type',
    },
    {
      displayName: 'JSON Object',
      name: 'jsonObject',
      type: 'boolean',
      default: false,
      displayOptions: {
        show: {
          resource: ['responder'],
          operation: ['execute'],
        },
      },
      description: 'Whether to pass the entity as a raw JSON object',
    },
    {
      displayName: 'Object Data',
      name: 'objectData',
      type: 'string',
      default: '',
      displayOptions: {
        show: {
          resource: ['responder'],
          operation: ['execute'],
          jsonObject: [true],
        },
      },
      description: 'The raw JSON data of the entity',
    },
    {
      displayName: 'Parameters',
      name: 'parameters',
      type: 'fixedCollection',
      placeholder: 'Add Parameter',
      default: {},
      displayOptions: {
        show: {
          resource: ['responder'],
          operation: ['execute'],
          jsonObject: [false],
        },
      },
      options: [
        {
          displayName: 'Values',
          name: 'values',
          values: [
            {
              displayName: 'Name',
              name: 'name',
              type: 'string',
              default: '',
              description: 'The parameter name',
            },
            {
              displayName: 'Value',
              name: 'value',
              type: 'string',
              default: '',
              description: 'The parameter value',
            },
          ],
        },
      ],
      description: 'The entity parameters',
    },
  ],
  codex: {
    categories: ['Development', 'Analytics'],
    resources: {
      primaryDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.cortex/' },
      ],
      credentialDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/credentials/cortex/' },
      ],
    },
  },
};

export default cortexNode;
