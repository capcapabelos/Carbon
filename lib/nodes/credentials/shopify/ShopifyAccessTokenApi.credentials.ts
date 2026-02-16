// lib/nodes/credentials/shopify/ShopifyAccessTokenApi.credentials.ts

import type { ICredentialType, INodeProperties } from '@/lib/canvas/types/index';

export class ShopifyAccessTokenApi implements ICredentialType {
  name = 'shopifyAccessTokenApi';
  displayName = 'Shopify Access Token';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/shopify/';
  authValue = 'accessToken';
  
  properties: INodeProperties[] = [
    {
      displayName: 'Shop Subdomain',
      name: 'shopSubdomain',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'myshop',
      description: 'Your Shopify shop subdomain (e.g., "myshop" from myshop.myshopify.com)',
    },
    {
      displayName: 'Access Token',
      name: 'accessToken',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      placeholder: 'shpat_...',
      description: 'Admin API access token from your Shopify app',
    },
  ];
}

export const shopifyAccessTokenApiCredentials = new ShopifyAccessTokenApi();