// lib/nodes/activeCampaign/ActiveCampaign.node.ts
// ActiveCampaign Node — Manage contacts, deals, e-commerce orders, and more
// Based on n8n-nodes-base.activeCampaign

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const activeCampaignNode: INodeTypeDescription = {
  displayName: 'ActiveCampaign',
  name: 'n8n-nodes-base.activeCampaign',
  group: ['transform'],
  version: 1,
  description: 'Consume ActiveCampaign API',
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  defaults: { name: 'ActiveCampaign' },
  icon: 'fa:envelope-open-text',
  iconColor: 'blue',
  inputs: ['main'],
  outputs: ['main'],
  credentials: [
    { name: 'activeCampaignApi', required: true },
  ],
  properties: [
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        { name: 'Account', value: 'account' },
        { name: 'Account Contact', value: 'accountContact' },
        { name: 'Connection', value: 'connection' },
        { name: 'Contact', value: 'contact' },
        { name: 'Contact List', value: 'contactList' },
        { name: 'Contact Tag', value: 'contactTag' },
        { name: 'Deal', value: 'deal' },
        { name: 'Deal Note', value: 'dealNote' },
        { name: 'E-Commerce Customer', value: 'ecommerceCustomer' },
        { name: 'E-Commerce Order', value: 'ecommerceOrder' },
        { name: 'E-Commerce Order Products', value: 'ecommerceOrderProducts' },
        { name: 'List', value: 'list' },
        { name: 'Tag', value: 'tag' },
      ],
      default: 'contact',
    },
    // ── Contact Operations ──
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['contact'] } },
      options: [
        { name: 'Create', value: 'create', action: 'Create a contact' },
        { name: 'Create or Update', value: 'createOrUpdate', action: 'Create or update a contact' },
        { name: 'Delete', value: 'delete', action: 'Delete a contact' },
        { name: 'Get', value: 'get', action: 'Get a contact' },
        { name: 'Get Many', value: 'getAll', action: 'Get many contacts' },
        { name: 'Update', value: 'update', action: 'Update a contact' },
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
        { name: 'Create Note', value: 'createNote', action: 'Create a deal note' },
        { name: 'Delete', value: 'delete', action: 'Delete a deal' },
        { name: 'Get', value: 'get', action: 'Get a deal' },
        { name: 'Get Many', value: 'getAll', action: 'Get many deals' },
        { name: 'Update', value: 'update', action: 'Update a deal' },
      ],
      default: 'create',
    },
    // ── Account Operations ──
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['account'] } },
      options: [
        { name: 'Create', value: 'create', action: 'Create an account' },
        { name: 'Delete', value: 'delete', action: 'Delete an account' },
        { name: 'Get', value: 'get', action: 'Get an account' },
        { name: 'Get Many', value: 'getAll', action: 'Get many accounts' },
        { name: 'Update', value: 'update', action: 'Update an account' },
      ],
      default: 'create',
    },
    // ── E-Commerce Order Operations ──
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['ecommerceOrder'] } },
      options: [
        { name: 'Create', value: 'create', action: 'Create an order' },
        { name: 'Delete', value: 'delete', action: 'Delete an order' },
        { name: 'Get', value: 'get', action: 'Get an order' },
        { name: 'Get Many', value: 'getAll', action: 'Get many orders' },
        { name: 'Update', value: 'update', action: 'Update an order' },
      ],
      default: 'create',
    },
    // ── Generic Operations for remaining resources ──
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['tag', 'list', 'connection', 'accountContact', 'contactList', 'contactTag', 'dealNote', 'ecommerceCustomer', 'ecommerceOrderProducts'] } },
      options: [
        { name: 'Create', value: 'create', action: 'Create a resource' },
        { name: 'Delete', value: 'delete', action: 'Delete a resource' },
        { name: 'Get', value: 'get', action: 'Get a resource' },
        { name: 'Get Many', value: 'getAll', action: 'Get many resources' },
        { name: 'Update', value: 'update', action: 'Update a resource' },
      ],
      default: 'create',
    },
    // ── Shared Fields ──
    {
      displayName: 'Resource ID',
      name: 'resourceId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { operation: ['get', 'update', 'delete'] } },
      description: 'ID of the resource to operate on',
    },
    {
      displayName: 'Email',
      name: 'email',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'name@email.com',
      displayOptions: { show: { resource: ['contact'], operation: ['create', 'createOrUpdate'] } },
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
      default: 50,
      typeOptions: { minValue: 1 },
      displayOptions: { show: { operation: ['getAll'], returnAll: [false] } },
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: { show: { operation: ['create', 'update', 'createOrUpdate'] } },
      options: [
        { displayName: 'First Name', name: 'firstName', type: 'string', default: '' },
        { displayName: 'Last Name', name: 'lastName', type: 'string', default: '' },
        { displayName: 'Phone', name: 'phone', type: 'string', default: '' },
        { displayName: 'Field Values', name: 'fieldValues', type: 'string', default: '', description: 'Custom field values as JSON' },
      ],
    },
  ],
  codex: {
    categories: ['Marketing & Content'],
    subcategories: { 'Marketing & Content': ['Email'] },
    alias: ['ActiveCampaign', 'Email', 'Marketing', 'CRM', 'Automation'],
    resources: {
      primaryDocumentation: [{ url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.activecampaign/' }],
    },
  },
};
