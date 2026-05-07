// lib/nodes/freshdesk/Freshdesk.node.ts
// Freshdesk Node — Manage tickets, contacts, and companies
// Based on n8n-nodes-base.freshdesk

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const freshdeskNode: INodeTypeDescription = {
  displayName: 'Freshdesk',
  name: 'n8n-nodes-base.freshdesk',
  group: ['output'],
  version: 1,
  description: 'Consume Freshdesk API',
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  defaults: { name: 'Freshdesk' },
  icon: 'fa:headset',
  iconColor: 'green',
  inputs: ['main'],
  outputs: ['main'],
  credentials: [
    { name: 'freshdeskApi', required: true },
  ],
  properties: [
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        { name: 'Contact', value: 'contact' },
        { name: 'Company', value: 'company' },
        { name: 'Ticket', value: 'ticket' },
      ],
      default: 'ticket',
    },
    // ── Ticket Operations ──
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['ticket'] } },
      options: [
        { name: 'Create', value: 'create', description: 'Create a ticket', action: 'Create a ticket' },
        { name: 'Delete', value: 'delete', description: 'Delete a ticket', action: 'Delete a ticket' },
        { name: 'Get', value: 'get', description: 'Get a ticket', action: 'Get a ticket' },
        { name: 'Get Many', value: 'getAll', description: 'Get many tickets', action: 'Get many tickets' },
        { name: 'Update', value: 'update', description: 'Update a ticket', action: 'Update a ticket' },
      ],
      default: 'create',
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
        { name: 'Delete', value: 'delete', action: 'Delete a contact' },
        { name: 'Get', value: 'get', action: 'Get a contact' },
        { name: 'Get Many', value: 'getAll', action: 'Get many contacts' },
        { name: 'Update', value: 'update', action: 'Update a contact' },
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
    // ── Shared Fields ──
    {
      displayName: 'Ticket ID',
      name: 'ticketId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['ticket'], operation: ['get', 'update', 'delete'] } },
    },
    {
      displayName: 'Contact ID',
      name: 'contactId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['contact'], operation: ['get', 'update', 'delete'] } },
    },
    {
      displayName: 'Company ID',
      name: 'companyId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['company'], operation: ['get', 'update', 'delete'] } },
    },
    // ── Ticket Create Fields ──
    {
      displayName: 'Subject',
      name: 'subject',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['ticket'], operation: ['create'] } },
    },
    {
      displayName: 'Description',
      name: 'description',
      type: 'string',
      typeOptions: { rows: 5 },
      default: '',
      displayOptions: { show: { resource: ['ticket'], operation: ['create'] } },
    },
    {
      displayName: 'Requester Email',
      name: 'email',
      type: 'string',
      default: '',
      placeholder: 'name@email.com',
      displayOptions: { show: { resource: ['ticket'], operation: ['create'] } },
    },
    {
      displayName: 'Status',
      name: 'status',
      type: 'options',
      options: [
        { name: 'Open', value: 2 },
        { name: 'Pending', value: 3 },
        { name: 'Resolved', value: 4 },
        { name: 'Closed', value: 5 },
      ],
      default: 2,
      displayOptions: { show: { resource: ['ticket'], operation: ['create', 'update'] } },
    },
    {
      displayName: 'Priority',
      name: 'priority',
      type: 'options',
      options: [
        { name: 'Low', value: 1 },
        { name: 'Medium', value: 2 },
        { name: 'High', value: 3 },
        { name: 'Urgent', value: 4 },
      ],
      default: 1,
      displayOptions: { show: { resource: ['ticket'], operation: ['create', 'update'] } },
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
  ],
  codex: {
    categories: ['Communication'],
    subcategories: { Communication: ['Help Desk'] },
    alias: ['Freshdesk', 'Ticket', 'Support', 'Help Desk'],
    resources: {
      primaryDocumentation: [{ url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.freshdesk/' }],
    },
  },
};
