// lib/nodes/affinity/Affinity.node.ts
// Affinity Node — Manage persons, organizations, opportunities, lists
// Based on n8n-nodes-base.affinity

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const affinityNode: INodeTypeDescription = {
  displayName: 'Affinity',
  name: 'n8n-nodes-base.affinity',
  group: ['transform'],
  version: 1,
  description: 'Consume Affinity CRM API',
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  defaults: { name: 'Affinity' },
  icon: 'fa:users',
  iconColor: 'blue',
  inputs: ['main'],
  outputs: ['main'],
  credentials: [{ name: 'affinityApi', required: true }],
  properties: [
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        { name: 'List', value: 'list' },
        { name: 'List Entry', value: 'listEntry' },
        { name: 'Organization', value: 'organization' },
        { name: 'Person', value: 'person' },
      ],
      default: 'person',
    },
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['person'] } },
      options: [
        { name: 'Create', value: 'create', action: 'Create a person' },
        { name: 'Delete', value: 'delete', action: 'Delete a person' },
        { name: 'Get', value: 'get', action: 'Get a person' },
        { name: 'Get Many', value: 'getAll', action: 'Get many persons' },
        { name: 'Update', value: 'update', action: 'Update a person' },
      ],
      default: 'getAll',
    },
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['organization'] } },
      options: [
        { name: 'Create', value: 'create', action: 'Create an organization' },
        { name: 'Delete', value: 'delete', action: 'Delete an organization' },
        { name: 'Get', value: 'get', action: 'Get an organization' },
        { name: 'Get Many', value: 'getAll', action: 'Get many organizations' },
        { name: 'Update', value: 'update', action: 'Update an organization' },
      ],
      default: 'getAll',
    },
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['list'] } },
      options: [
        { name: 'Get', value: 'get', action: 'Get a list' },
        { name: 'Get Many', value: 'getAll', action: 'Get many lists' },
      ],
      default: 'getAll',
    },
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['listEntry'] } },
      options: [
        { name: 'Create', value: 'create', action: 'Create a list entry' },
        { name: 'Delete', value: 'delete', action: 'Delete a list entry' },
        { name: 'Get', value: 'get', action: 'Get a list entry' },
        { name: 'Get Many', value: 'getAll', action: 'Get many list entries' },
      ],
      default: 'getAll',
    },
    { displayName: 'Person ID', name: 'personId', type: 'string', default: '', required: true, displayOptions: { show: { resource: ['person'], operation: ['get', 'update', 'delete'] } } },
    { displayName: 'Organization ID', name: 'organizationId', type: 'string', default: '', required: true, displayOptions: { show: { resource: ['organization'], operation: ['get', 'update', 'delete'] } } },
    { displayName: 'List ID', name: 'listId', type: 'string', default: '', required: true, displayOptions: { show: { resource: ['list'], operation: ['get'] } } },
    { displayName: 'List ID', name: 'listId', type: 'string', default: '', required: true, displayOptions: { show: { resource: ['listEntry'] } } },
    { displayName: 'Entry ID', name: 'entryId', type: 'string', default: '', required: true, displayOptions: { show: { resource: ['listEntry'], operation: ['get', 'delete'] } } },
    { displayName: 'Return All', name: 'returnAll', type: 'boolean', default: false, displayOptions: { show: { operation: ['getAll'] } } },
    { displayName: 'Limit', name: 'limit', type: 'number', default: 50, typeOptions: { minValue: 1 }, displayOptions: { show: { operation: ['getAll'], returnAll: [false] } } },
    {
      displayName: 'Additional Fields', name: 'additionalFields', type: 'collection', placeholder: 'Add Field', default: {},
      displayOptions: { show: { operation: ['create', 'update'] } },
      options: [
        { displayName: 'First Name', name: 'firstName', type: 'string', default: '' },
        { displayName: 'Last Name', name: 'lastName', type: 'string', default: '' },
        { displayName: 'Emails', name: 'emails', type: 'string', default: '', description: 'Comma-separated list of emails' },
        { displayName: 'Organization', name: 'organization', type: 'string', default: '' },
      ],
    },
  ],
  codex: {
    categories: ['Sales'],
    subcategories: { Sales: ['CRM'] },
    alias: ['Affinity', 'CRM', 'Relationship'],
    resources: { primaryDocumentation: [{ url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.affinity/' }] },
  },
};
