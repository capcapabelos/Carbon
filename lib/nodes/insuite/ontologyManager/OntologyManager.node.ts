import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const ontologyManagerNode: INodeTypeDescription = {
  displayName: 'Ontology Manager',
  name: 'node-insuite.ontologyManager',
  icon: 'fa:cube',
  iconColor: '#E07B39',
  group: ['transform'],
  version: [1],
  defaultVersion: 1,
  description: 'Create and manage Object Types, Properties, and Link Types in the Ontology Manager',
  defaults: { name: 'Ontology Manager' },
  inputs: ['main'],
  outputs: ['main'],
  credentials: [],
  properties: [
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        { name: 'Object Type', value: 'objectType', description: 'Create, update, or delete Object Types' },
        { name: 'Property', value: 'property', description: 'Add or update properties on an Object Type' },
        { name: 'Link Type', value: 'linkType', description: 'Create or delete relationship types' },
      ],
      default: 'objectType',
    },
    // Object Type operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['objectType'] } },
      options: [
        { name: 'Create', value: 'create', description: 'Create a new Object Type' },
        { name: 'Update', value: 'update', description: 'Update an existing Object Type' },
        { name: 'Delete', value: 'delete', description: 'Delete an Object Type' },
        { name: 'Get All', value: 'getAll', description: 'List all Object Types' },
        { name: 'Auto-Detect', value: 'autoDetect', description: 'Auto-detect types from a dataset' },
      ],
      default: 'create',
    },
    // Property operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['property'] } },
      options: [
        { name: 'Create', value: 'create', description: 'Add a property to an Object Type' },
        { name: 'Update', value: 'update', description: 'Update property metadata' },
        { name: 'Delete', value: 'delete', description: 'Delete a property' },
        { name: 'Get All', value: 'getAll', description: 'List all properties' },
      ],
      default: 'create',
    },
    // Link Type operations
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['linkType'] } },
      options: [
        { name: 'Create', value: 'create', description: 'Create a new Link Type' },
        { name: 'Delete', value: 'delete', description: 'Delete a Link Type' },
        { name: 'Get All', value: 'getAll', description: 'List all Link Types' },
      ],
      default: 'create',
    },
    // Common params
    { displayName: 'Name', name: 'name', type: 'string', default: '', required: true, displayOptions: { show: { operation: ['create'] } }, description: 'Name of the entity to create' },
    { displayName: 'Description', name: 'description', type: 'string', default: '', displayOptions: { show: { resource: ['objectType'], operation: ['create', 'update'] } } },
    { displayName: 'Object Type ID', name: 'objectTypeId', type: 'string', default: '', displayOptions: { show: { operation: ['update', 'delete'] } }, description: 'ID of the Object Type' },
    { displayName: 'Property ID', name: 'propertyId', type: 'string', default: '', displayOptions: { show: { resource: ['property'], operation: ['update', 'delete'] } } },
    { displayName: 'Link Type ID', name: 'linkTypeId', type: 'string', default: '', displayOptions: { show: { resource: ['linkType'], operation: ['delete'] } } },
    { displayName: 'Color', name: 'color', type: 'string', default: '#6366f1', displayOptions: { show: { resource: ['objectType'], operation: ['create'] } } },
    { displayName: 'Data Type', name: 'dataType', type: 'options', options: [{ name: 'String', value: 'string' }, { name: 'Number', value: 'number' }, { name: 'Boolean', value: 'boolean' }, { name: 'Date', value: 'date' }, { name: 'URL', value: 'url' }], default: 'string', displayOptions: { show: { resource: ['property'], operation: ['create'] } } },
    { displayName: 'Source Type ID', name: 'sourceTypeId', type: 'string', default: '', displayOptions: { show: { resource: ['linkType'], operation: ['create'] } } },
    { displayName: 'Target Type ID', name: 'targetTypeId', type: 'string', default: '', displayOptions: { show: { resource: ['linkType'], operation: ['create'] } } },
    { displayName: 'Dataset ID', name: 'datasetId', type: 'string', default: '', displayOptions: { show: { operation: ['autoDetect'] } }, description: 'Dataset to analyze for auto-detection' },
  ],
  codex: {
    categories: ['Node', 'In-Suite'],
    alias: ['ontology', 'model', 'object type', 'schema', 'property', 'link type'],
  },
};
