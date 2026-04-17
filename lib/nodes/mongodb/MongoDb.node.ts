// lib/nodes/mongoDb/MongoDb.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const mongoDbNode: INodeTypeDescription = {
  displayName: 'MongoDB',
  name: 'n8n-nodes-base.mongoDb',
  icon: 'file:mongodb.svg',
  group: ['input'],
  version: [1, 1.1, 1.2],
  defaultVersion: 1.2,
  subtitle: '={{$parameter["operation"]}}',
  description: 'Find, insert and update documents in MongoDB',
  defaults: {
    name: 'MongoDB',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'mongoDb',
      required: true,
    },
  ],
  properties: [
    // ---------------------------------------------------------------
    // Operation
    // ---------------------------------------------------------------
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Aggregate',
          value: 'aggregate',
          description: 'Run an aggregation pipeline',
          action: 'Run an aggregation pipeline',
        },
        {
          name: 'Create Search Index',
          value: 'createSearchIndex',
          description: 'Create a search index',
          action: 'Create a search index',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete documents',
          action: 'Delete documents',
        },
        {
          name: 'Drop Search Index',
          value: 'dropSearchIndex',
          description: 'Drop a search index',
          action: 'Drop a search index',
        },
        {
          name: 'Find',
          value: 'find',
          description: 'Find documents',
          action: 'Find documents',
        },
        {
          name: 'Find One And Replace',
          value: 'findOneAndReplace',
          description: 'Find a document and replace it',
          action: 'Find and replace a document',
        },
        {
          name: 'Find One And Update',
          value: 'findOneAndUpdate',
          description: 'Find a document and update it',
          action: 'Find and update a document',
        },
        {
          name: 'Insert',
          value: 'insert',
          description: 'Insert documents',
          action: 'Insert documents',
        },
        {
          name: 'List Search Indexes',
          value: 'listSearchIndexes',
          description: 'List search indexes',
          action: 'List search indexes',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update documents',
          action: 'Update documents',
        },
        {
          name: 'Update Search Index',
          value: 'updateSearchIndex',
          description: 'Update a search index',
          action: 'Update a search index',
        },
      ],
      default: 'find',
    },

    // ---------------------------------------------------------------
    // Collection (shared across all operations)
    // ---------------------------------------------------------------
    {
      displayName: 'Collection',
      name: 'collection',
      type: 'string',
      required: true,
      default: '',
      description: 'MongoDB collection name',
    },

    // ---------------------------------------------------------------
    // Query (aggregate, delete, find)
    // ---------------------------------------------------------------
    {
      displayName: 'Query',
      name: 'query',
      type: 'json',
      required: true,
      default: '{}',
      displayOptions: {
        show: {
          operation: ['aggregate', 'delete', 'find'],
        },
      },
      description: 'MongoDB query in JSON format',
    },

    // ---------------------------------------------------------------
    // Fields (insert, update, findOneAndReplace, findOneAndUpdate)
    // ---------------------------------------------------------------
    {
      displayName: 'Fields',
      name: 'fields',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          operation: ['insert', 'update', 'findOneAndReplace', 'findOneAndUpdate'],
        },
      },
      description: 'Comma-separated list of the fields to be included for the operation',
    },

    // ---------------------------------------------------------------
    // Update Key (update, findOneAndReplace, findOneAndUpdate)
    // ---------------------------------------------------------------
    {
      displayName: 'Update Key',
      name: 'updateKey',
      type: 'string',
      required: true,
      default: 'id',
      displayOptions: {
        show: {
          operation: ['update', 'findOneAndReplace', 'findOneAndUpdate'],
        },
      },
      description: 'The field to use as the update key to match documents',
    },

    // ---------------------------------------------------------------
    // Upsert (update, findOneAndReplace, findOneAndUpdate)
    // ---------------------------------------------------------------
    {
      displayName: 'Upsert',
      name: 'upsert',
      type: 'boolean',
      default: false,
      displayOptions: {
        show: {
          operation: ['update', 'findOneAndReplace', 'findOneAndUpdate'],
        },
      },
      description: 'Whether to insert a new document if no match is found',
    },

    // ---------------------------------------------------------------
    // Index Name (listSearchIndexes — optional)
    // ---------------------------------------------------------------
    {
      displayName: 'Index Name',
      name: 'indexName',
      type: 'string',
      default: '',
      displayOptions: {
        show: {
          operation: ['listSearchIndexes'],
        },
      },
      description: 'Optional name to filter search indexes. Leave empty to list all.',
    },

    // ---------------------------------------------------------------
    // Index Name Required (createSearchIndex, updateSearchIndex, dropSearchIndex)
    // ---------------------------------------------------------------
    {
      displayName: 'Index Name',
      name: 'indexNameRequired',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          operation: ['createSearchIndex', 'updateSearchIndex', 'dropSearchIndex'],
        },
      },
      description: 'The name of the search index',
    },

    // ---------------------------------------------------------------
    // Index Type (createSearchIndex)
    // ---------------------------------------------------------------
    {
      displayName: 'Index Type',
      name: 'indexType',
      type: 'string',
      required: true,
      default: 'search',
      displayOptions: {
        show: {
          operation: ['createSearchIndex'],
        },
      },
      description: 'The type of the search index (e.g. "search" or "vectorSearch")',
    },

    // ---------------------------------------------------------------
    // Index Definition (createSearchIndex, updateSearchIndex)
    // ---------------------------------------------------------------
    {
      displayName: 'Index Definition',
      name: 'indexDefinition',
      type: 'json',
      required: true,
      default: '{}',
      displayOptions: {
        show: {
          operation: ['createSearchIndex', 'updateSearchIndex'],
        },
      },
      description: 'The search index definition in JSON format',
    },

    // ---------------------------------------------------------------
    // Options (find)
    // ---------------------------------------------------------------
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          operation: ['find'],
        },
      },
      options: [
        {
          displayName: 'Limit',
          name: 'limit',
          type: 'number',
          default: 0,
          description: 'Maximum number of documents to return (0 = no limit)',
        },
        {
          displayName: 'Skip',
          name: 'skip',
          type: 'number',
          default: 0,
          description: 'Number of documents to skip',
        },
        {
          displayName: 'Sort',
          name: 'sort',
          type: 'json',
          default: '{}',
          description: 'Sort criteria in JSON format (e.g. {"field": 1})',
        },
        {
          displayName: 'Projection',
          name: 'projection',
          type: 'json',
          default: '{}',
          description: 'Projection criteria in JSON format (e.g. {"field": 1})',
        },
      ],
    },

    // ---------------------------------------------------------------
    // Options (insert, update, findOneAndReplace, findOneAndUpdate)
    // ---------------------------------------------------------------
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          operation: ['insert', 'update', 'findOneAndReplace', 'findOneAndUpdate'],
        },
      },
      options: [
        {
          displayName: 'Use Dot Notation',
          name: 'useDotNotation',
          type: 'boolean',
          default: false,
          description: 'Whether to use dot notation to access nested fields',
        },
        {
          displayName: 'Date Fields',
          name: 'dateFields',
          type: 'string',
          default: '',
          description: 'Comma-separated list of fields to be parsed as dates',
        },
      ],
    },
  ],
  codex: {
    categories: ['Development', 'Data & Storage'],
    resources: {
      primaryDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.mongodb/' },
      ],
      credentialDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/credentials/mongodb/' },
      ],
    },
  },
};

export default mongoDbNode;
