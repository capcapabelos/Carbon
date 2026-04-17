// lib/nodes/credentials/woocommerce/WooCommerceApi.credentials.ts

import type { ICredentialType, INodeProperties, ICredentialTestRequest } from '../types';

export class WooCommerceApi implements ICredentialType {
  name = 'wooCommerceApi';
  displayName = 'WooCommerce API';
  documentationUrl = 'https://woocommerce.github.io/woocommerce-rest-api-docs/#authentication';
  
  // Para el sistema de tabs
  authValue = 'wooCommerceApi';

  properties: INodeProperties[] = [
    {
      displayName: 'Consumer Key',
      name: 'consumerKey',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'The consumer key generated in WooCommerce settings',
    },
    {
      displayName: 'Consumer Secret',
      name: 'consumerSecret',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'The consumer secret generated in WooCommerce settings',
    },
    {
      displayName: 'WooCommerce URL',
      name: 'url',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'https://example.com',
      description: 'The URL of your WooCommerce store',
    },
    {
      displayName: 'Include Credentials in Query',
      name: 'includeCredentialsInQuery',
      type: 'boolean',
      default: false,
      description: 'Whether credentials should be included in the query. Occasionally, some servers may not parse the Authorization header correctly (if you see a "Consumer key is missing" error when authenticating over SSL, you have a server issue). In this case, you may provide the consumer key/secret as query string parameters instead.',
    },
  ];

  test: ICredentialTestRequest = {
    request: {
      baseURL: '={{$credentials.url}}/wp-json/wc/v3',
      url: '/products/categories',
    },
  };
}

export const wooCommerceApiCredentials = new WooCommerceApi();
