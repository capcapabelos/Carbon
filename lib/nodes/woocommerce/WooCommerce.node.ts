// lib/nodes/woocommerce/WooCommerce.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const wooCommerceNode: INodeTypeDescription = {
  displayName: 'WooCommerce',
  name: 'n8n-nodes-base.wooCommerce',
  icon: 'file:wooCommerce.svg',
  group: ['output'],
  version: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Consume WooCommerce API',
  defaults: {
    name: 'WooCommerce',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'wooCommerceApi',
      required: true,
    },
  ],
  properties: [
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Customer',
          value: 'customer',
        },
        {
          name: 'Order',
          value: 'order',
        },
        {
          name: 'Product',
          value: 'product',
        },
      ],
      default: 'product',
    },
    // Customer Operations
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
          name: 'Create',
          value: 'create',
          description: 'Create a customer',
          action: 'Create a customer',
        },
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a customer',
          action: 'Delete a customer',
        },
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
          name: 'Update',
          value: 'update',
          description: 'Update a customer',
          action: 'Update a customer',
        },
      ],
      default: 'create',
    },
    // Product Operations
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
          name: 'Delete',
          value: 'delete',
          description: 'Delete a product',
          action: 'Delete a product',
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
      ],
      default: 'create',
    },
    // Order Operations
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
          name: 'Delete',
          value: 'delete',
          description: 'Delete an order',
          action: 'Delete an order',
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
      ],
      default: 'create',
    },
    // Customer Fields - Create
    {
      displayName: 'Email',
      name: 'email',
      type: 'string',
      placeholder: 'name@email.com',
      required: true,
      displayOptions: {
        show: {
          resource: ['customer'],
          operation: ['create'],
        },
      },
      default: '',
      description: 'The email address for the customer',
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['customer'],
          operation: ['create'],
        },
      },
      options: [
        {
          displayName: 'First Name',
          name: 'first_name',
          type: 'string',
          default: '',
        },
        {
          displayName: 'Last Name',
          name: 'last_name',
          type: 'string',
          default: '',
        },
        {
          displayName: 'Username',
          name: 'username',
          type: 'string',
          default: '',
        },
        {
          displayName: 'Password',
          name: 'password',
          type: 'string',
          typeOptions: { password: true },
          default: '',
        },
      ],
    },
    // Customer Fields - Get/Delete/Update
    {
      displayName: 'Customer ID',
      name: 'customerId',
      type: 'string',
      required: true,
      displayOptions: {
        show: {
          resource: ['customer'],
          operation: ['get', 'delete', 'update'],
        },
      },
      default: '',
      description: 'The ID of the customer',
    },
    // Customer Fields - Get All
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      displayOptions: {
        show: {
          resource: ['customer'],
          operation: ['getAll'],
        },
      },
      default: false,
      description: 'Whether to return all results or only up to a given limit',
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      displayOptions: {
        show: {
          resource: ['customer'],
          operation: ['getAll'],
          returnAll: [false],
        },
      },
      typeOptions: {
        minValue: 1,
        maxValue: 100,
      },
      default: 50,
      description: 'Max number of results to return',
    },
    {
      displayName: 'Filters',
      name: 'filters',
      type: 'collection',
      placeholder: 'Add Filter',
      default: {},
      displayOptions: {
        show: {
          resource: ['customer'],
          operation: ['getAll'],
        },
      },
      options: [
        {
          displayName: 'Email',
          name: 'email',
          type: 'string',
          default: '',
          description: 'Limit result set to resources with a specific email',
        },
        {
          displayName: 'Order',
          name: 'order',
          type: 'options',
          options: [
            { name: 'ASC', value: 'asc' },
            { name: 'DESC', value: 'desc' },
          ],
          default: 'desc',
          description: 'Order sort attribute ascending or descending',
        },
        {
          displayName: 'Order By',
          name: 'orderby',
          type: 'options',
          options: [
            { name: 'ID', value: 'id' },
            { name: 'Include', value: 'include' },
            { name: 'Name', value: 'name' },
            { name: 'Registered Date', value: 'registered_date' },
          ],
          default: 'id',
          description: 'Sort collection by object attribute',
        },
        {
          displayName: 'Search',
          name: 'search',
          type: 'string',
          default: '',
          description: 'Limit results to those matching a string',
        },
      ],
    },
    // Customer Fields - Update
    {
      displayName: 'Update Fields',
      name: 'updateFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['customer'],
          operation: ['update'],
        },
      },
      options: [
        {
          displayName: 'Email',
          name: 'email',
          type: 'string',
          default: '',
        },
        {
          displayName: 'First Name',
          name: 'first_name',
          type: 'string',
          default: '',
        },
        {
          displayName: 'Last Name',
          name: 'last_name',
          type: 'string',
          default: '',
        },
        {
          displayName: 'Password',
          name: 'password',
          type: 'string',
          typeOptions: { password: true },
          default: '',
        },
        {
          displayName: 'Username',
          name: 'username',
          type: 'string',
          default: '',
        },
      ],
    },
    // Product Fields - Create
    {
      displayName: 'Name',
      name: 'name',
      type: 'string',
      required: true,
      displayOptions: {
        show: {
          resource: ['product'],
          operation: ['create'],
        },
      },
      default: '',
      description: 'Product name',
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
          operation: ['create'],
        },
      },
      options: [
        {
          displayName: 'Category Names or IDs',
          name: 'categories',
          type: 'multiOptions',
          typeOptions: {
            loadOptionsMethod: 'getCategories',
          },
          default: [],
          description: 'List of categories. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
        },
        {
          displayName: 'Description',
          name: 'description',
          type: 'string',
          default: '',
          description: 'Product description',
        },
        {
          displayName: 'Price',
          name: 'regular_price',
          type: 'string',
          default: '',
          description: 'Product regular price',
        },
        {
          displayName: 'Sale Price',
          name: 'sale_price',
          type: 'string',
          default: '',
          description: 'Product sale price',
        },
        {
          displayName: 'SKU',
          name: 'sku',
          type: 'string',
          default: '',
          description: 'Unique identifier (Stock Keeping Unit)',
        },
        {
          displayName: 'Status',
          name: 'status',
          type: 'options',
          options: [
            { name: 'Draft', value: 'draft' },
            { name: 'Pending', value: 'pending' },
            { name: 'Private', value: 'private' },
            { name: 'Published', value: 'publish' },
          ],
          default: 'publish',
          description: 'Product status',
        },
        {
          displayName: 'Stock Quantity',
          name: 'stock_quantity',
          type: 'number',
          default: 0,
          description: 'Stock quantity',
        },
        {
          displayName: 'Type',
          name: 'type',
          type: 'options',
          options: [
            { name: 'Simple', value: 'simple' },
            { name: 'Grouped', value: 'grouped' },
            { name: 'External', value: 'external' },
            { name: 'Variable', value: 'variable' },
          ],
          default: 'simple',
          description: 'Product type',
        },
        {
          displayName: 'Virtual',
          name: 'virtual',
          type: 'boolean',
          default: false,
          description: 'Whether the product is virtual',
        },
      ],
    },
    // Product Fields - Get/Delete/Update
    {
      displayName: 'Product ID',
      name: 'productId',
      type: 'string',
      required: true,
      displayOptions: {
        show: {
          resource: ['product'],
          operation: ['get', 'delete', 'update'],
        },
      },
      default: '',
      description: 'The ID of the product',
    },
    // Product Fields - Get All
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      displayOptions: {
        show: {
          resource: ['product'],
          operation: ['getAll'],
        },
      },
      default: false,
      description: 'Whether to return all results or only up to a given limit',
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      displayOptions: {
        show: {
          resource: ['product'],
          operation: ['getAll'],
          returnAll: [false],
        },
      },
      typeOptions: {
        minValue: 1,
        maxValue: 100,
      },
      default: 50,
      description: 'Max number of results to return',
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          resource: ['product'],
          operation: ['getAll'],
        },
      },
      options: [
        {
          displayName: 'Category',
          name: 'category',
          type: 'string',
          default: '',
          description: 'Limit result set to products assigned a specific category ID',
        },
        {
          displayName: 'Featured',
          name: 'featured',
          type: 'boolean',
          default: false,
          description: 'Whether to limit result set to featured products',
        },
        {
          displayName: 'Max Price',
          name: 'maxPrice',
          type: 'string',
          default: '',
          description: 'Limit result set to products based on a maximum price',
        },
        {
          displayName: 'Min Price',
          name: 'minPrice',
          type: 'string',
          default: '',
          description: 'Limit result set to products based on a minimum price',
        },
        {
          displayName: 'Order',
          name: 'order',
          type: 'options',
          options: [
            { name: 'ASC', value: 'asc' },
            { name: 'DESC', value: 'desc' },
          ],
          default: 'desc',
        },
        {
          displayName: 'Order By',
          name: 'orderBy',
          type: 'options',
          options: [
            { name: 'Date', value: 'date' },
            { name: 'ID', value: 'id' },
            { name: 'Include', value: 'include' },
            { name: 'Price', value: 'price' },
            { name: 'Slug', value: 'slug' },
            { name: 'Title', value: 'title' },
          ],
          default: 'date',
        },
        {
          displayName: 'Search',
          name: 'search',
          type: 'string',
          default: '',
          description: 'Limit results to those matching a string',
        },
        {
          displayName: 'SKU',
          name: 'sku',
          type: 'string',
          default: '',
          description: 'Limit result set to products with a specific SKU',
        },
        {
          displayName: 'Status',
          name: 'status',
          type: 'options',
          options: [
            { name: 'Any', value: 'any' },
            { name: 'Draft', value: 'draft' },
            { name: 'Pending', value: 'pending' },
            { name: 'Private', value: 'private' },
            { name: 'Published', value: 'publish' },
          ],
          default: 'any',
        },
        {
          displayName: 'Stock Status',
          name: 'stockStatus',
          type: 'options',
          options: [
            { name: 'In Stock', value: 'instock' },
            { name: 'On Back Order', value: 'onbackorder' },
            { name: 'Out of Stock', value: 'outofstock' },
          ],
          default: 'instock',
        },
        {
          displayName: 'Tag',
          name: 'tag',
          type: 'string',
          default: '',
          description: 'Limit result set to products assigned a specific tag ID',
        },
        {
          displayName: 'Type',
          name: 'type',
          type: 'options',
          options: [
            { name: 'Simple', value: 'simple' },
            { name: 'Grouped', value: 'grouped' },
            { name: 'External', value: 'external' },
            { name: 'Variable', value: 'variable' },
          ],
          default: 'simple',
        },
      ],
    },
    // Product Fields - Update
    {
      displayName: 'Update Fields',
      name: 'updateFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['product'],
          operation: ['update'],
        },
      },
      options: [
        {
          displayName: 'Description',
          name: 'description',
          type: 'string',
          default: '',
        },
        {
          displayName: 'Name',
          name: 'name',
          type: 'string',
          default: '',
        },
        {
          displayName: 'Price',
          name: 'regular_price',
          type: 'string',
          default: '',
        },
        {
          displayName: 'Sale Price',
          name: 'sale_price',
          type: 'string',
          default: '',
        },
        {
          displayName: 'SKU',
          name: 'sku',
          type: 'string',
          default: '',
        },
        {
          displayName: 'Status',
          name: 'status',
          type: 'options',
          options: [
            { name: 'Draft', value: 'draft' },
            { name: 'Pending', value: 'pending' },
            { name: 'Private', value: 'private' },
            { name: 'Published', value: 'publish' },
          ],
          default: 'publish',
        },
        {
          displayName: 'Stock Quantity',
          name: 'stock_quantity',
          type: 'number',
          default: 0,
        },
      ],
    },
    // Order Fields - Create
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['order'],
          operation: ['create'],
        },
      },
      options: [
        {
          displayName: 'Currency',
          name: 'currency',
          type: 'string',
          default: 'USD',
          description: 'Currency the order was created with, in ISO format',
        },
        {
          displayName: 'Customer ID',
          name: 'customer_id',
          type: 'number',
          default: 0,
          description: 'User ID who owns the order. 0 for guests',
        },
        {
          displayName: 'Customer Note',
          name: 'customer_note',
          type: 'string',
          default: '',
          description: 'Note left by customer during checkout',
        },
        {
          displayName: 'Payment Method',
          name: 'payment_method',
          type: 'string',
          default: '',
          description: 'Payment method ID',
        },
        {
          displayName: 'Payment Method Title',
          name: 'payment_method_title',
          type: 'string',
          default: '',
          description: 'Payment method title',
        },
        {
          displayName: 'Status',
          name: 'status',
          type: 'options',
          options: [
            { name: 'Cancelled', value: 'cancelled' },
            { name: 'Completed', value: 'completed' },
            { name: 'Failed', value: 'failed' },
            { name: 'On Hold', value: 'on-hold' },
            { name: 'Pending', value: 'pending' },
            { name: 'Processing', value: 'processing' },
            { name: 'Refunded', value: 'refunded' },
          ],
          default: 'pending',
          description: 'Order status',
        },
        {
          displayName: 'Transaction ID',
          name: 'transaction_id',
          type: 'string',
          default: '',
          description: 'Unique transaction ID',
        },
      ],
    },
    // Order Fields - Get/Delete/Update
    {
      displayName: 'Order ID',
      name: 'orderId',
      type: 'string',
      required: true,
      displayOptions: {
        show: {
          resource: ['order'],
          operation: ['get', 'delete', 'update'],
        },
      },
      default: '',
      description: 'The ID of the order',
    },
    // Order Fields - Get All
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      displayOptions: {
        show: {
          resource: ['order'],
          operation: ['getAll'],
        },
      },
      default: false,
      description: 'Whether to return all results or only up to a given limit',
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      displayOptions: {
        show: {
          resource: ['order'],
          operation: ['getAll'],
          returnAll: [false],
        },
      },
      typeOptions: {
        minValue: 1,
        maxValue: 100,
      },
      default: 50,
      description: 'Max number of results to return',
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      displayOptions: {
        show: {
          resource: ['order'],
          operation: ['getAll'],
        },
      },
      options: [
        {
          displayName: 'After',
          name: 'after',
          type: 'dateTime',
          default: '',
          description: 'Limit response to resources published after a given date',
        },
        {
          displayName: 'Before',
          name: 'before',
          type: 'dateTime',
          default: '',
          description: 'Limit response to resources published before a given date',
        },
        {
          displayName: 'Customer',
          name: 'customer',
          type: 'string',
          default: '',
          description: 'Limit result set to orders assigned a specific customer',
        },
        {
          displayName: 'Order',
          name: 'order',
          type: 'options',
          options: [
            { name: 'ASC', value: 'asc' },
            { name: 'DESC', value: 'desc' },
          ],
          default: 'desc',
        },
        {
          displayName: 'Order By',
          name: 'orderBy',
          type: 'options',
          options: [
            { name: 'Date', value: 'date' },
            { name: 'ID', value: 'id' },
            { name: 'Include', value: 'include' },
            { name: 'Slug', value: 'slug' },
            { name: 'Title', value: 'title' },
          ],
          default: 'date',
        },
        {
          displayName: 'Product',
          name: 'product',
          type: 'string',
          default: '',
          description: 'Limit result set to orders assigned a specific product',
        },
        {
          displayName: 'Search',
          name: 'search',
          type: 'string',
          default: '',
          description: 'Limit results to those matching a string',
        },
        {
          displayName: 'Status',
          name: 'status',
          type: 'options',
          options: [
            { name: 'Any', value: 'any' },
            { name: 'Cancelled', value: 'cancelled' },
            { name: 'Completed', value: 'completed' },
            { name: 'Failed', value: 'failed' },
            { name: 'On Hold', value: 'on-hold' },
            { name: 'Pending', value: 'pending' },
            { name: 'Processing', value: 'processing' },
            { name: 'Refunded', value: 'refunded' },
          ],
          default: 'any',
        },
      ],
    },
    // Order Fields - Update
    {
      displayName: 'Update Fields',
      name: 'updateFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['order'],
          operation: ['update'],
        },
      },
      options: [
        {
          displayName: 'Currency',
          name: 'currency',
          type: 'string',
          default: '',
        },
        {
          displayName: 'Customer ID',
          name: 'customerId',
          type: 'string',
          default: '',
        },
        {
          displayName: 'Customer Note',
          name: 'customerNote',
          type: 'string',
          default: '',
        },
        {
          displayName: 'Payment Method',
          name: 'paymentMethodId',
          type: 'string',
          default: '',
        },
        {
          displayName: 'Payment Method Title',
          name: 'paymentMethodTitle',
          type: 'string',
          default: '',
        },
        {
          displayName: 'Status',
          name: 'status',
          type: 'options',
          options: [
            { name: 'Cancelled', value: 'cancelled' },
            { name: 'Completed', value: 'completed' },
            { name: 'Failed', value: 'failed' },
            { name: 'On Hold', value: 'on-hold' },
            { name: 'Pending', value: 'pending' },
            { name: 'Processing', value: 'processing' },
            { name: 'Refunded', value: 'refunded' },
          ],
          default: 'pending',
        },
        {
          displayName: 'Transaction ID',
          name: 'transactionID',
          type: 'string',
          default: '',
        },
      ],
    },
  ],
};