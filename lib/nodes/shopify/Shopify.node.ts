// lib/nodes/shopify/Shopify.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const shopifyNode: INodeTypeDescription = {
  displayName: 'Shopify',
  name: 'shopify',
  icon: 'file:shopify.svg',
  group: ['output'],
  version: [1, 2],
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Manage Shopify orders, products, customers, and inventory',
  defaults: {
    name: 'Shopify',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'shopifyAccessTokenApi',
      required: true,
      displayOptions: {
        show: {
          authentication: ['accessToken'],
        },
      },
    },
    {
      name: 'shopifyOAuth2Api',
      required: true,
      displayOptions: {
        show: {
          authentication: ['oAuth2'],
        },
      },
    },
  ],
  properties: [
    {
      displayName: 'Authentication',
      name: 'authentication',
      type: 'options',
      options: [
        {
          name: 'Access Token',
          value: 'accessToken',
        },
        {
          name: 'OAuth2',
          value: 'oAuth2',
        },
      ],
      default: 'accessToken',
    },
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Order',
          value: 'order',
        },
        {
          name: 'Product',
          value: 'product',
        },
        {
          name: 'Customer',
          value: 'customer',
        },
        {
          name: 'Inventory',
          value: 'inventory',
        },
      ],
      default: 'order',
    },
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['order'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Create an order',
          action: 'Create an order',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get an order',
          action: 'Get an order',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many orders',
          action: 'Get many orders',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update an order',
          action: 'Update an order',
        },
        {
          name: 'Cancel',
          value: 'cancel',
          description: 'Cancel an order',
          action: 'Cancel an order',
        },
        {
          name: 'Close',
          value: 'close',
          description: 'Close an order',
          action: 'Close an order',
        },
      ],
      default: 'getAll',
    },
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['product'],
        },
      },
      options: [
        {
          name: 'Create',
          value: 'create',
          description: 'Create a product',
          action: 'Create a product',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a product',
          action: 'Get a product',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many products',
          action: 'Get many products',
        },
        {
          name: 'Update',
          value: 'update',
          description: 'Update a product',
          action: 'Update a product',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a product',
          action: 'Delete a product',
        },
      ],
      default: 'getAll',
    },
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['customer'],
        },
      },
      options: [
        {
          name: 'Get',
          value: 'get',
          description: 'Get a customer',
          action: 'Get a customer',
        },
        {
          name: 'Get Many',
          value: 'getAll',
          description: 'Get many customers',
          action: 'Get many customers',
        },
        {
          name: 'Search',
          value: 'search',
          description: 'Search customers',
          action: 'Search customers',
        },
      ],
      default: 'getAll',
    },
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['inventory'],
        },
      },
      options: [
        {
          name: 'Get Level',
          value: 'getLevel',
          description: 'Get inventory level',
          action: 'Get inventory level',
        },
        {
          name: 'Adjust',
          value: 'adjust',
          description: 'Adjust inventory level',
          action: 'Adjust inventory',
        },
        {
          name: 'Set',
          value: 'set',
          description: 'Set inventory level',
          action: 'Set inventory',
        },
      ],
      default: 'getLevel',
    },
    {
      displayName: 'Order ID',
      name: 'orderId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['order'],
          operation: ['get', 'update', 'cancel', 'close'],
        },
      },
    },
    {
      displayName: 'Product ID',
      name: 'productId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['product'],
          operation: ['get', 'update', 'delete'],
        },
      },
    },
    {
      displayName: 'Customer ID',
      name: 'customerId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['customer'],
          operation: ['get'],
        },
      },
    },
    {
      displayName: 'Title',
      name: 'title',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['product'],
          operation: ['create'],
        },
      },
      description: 'Product title',
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['product'],
          operation: ['create', 'update'],
        },
      },
      options: [
        {
          displayName: 'Description (HTML)',
          name: 'body_html',
          type: 'string',
          typeOptions: {
            rows: 4,
          },
          default: '',
        },
        {
          displayName: 'Vendor',
          name: 'vendor',
          type: 'string',
          default: '',
        },
        {
          displayName: 'Product Type',
          name: 'product_type',
          type: 'string',
          default: '',
        },
        {
          displayName: 'Tags',
          name: 'tags',
          type: 'string',
          default: '',
          description: 'Comma-separated tags',
        },
        {
          displayName: 'Status',
          name: 'status',
          type: 'options',
          options: [
            { name: 'Active', value: 'active' },
            { name: 'Archived', value: 'archived' },
            { name: 'Draft', value: 'draft' },
          ],
          default: 'active',
        },
      ],
    },
    {
      displayName: 'Inventory Item ID',
      name: 'inventoryItemId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['inventory'],
        },
      },
    },
    {
      displayName: 'Location ID',
      name: 'locationId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['inventory'],
          operation: ['adjust', 'set'],
        },
      },
    },
    {
      displayName: 'Adjustment',
      name: 'adjustment',
      type: 'number',
      default: 0,
      required: true,
      displayOptions: {
        show: {
          resource: ['inventory'],
          operation: ['adjust'],
        },
      },
    },
    {
      displayName: 'Available Quantity',
      name: 'available',
      type: 'number',
      default: 0,
      required: true,
      displayOptions: {
        show: {
          resource: ['inventory'],
          operation: ['set'],
        },
      },
    },
    {
      displayName: 'Query',
      name: 'query',
      type: 'string',
      default: '',
      required: true,
      displayOptions: {
        show: {
          resource: ['customer'],
          operation: ['search'],
        },
      },
      placeholder: 'email:john@example.com',
    },
    {
      displayName: 'Filters',
      name: 'filters',
      type: 'collection',
      placeholder: 'Add Filter',
      default: {},
      displayOptions: {
        show: {
          resource: ['order'],
          operation: ['getAll'],
        },
      },
      options: [
        {
          displayName: 'Status',
          name: 'status',
          type: 'options',
          options: [
            { name: 'Any', value: 'any' },
            { name: 'Open', value: 'open' },
            { name: 'Closed', value: 'closed' },
            { name: 'Cancelled', value: 'cancelled' },
          ],
          default: 'any',
        },
        {
          displayName: 'Financial Status',
          name: 'financial_status',
          type: 'options',
          options: [
            { name: 'Any', value: 'any' },
            { name: 'Pending', value: 'pending' },
            { name: 'Paid', value: 'paid' },
            { name: 'Refunded', value: 'refunded' },
          ],
          default: 'any',
        },
        {
          displayName: 'Created After',
          name: 'created_at_min',
          type: 'dateTime',
          default: '',
        },
        {
          displayName: 'Created Before',
          name: 'created_at_max',
          type: 'dateTime',
          default: '',
        },
      ],
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      typeOptions: {
        minValue: 1,
        maxValue: 250,
      },
      default: 50,
      displayOptions: {
        show: {
          operation: ['getAll'],
        },
      },
      description: 'Max number of results to return',
    },
  ],
  codex: {
    categories: ['Sales'],
    subcategories: {
      Sales: ['E-Commerce'],
    },
    alias: ['ecommerce', 'store', 'shop', 'orders', 'products'],
  },
};

export default shopifyNode;
