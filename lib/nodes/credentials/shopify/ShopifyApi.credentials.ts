// lib/nodes/credentials/shopify/ShopifyApi.credentials.ts

import type { ICredentialType, INodeProperties } from '@/lib/ai/tools/n8n/types';

export class ShopifyApi implements ICredentialType {
  name = 'shopifyApi';
  displayName = 'Shopify API (Deprecated)';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/shopify/';
  authValue = 'apiKey';
  
  properties: INodeProperties[] = [
    {
      displayName: 'Shop Subdomain',
      name: 'shopSubdomain',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'myshop',
      description: 'Your Shopify shop subdomain',
    },
    {
      displayName: 'API Key',
      name: 'apiKey',
      type: 'string',
      default: '',
      required: true,
      description: 'API Key from your Shopify private app',
    },
    {
      displayName: 'Password',
      name: 'password',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'Password from your Shopify private app',
    },
  ];
}

export const shopifyApiCredentials = new ShopifyApi();