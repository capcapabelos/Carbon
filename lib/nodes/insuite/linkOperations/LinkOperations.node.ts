import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const linkOperationsNode: INodeTypeDescription = {
  displayName: 'Link Operations',
  name: 'storely-insuite.linkOperations',
  icon: 'fa:link',
  iconColor: '#007AFF',
  group: ['transform'],
  version: [1],
  defaultVersion: 1,
  description: 'Create, manage, and resolve links between Objects in the knowledge graph',
  defaults: { name: 'Link Operations' },
  inputs: ['main'],
  outputs: ['main'],
  credentials: [],
  properties: [
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      options: [
        { name: 'Create Link', value: 'create', description: 'Create a link between two Objects' },
        { name: 'Delete Link', value: 'delete', description: 'Delete a link' },
        { name: 'Get Links', value: 'getForObject', description: 'Get all links for an Object' },
        { name: 'Resolve Pending', value: 'resolve', description: 'Resolve an AI-suggested pending link' },
        { name: 'Reject Pending', value: 'reject', description: 'Reject an AI-suggested pending link' },
        { name: 'Get Pending', value: 'getPending', description: 'Get all pending link suggestions' },
      ],
      default: 'create',
    },
    { displayName: 'Link Type ID', name: 'linkTypeId', type: 'string', default: '', displayOptions: { show: { operation: ['create'] } }, description: 'The relationship type' },
    { displayName: 'Source Object ID', name: 'sourceObjectId', type: 'string', default: '', displayOptions: { show: { operation: ['create'] } } },
    { displayName: 'Target Object ID', name: 'targetObjectId', type: 'string', default: '', displayOptions: { show: { operation: ['create', 'resolve'] } } },
    { displayName: 'Link ID', name: 'linkId', type: 'string', default: '', displayOptions: { show: { operation: ['delete'] } } },
    { displayName: 'Object ID', name: 'objectId', type: 'string', default: '', displayOptions: { show: { operation: ['getForObject'] } } },
    { displayName: 'Pending Link ID', name: 'pendingLinkId', type: 'string', default: '', displayOptions: { show: { operation: ['resolve', 'reject'] } } },
    { displayName: 'Object Type ID', name: 'objectTypeId', type: 'string', default: '', displayOptions: { show: { operation: ['getPending'] } } },
  ],
  codex: {
    categories: ['StorelyAI', 'In-Suite'],
    alias: ['link', 'relationship', 'connection', 'edge', 'graph'],
  },
};
