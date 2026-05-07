// lib/nodes/salesmate/Salesmate.node.ts
// Salesmate Node — Manage activities, companies, and deals
// Based on n8n-nodes-base.salesmate

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const salesmateNode: INodeTypeDescription = {
  displayName: 'Salesmate',
  name: 'n8n-nodes-base.salesmate',
  group: ['transform'],
  version: 1,
  description: 'Consume Salesmate API',
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  defaults: { name: 'Salesmate' },
  icon: 'fa:handshake',
  iconColor: 'blue',
  inputs: ['main'],
  outputs: ['main'],
  credentials: [
    { name: 'salesmateApi', required: true },
  ],
  properties: [
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        { name: 'Activity', value: 'activity' },
        { name: 'Company', value: 'company' },
        { name: 'Deal', value: 'deal' },
      ],
      default: 'activity',
    },
    // ── Activity Operations ──
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['activity'] } },
      options: [
        { name: 'Create', value: 'create', action: 'Create an activity' },
        { name: 'Delete', value: 'delete', action: 'Delete an activity' },
        { name: 'Get', value: 'get', action: 'Get an activity' },
        { name: 'Get Many', value: 'getAll', action: 'Get many activities' },
        { name: 'Update', value: 'update', action: 'Update an activity' },
      ],
      default: 'create',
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
      default: 'create',
    },
    // ── Deal Operations ──
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['deal'] } },
      options: [
        { name: 'Create', value: 'create', action: 'Create a deal' },
        { name: 'Delete', value: 'delete', action: 'Delete a deal' },
        { name: 'Get', value: 'get', action: 'Get a deal' },
        { name: 'Get Many', value: 'getAll', action: 'Get many deals' },
        { name: 'Update', value: 'update', action: 'Update a deal' },
      ],
      default: 'create',
    },
    // ── Shared Fields ──
    {
      displayName: 'Activity ID',
      name: 'activityId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['activity'], operation: ['get', 'update', 'delete'] } },
    },
    {
      displayName: 'Company ID',
      name: 'companyId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['company'], operation: ['get', 'update', 'delete'] } },
    },
    {
      displayName: 'Deal ID',
      name: 'dealId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['deal'], operation: ['get', 'update', 'delete'] } },
    },
    {
      displayName: 'Title',
      name: 'title',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { operation: ['create'] } },
      description: 'Title of the activity, company, or deal',
    },
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      displayOptions: { show: { operation: ['getAll'] } },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 25,
      typeOptions: { minValue: 1 },
      displayOptions: { show: { operation: ['getAll'], returnAll: [false] } },
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: { show: { operation: ['create', 'update'] } },
      options: [
        { displayName: 'Description', name: 'description', type: 'string', default: '' },
        { displayName: 'Owner', name: 'owner', type: 'string', default: '' },
        { displayName: 'Tags', name: 'tags', type: 'string', default: '', description: 'Comma-separated list of tags' },
      ],
    },
  ],
  codex: {
    categories: ['Sales'],
    subcategories: { Sales: ['CRM'] },
    alias: ['Salesmate', 'CRM', 'Deal', 'Activity'],
    resources: {
      primaryDocumentation: [{ url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.salesmate/' }],
    },
  },
};
