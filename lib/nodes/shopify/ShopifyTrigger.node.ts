// lib/nodes/shopify/ShopifyTrigger.node.ts

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const shopifyTriggerNode: INodeTypeDescription = {
  displayName: 'Shopify Trigger',
  name: 'shopifyTrigger',
  icon: 'file:shopify.svg',
  group: ['trigger'],
  version: 1,
  subtitle: '={{$parameter["event"]}}',
  description: 'Triggers when Shopify events occur',
  defaults: {
    name: 'Shopify Trigger',
  },
  inputs: [],
  outputs: ['main'],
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
  webhooks: [
    {
      name: 'default',
      httpMethod: 'POST',
      responseMode: 'onReceived',
      path: 'webhook',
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
      displayName: 'Event',
      name: 'event',
      type: 'options',
      required: true,
      options: [
        {
          name: 'Order Created',
          value: 'orders/create',
        },
        {
          name: 'Order Updated',
          value: 'orders/updated',
        },
        {
          name: 'Order Paid',
          value: 'orders/paid',
        },
        {
          name: 'Order Fulfilled',
          value: 'orders/fulfilled',
        },
        {
          name: 'Order Cancelled',
          value: 'orders/cancelled',
        },
        {
          name: 'Product Created',
          value: 'products/create',
        },
        {
          name: 'Product Updated',
          value: 'products/update',
        },
        {
          name: 'Product Deleted',
          value: 'products/delete',
        },
        {
          name: 'Customer Created',
          value: 'customers/create',
        },
        {
          name: 'Customer Updated',
          value: 'customers/update',
        },
        {
          name: 'Inventory Level Updated',
          value: 'inventory_levels/update',
        },
        {
          name: 'Refund Created',
          value: 'refunds/create',
        },
        {
          name: 'Cart Created',
          value: 'carts/create',
        },
        {
          name: 'Cart Updated',
          value: 'carts/update',
        },
        {
          name: 'Checkout Created',
          value: 'checkouts/create',
        },
        {
          name: 'Checkout Updated',
          value: 'checkouts/update',
        },
      ],
      default: 'orders/create',
      description: 'The event to listen for',
    },
  ],
  codex: {
    categories: ['Sales'],
    subcategories: {
      Sales: ['E-Commerce'],
    },
    alias: ['ecommerce', 'store', 'shop', 'webhook'],
  },
};

export default shopifyTriggerNode;
