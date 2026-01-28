// lib/nodes/credentials/shopify/ShopifyOAuth2Api.credentials.ts

import type { ICredentialType, INodeProperties } from '@/lib/ai/tools/n8n/types';

export class ShopifyOAuth2Api implements ICredentialType {
  name = 'shopifyOAuth2Api';
  displayName = 'Shopify OAuth2 API';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/shopify/';
  authValue = 'oAuth2';
  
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
      displayName: 'Client ID',
      name: 'clientId',
      type: 'string',
      default: '',
      required: true,
      description: 'API Key from your Shopify app',
    },
    {
      displayName: 'Client Secret',
      name: 'clientSecret',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'API Secret Key from your Shopify app',
    },
  ];
}

export const shopifyOAuth2ApiCredentials = new ShopifyOAuth2Api();