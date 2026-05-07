// lib/nodes/copper/Copper.node.ts
// Copper Node — Manage companies, leads, opportunities, persons, projects, tasks
// Based on n8n-nodes-base.copper

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const copperNode: INodeTypeDescription = {
  displayName: 'Copper',
  name: 'n8n-nodes-base.copper',
  group: ['transform'],
  version: 1,
  description: 'Consume Copper CRM API',
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  defaults: { name: 'Copper' },
  icon: 'fa:gem',
  iconColor: 'orange',
  inputs: ['main'],
  outputs: ['main'],
  credentials: [{ name: 'copperApi', required: true }],
  properties: [
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        { name: 'Company', value: 'company' },
        { name: 'Customer Source', value: 'customerSource' },
        { name: 'Lead', value: 'lead' },
        { name: 'Opportunity', value: 'opportunity' },
        { name: 'Person', value: 'person' },
        { name: 'Project', value: 'project' },
        { name: 'Task', value: 'task' },
      ],
      default: 'person',
    },
    // ── Person Operations ──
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
    // ── Company Operations ──
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['company'] } },
      options: [
        { name: 'Create', value: 'create', action: 'Create a company' },
        { name: 'Delete', value: 'delete', action: 'Delete a company' },
        { name: 'Get', value: 'get', action: 'Get a company' },
        { name: 'Get Many', value: 'getAll', action: 'Get many companies' },
        { name: 'Update', value: 'update', action: 'Update a company' },
      ],
      default: 'getAll',
    },
    // ── Lead Operations ──
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['lead'] } },
      options: [
        { name: 'Create', value: 'create', action: 'Create a lead' },
        { name: 'Delete', value: 'delete', action: 'Delete a lead' },
        { name: 'Get', value: 'get', action: 'Get a lead' },
        { name: 'Get Many', value: 'getAll', action: 'Get many leads' },
        { name: 'Update', value: 'update', action: 'Update a lead' },
      ],
      default: 'getAll',
    },
    // ── Opportunity Operations ──
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['opportunity'] } },
      options: [
        { name: 'Create', value: 'create', action: 'Create an opportunity' },
        { name: 'Delete', value: 'delete', action: 'Delete an opportunity' },
        { name: 'Get', value: 'get', action: 'Get an opportunity' },
        { name: 'Get Many', value: 'getAll', action: 'Get many opportunities' },
        { name: 'Update', value: 'update', action: 'Update an opportunity' },
      ],
      default: 'getAll',
    },
    // ── Project/Task/CustomerSource Operations ──
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['project', 'task', 'customerSource'] } },
      options: [
        { name: 'Get Many', value: 'getAll', action: 'Get many resources' },
      ],
      default: 'getAll',
    },
    // ── Shared Fields ──
    { displayName: 'Person ID', name: 'personId', type: 'string', default: '', required: true, displayOptions: { show: { resource: ['person'], operation: ['get', 'update', 'delete'] } } },
    { displayName: 'Company ID', name: 'companyId', type: 'string', default: '', required: true, displayOptions: { show: { resource: ['company'], operation: ['get', 'update', 'delete'] } } },
    { displayName: 'Lead ID', name: 'leadId', type: 'string', default: '', required: true, displayOptions: { show: { resource: ['lead'], operation: ['get', 'update', 'delete'] } } },
    { displayName: 'Opportunity ID', name: 'opportunityId', type: 'string', default: '', required: true, displayOptions: { show: { resource: ['opportunity'], operation: ['get', 'update', 'delete'] } } },
    { displayName: 'Name', name: 'name', type: 'string', default: '', required: true, displayOptions: { show: { operation: ['create'] } }, description: 'Name of the resource to create' },
    { displayName: 'Return All', name: 'returnAll', type: 'boolean', default: false, displayOptions: { show: { operation: ['getAll'] } } },
    { displayName: 'Limit', name: 'limit', type: 'number', default: 50, typeOptions: { minValue: 1 }, displayOptions: { show: { operation: ['getAll'], returnAll: [false] } } },
    {
      displayName: 'Additional Fields', name: 'additionalFields', type: 'collection', placeholder: 'Add Field', default: {},
      displayOptions: { show: { operation: ['create', 'update'] } },
      options: [
        { displayName: 'Email', name: 'email', type: 'string', default: '' },
        { displayName: 'Phone', name: 'phone', type: 'string', default: '' },
        { displayName: 'Address', name: 'address', type: 'string', default: '' },
        { displayName: 'Tags', name: 'tags', type: 'string', default: '', description: 'Comma-separated list of tags' },
      ],
    },
  ],
  codex: {
    categories: ['Sales'],
    subcategories: { Sales: ['CRM'] },
    alias: ['Copper', 'CRM', 'Lead', 'Opportunity', 'ProsperWorks'],
    resources: { primaryDocumentation: [{ url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.copper/' }] },
  },
};
