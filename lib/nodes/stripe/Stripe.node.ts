// lib/nodes/stripe/Stripe.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const stripeNode: INodeTypeDescription = {
  displayName: 'Stripe',
  name: 'n8n-nodes-base.stripe',
  icon: 'file:stripe.svg',
  group: ['transform'],
  version: [1],
  defaultVersion: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Consume the Stripe API',
  defaults: {
    name: 'Stripe',
  },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'stripeApi',
      required: true,
    },
  ],
  properties: [
    // ---------------------------------------------------------------
    // Resource
    // ---------------------------------------------------------------
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        { name: 'Balance', value: 'balance' },
        { name: 'Charge', value: 'charge' },
        { name: 'Coupon', value: 'coupon' },
        { name: 'Customer', value: 'customer' },
        { name: 'Customer Card', value: 'customerCard' },
        { name: 'Meter Event', value: 'meterEvent' },
        { name: 'Source', value: 'source' },
        { name: 'Token', value: 'token' },
      ],
      default: 'balance',
    },

    // ===============================================================
    // Balance Operations
    // ===============================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: { resource: ['balance'] },
      },
      options: [
        { name: 'Get', value: 'get', description: 'Get the current balance', action: 'Get the balance' },
      ],
      default: 'get',
    },

    // ===============================================================
    // Charge Operations
    // ===============================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: { resource: ['charge'] },
      },
      options: [
        { name: 'Create', value: 'create', description: 'Create a charge', action: 'Create a charge' },
        { name: 'Get', value: 'get', description: 'Get a charge', action: 'Get a charge' },
        { name: 'Get Many', value: 'getAll', description: 'Get many charges', action: 'Get many charges' },
        { name: 'Update', value: 'update', description: 'Update a charge', action: 'Update a charge' },
      ],
      default: 'create',
    },

    // ===============================================================
    // Coupon Operations
    // ===============================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: { resource: ['coupon'] },
      },
      options: [
        { name: 'Create', value: 'create', description: 'Create a coupon', action: 'Create a coupon' },
        { name: 'Get Many', value: 'getAll', description: 'Get many coupons', action: 'Get many coupons' },
      ],
      default: 'create',
    },

    // ===============================================================
    // Customer Operations
    // ===============================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: { resource: ['customer'] },
      },
      options: [
        { name: 'Create', value: 'create', description: 'Create a customer', action: 'Create a customer' },
        { name: 'Delete', value: 'delete', description: 'Delete a customer', action: 'Delete a customer' },
        { name: 'Get', value: 'get', description: 'Get a customer', action: 'Get a customer' },
        { name: 'Get Many', value: 'getAll', description: 'Get many customers', action: 'Get many customers' },
        { name: 'Update', value: 'update', description: 'Update a customer', action: 'Update a customer' },
      ],
      default: 'create',
    },

    // ===============================================================
    // Customer Card Operations
    // ===============================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: { resource: ['customerCard'] },
      },
      options: [
        { name: 'Add', value: 'add', description: 'Add a card to a customer', action: 'Add a card to a customer' },
        { name: 'Get', value: 'get', description: 'Get a customer card', action: 'Get a customer card' },
        { name: 'Remove', value: 'remove', description: 'Remove a card from a customer', action: 'Remove a card from a customer' },
      ],
      default: 'add',
    },

    // ===============================================================
    // Meter Event Operations
    // ===============================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: { resource: ['meterEvent'] },
      },
      options: [
        { name: 'Create', value: 'create', description: 'Create a meter event', action: 'Create a meter event' },
      ],
      default: 'create',
    },

    // ===============================================================
    // Source Operations
    // ===============================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: { resource: ['source'] },
      },
      options: [
        { name: 'Create', value: 'create', description: 'Create a payment source and attach to customer', action: 'Create a source' },
        { name: 'Delete', value: 'delete', description: 'Delete a source', action: 'Delete a source' },
        { name: 'Get', value: 'get', description: 'Get a source', action: 'Get a source' },
      ],
      default: 'create',
    },

    // ===============================================================
    // Token Operations
    // ===============================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: { resource: ['token'] },
      },
      options: [
        { name: 'Create', value: 'create', description: 'Create a card token', action: 'Create a token' },
      ],
      default: 'create',
    },

    // ===============================================================
    // Charge Fields
    // ===============================================================
    {
      displayName: 'Customer ID',
      name: 'customerId',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['charge'],
          operation: ['create'],
        },
      },
      description: 'The ID of the customer to charge',
    },
    {
      displayName: 'Amount',
      name: 'amount',
      type: 'number',
      required: true,
      default: 0,
      displayOptions: {
        show: {
          resource: ['charge'],
          operation: ['create'],
        },
      },
      description: 'Amount in the smallest currency unit (e.g. cents)',
    },
    {
      displayName: 'Currency',
      name: 'currency',
      type: 'options',
      typeOptions: {
        loadOptionsMethod: 'getCurrencies',
      },
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['charge'],
          operation: ['create'],
        },
      },
      description: 'Three-letter ISO currency code',
    },
    {
      displayName: 'Source',
      name: 'source',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['charge'],
          operation: ['create'],
        },
      },
      description: 'The source to use for this charge (token or source ID)',
    },
    {
      displayName: 'Charge ID',
      name: 'chargeId',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['charge'],
          operation: ['get', 'update'],
        },
      },
      description: 'The ID of the charge',
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['charge'],
          operation: ['create'],
        },
      },
      options: [
        {
          displayName: 'Description',
          name: 'description',
          type: 'string',
          default: '',
          description: 'An arbitrary string attached to the charge',
        },
        {
          displayName: 'Metadata',
          name: 'metadata',
          type: 'fixedCollection',
          placeholder: 'Add Metadata',
          default: {},
          options: [
            {
              displayName: 'Values',
              name: 'values',
              values: [
                { displayName: 'Key', name: 'key', type: 'string', default: '' },
                { displayName: 'Value', name: 'value', type: 'string', default: '' },
              ],
            },
          ],
        },
        {
          displayName: 'Receipt Email',
          name: 'receipt_email',
          type: 'string',
          default: '',
          description: 'Email address to send the receipt to',
        },
        {
          displayName: 'Shipping',
          name: 'shipping',
          type: 'json',
          default: '{}',
          description: 'Shipping information for the charge in JSON format',
        },
      ],
    },
    {
      displayName: 'Update Fields',
      name: 'updateFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['charge'],
          operation: ['update'],
        },
      },
      options: [
        {
          displayName: 'Description',
          name: 'description',
          type: 'string',
          default: '',
          description: 'An arbitrary string attached to the charge',
        },
        {
          displayName: 'Metadata',
          name: 'metadata',
          type: 'fixedCollection',
          placeholder: 'Add Metadata',
          default: {},
          options: [
            {
              displayName: 'Values',
              name: 'values',
              values: [
                { displayName: 'Key', name: 'key', type: 'string', default: '' },
                { displayName: 'Value', name: 'value', type: 'string', default: '' },
              ],
            },
          ],
        },
        {
          displayName: 'Receipt Email',
          name: 'receipt_email',
          type: 'string',
          default: '',
          description: 'Email address to send the receipt to',
        },
        {
          displayName: 'Shipping',
          name: 'shipping',
          type: 'json',
          default: '{}',
          description: 'Shipping information for the charge in JSON format',
        },
      ],
    },
    // Return All / Limit for charge getAll
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      displayOptions: {
        show: {
          resource: ['charge'],
          operation: ['getAll'],
        },
      },
      description: 'Whether to return all results or only up to a given limit',
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      displayOptions: {
        show: {
          resource: ['charge'],
          operation: ['getAll'],
          returnAll: [false],
        },
      },
      description: 'Max number of results to return',
    },

    // ===============================================================
    // Coupon Fields
    // ===============================================================
    {
      displayName: 'Duration',
      name: 'duration',
      type: 'options',
      required: true,
      options: [
        { name: 'Forever', value: 'forever' },
        { name: 'Once', value: 'once' },
        { name: 'Repeating', value: 'repeating' },
      ],
      default: 'once',
      displayOptions: {
        show: {
          resource: ['coupon'],
          operation: ['create'],
        },
      },
      description: 'How long the coupon will be in effect',
    },
    {
      displayName: 'Discount Type',
      name: 'type',
      type: 'options',
      required: true,
      options: [
        { name: 'Fixed Amount', value: 'fixedAmount' },
        { name: 'Percentage', value: 'percentage' },
      ],
      default: 'fixedAmount',
      displayOptions: {
        show: {
          resource: ['coupon'],
          operation: ['create'],
        },
      },
      description: 'Whether the coupon is a fixed amount or percentage discount',
    },
    {
      displayName: 'Amount Off',
      name: 'amountOff',
      type: 'number',
      required: true,
      default: 0,
      displayOptions: {
        show: {
          resource: ['coupon'],
          operation: ['create'],
          type: ['fixedAmount'],
        },
      },
      description: 'Amount to subtract from an invoice total (in smallest currency unit)',
    },
    {
      displayName: 'Currency',
      name: 'currency',
      type: 'options',
      typeOptions: {
        loadOptionsMethod: 'getCurrencies',
      },
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['coupon'],
          operation: ['create'],
          type: ['fixedAmount'],
        },
      },
      description: 'Three-letter ISO currency code',
    },
    {
      displayName: 'Percent Off',
      name: 'percentOff',
      type: 'number',
      required: true,
      default: 0,
      displayOptions: {
        show: {
          resource: ['coupon'],
          operation: ['create'],
          type: ['percentage'],
        },
      },
      description: 'Percentage to discount',
    },
    // Return All / Limit for coupon getAll
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      displayOptions: {
        show: {
          resource: ['coupon'],
          operation: ['getAll'],
        },
      },
      description: 'Whether to return all results or only up to a given limit',
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      displayOptions: {
        show: {
          resource: ['coupon'],
          operation: ['getAll'],
          returnAll: [false],
        },
      },
      description: 'Max number of results to return',
    },

    // ===============================================================
    // Customer Fields
    // ===============================================================
    {
      displayName: 'Name',
      name: 'name',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['customer'],
          operation: ['create'],
        },
      },
      description: 'The name of the customer',
    },
    {
      displayName: 'Customer ID',
      name: 'customerId',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['customer'],
          operation: ['delete', 'get', 'update'],
        },
      },
      description: 'The ID of the customer',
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
          displayName: 'Email',
          name: 'email',
          type: 'string',
          default: '',
          description: 'The email address of the customer',
        },
        {
          displayName: 'Description',
          name: 'description',
          type: 'string',
          default: '',
          description: 'An arbitrary string attached to the customer',
        },
        {
          displayName: 'Phone',
          name: 'phone',
          type: 'string',
          default: '',
          description: 'The phone number of the customer',
        },
        {
          displayName: 'Metadata',
          name: 'metadata',
          type: 'fixedCollection',
          placeholder: 'Add Metadata',
          default: {},
          options: [
            {
              displayName: 'Values',
              name: 'values',
              values: [
                { displayName: 'Key', name: 'key', type: 'string', default: '' },
                { displayName: 'Value', name: 'value', type: 'string', default: '' },
              ],
            },
          ],
        },
      ],
    },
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
          displayName: 'Name',
          name: 'name',
          type: 'string',
          default: '',
          description: 'The name of the customer',
        },
        {
          displayName: 'Email',
          name: 'email',
          type: 'string',
          default: '',
          description: 'The email address of the customer',
        },
        {
          displayName: 'Description',
          name: 'description',
          type: 'string',
          default: '',
          description: 'An arbitrary string attached to the customer',
        },
        {
          displayName: 'Phone',
          name: 'phone',
          type: 'string',
          default: '',
          description: 'The phone number of the customer',
        },
        {
          displayName: 'Metadata',
          name: 'metadata',
          type: 'fixedCollection',
          placeholder: 'Add Metadata',
          default: {},
          options: [
            {
              displayName: 'Values',
              name: 'values',
              values: [
                { displayName: 'Key', name: 'key', type: 'string', default: '' },
                { displayName: 'Value', name: 'value', type: 'string', default: '' },
              ],
            },
          ],
        },
      ],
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
          description: 'Filter customers by email',
        },
      ],
    },
    // Return All / Limit for customer getAll
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      displayOptions: {
        show: {
          resource: ['customer'],
          operation: ['getAll'],
        },
      },
      description: 'Whether to return all results or only up to a given limit',
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      displayOptions: {
        show: {
          resource: ['customer'],
          operation: ['getAll'],
          returnAll: [false],
        },
      },
      description: 'Max number of results to return',
    },

    // ===============================================================
    // Customer Card Fields
    // ===============================================================
    {
      displayName: 'Customer ID',
      name: 'customerId',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['customerCard'],
          operation: ['add', 'get', 'remove'],
        },
      },
      description: 'The ID of the customer',
    },
    {
      displayName: 'Token',
      name: 'token',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['customerCard'],
          operation: ['add'],
        },
      },
      description: 'The token representing the card to add',
    },
    {
      displayName: 'Card ID',
      name: 'cardId',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['customerCard'],
          operation: ['remove'],
        },
      },
      description: 'The ID of the card to remove',
    },
    {
      displayName: 'Source ID',
      name: 'sourceId',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['customerCard'],
          operation: ['get'],
        },
      },
      description: 'The ID of the source/card to retrieve',
    },

    // ===============================================================
    // Meter Event Fields
    // ===============================================================
    {
      displayName: 'Event Name',
      name: 'eventName',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['meterEvent'],
          operation: ['create'],
        },
      },
      description: 'The name of the meter event',
    },
    {
      displayName: 'Customer ID',
      name: 'customerId',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['meterEvent'],
          operation: ['create'],
        },
      },
      description: 'The Stripe customer ID',
    },
    {
      displayName: 'Value',
      name: 'value',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['meterEvent'],
          operation: ['create'],
        },
      },
      description: 'The value of the meter event',
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['meterEvent'],
          operation: ['create'],
        },
      },
      options: [
        {
          displayName: 'Identifier',
          name: 'identifier',
          type: 'string',
          default: '',
          description: 'A unique identifier for the meter event',
        },
        {
          displayName: 'Timestamp',
          name: 'timestamp',
          type: 'dateTime',
          default: '',
          description: 'The time of the event (ISO date string)',
        },
        {
          displayName: 'Custom Payload',
          name: 'customPayload',
          type: 'fixedCollection',
          placeholder: 'Add Property',
          default: {},
          options: [
            {
              displayName: 'Properties',
              name: 'properties',
              values: [
                { displayName: 'Key', name: 'key', type: 'string', default: '' },
                { displayName: 'Value', name: 'value', type: 'string', default: '' },
              ],
            },
          ],
          description: 'Additional key-value pairs to include in the event payload',
        },
      ],
    },

    // ===============================================================
    // Source Fields
    // ===============================================================
    {
      displayName: 'Customer ID',
      name: 'customerId',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['source'],
          operation: ['create', 'delete'],
        },
      },
      description: 'The ID of the customer to attach/detach the source',
    },
    {
      displayName: 'Type',
      name: 'type',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['source'],
          operation: ['create'],
        },
      },
      description: 'The type of the source (e.g. ach_credit_transfer, card, etc.)',
    },
    {
      displayName: 'Amount',
      name: 'amount',
      type: 'number',
      required: true,
      default: 0,
      displayOptions: {
        show: {
          resource: ['source'],
          operation: ['create'],
        },
      },
      description: 'Amount associated with the source in the smallest currency unit',
    },
    {
      displayName: 'Currency',
      name: 'currency',
      type: 'options',
      typeOptions: {
        loadOptionsMethod: 'getCurrencies',
      },
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['source'],
          operation: ['create'],
        },
      },
      description: 'Three-letter ISO currency code',
    },
    {
      displayName: 'Source ID',
      name: 'sourceId',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['source'],
          operation: ['delete', 'get'],
        },
      },
      description: 'The ID of the source',
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['source'],
          operation: ['create'],
        },
      },
      options: [
        {
          displayName: 'Metadata',
          name: 'metadata',
          type: 'fixedCollection',
          placeholder: 'Add Metadata',
          default: {},
          options: [
            {
              displayName: 'Values',
              name: 'values',
              values: [
                { displayName: 'Key', name: 'key', type: 'string', default: '' },
                { displayName: 'Value', name: 'value', type: 'string', default: '' },
              ],
            },
          ],
        },
      ],
    },

    // ===============================================================
    // Token Fields
    // ===============================================================
    {
      displayName: 'Type',
      name: 'type',
      type: 'options',
      required: true,
      options: [
        { name: 'Card Token', value: 'cardToken' },
      ],
      default: 'cardToken',
      displayOptions: {
        show: {
          resource: ['token'],
          operation: ['create'],
        },
      },
      description: 'The type of token to create',
    },
    {
      displayName: 'Card Number',
      name: 'number',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['token'],
          operation: ['create'],
          type: ['cardToken'],
        },
      },
      description: 'The card number',
    },
    {
      displayName: 'Expiration Month',
      name: 'expirationMonth',
      type: 'number',
      required: true,
      default: 1,
      displayOptions: {
        show: {
          resource: ['token'],
          operation: ['create'],
          type: ['cardToken'],
        },
      },
      description: 'Two-digit number representing the expiration month',
    },
    {
      displayName: 'Expiration Year',
      name: 'expirationYear',
      type: 'number',
      required: true,
      default: 2025,
      displayOptions: {
        show: {
          resource: ['token'],
          operation: ['create'],
          type: ['cardToken'],
        },
      },
      description: 'Four-digit number representing the expiration year',
    },
    {
      displayName: 'CVC',
      name: 'cvc',
      type: 'string',
      required: true,
      default: '',
      displayOptions: {
        show: {
          resource: ['token'],
          operation: ['create'],
          type: ['cardToken'],
        },
      },
      description: 'The card security code',
    },
  ],
  codex: {
    categories: ['Finance & Accounting', 'Sales'],
    resources: {
      primaryDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.stripe/' },
      ],
      credentialDocumentation: [
        { url: 'https://docs.n8n.io/integrations/builtin/credentials/stripe/' },
      ],
    },
  },
};

export default stripeNode;
