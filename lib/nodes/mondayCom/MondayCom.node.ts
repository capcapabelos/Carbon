// lib/nodes/mondayCom/MondayCom.node.ts
// Monday.com Node — Manage boards, columns, groups, and items
// Based on n8n-nodes-base.mondayCom

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const mondayComNode: INodeTypeDescription = {
  displayName: 'Monday.com',
  name: 'n8n-nodes-base.mondayCom',
  group: ['transform'],
  version: 1,
  description: 'Consume Monday.com API',
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  defaults: { name: 'Monday.com' },
  icon: 'fa:columns',
  iconColor: 'red',
  inputs: ['main'],
  outputs: ['main'],
  credentials: [
    { name: 'mondayComApi', displayOptions: { show: { authentication: ['apiToken'] } } },
    { name: 'mondayComOAuth2Api', displayOptions: { show: { authentication: ['oAuth2'] } } },
  ],
  properties: [
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'options',
      options: [
        { name: 'API Token', value: 'apiToken' },
        { name: 'OAuth2', value: 'oAuth2' },
      ],
      default: 'apiToken',
    },
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        { name: 'Board', value: 'board' },
        { name: 'Board Column', value: 'boardColumn' },
        { name: 'Board Group', value: 'boardGroup' },
        { name: 'Board Item', value: 'boardItem' },
      ],
      default: 'boardItem',
    },
    // ── Board Operations ──
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['board'] } },
      options: [
        { name: 'Archive', value: 'archive', action: 'Archive a board' },
        { name: 'Create', value: 'create', action: 'Create a board' },
        { name: 'Get', value: 'get', action: 'Get a board' },
        { name: 'Get Many', value: 'getAll', action: 'Get many boards' },
      ],
      default: 'getAll',
    },
    // ── Board Column Operations ──
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['boardColumn'] } },
      options: [
        { name: 'Create', value: 'create', action: 'Create a column' },
        { name: 'Get Many', value: 'getAll', action: 'Get many columns' },
      ],
      default: 'getAll',
    },
    // ── Board Group Operations ──
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['boardGroup'] } },
      options: [
        { name: 'Create', value: 'create', action: 'Create a group' },
        { name: 'Delete', value: 'delete', action: 'Delete a group' },
        { name: 'Get Many', value: 'getAll', action: 'Get many groups' },
      ],
      default: 'getAll',
    },
    // ── Board Item Operations ──
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['boardItem'] } },
      options: [
        { name: 'Create', value: 'create', action: 'Create an item' },
        { name: 'Delete', value: 'delete', action: 'Delete an item' },
        { name: 'Get', value: 'get', action: 'Get an item' },
        { name: 'Get By Column Value', value: 'getByColumnValue', action: 'Get item by column value' },
        { name: 'Get Many', value: 'getAll', action: 'Get many items' },
        { name: 'Move', value: 'move', action: 'Move an item to a group' },
      ],
      default: 'create',
    },
    // ── Shared Fields ──
    {
      displayName: 'Board ID',
      name: 'boardId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['board'], operation: ['get', 'archive'] } },
    },
    {
      displayName: 'Board ID',
      name: 'boardId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['boardColumn', 'boardGroup', 'boardItem'] } },
      description: 'The ID of the board',
    },
    {
      displayName: 'Item ID',
      name: 'itemId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['boardItem'], operation: ['get', 'delete', 'move'] } },
    },
    {
      displayName: 'Group ID',
      name: 'groupId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['boardGroup'], operation: ['delete'] } },
    },
    {
      displayName: 'Item Name',
      name: 'itemName',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['boardItem'], operation: ['create'] } },
    },
    {
      displayName: 'Board Name',
      name: 'boardName',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['board'], operation: ['create'] } },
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
    categories: ['Productivity'],
    subcategories: { Productivity: ['Project Management'] },
    alias: ['Monday', 'Board', 'Project', 'Task Management'],
    resources: {
      primaryDocumentation: [{ url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.mondaycom/' }],
    },
  },
};
