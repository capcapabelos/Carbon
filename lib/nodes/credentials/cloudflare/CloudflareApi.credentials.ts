// lib/nodes/credentials/cloudflare/CloudflareApi.credentials.ts
// Credenciales API Token para Cloudflare
// Adaptado desde n8n-nodes-base

import type { ICredentialType, ICredentialTestRequest } from '../types';

export class CloudflareApi implements ICredentialType {
  name = 'cloudflareApi';
  displayName = 'Cloudflare API';
  authValue = 'apiToken';
  documentationUrl = 'https://developers.cloudflare.com/fundamentals/api/get-started/';

  properties = [
    {
      displayName: 'API Token',
      name: 'apiToken',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'Cloudflare API Token. Create one at https://dash.cloudflare.com/profile/api-tokens',
    },
  ];

  test: ICredentialTestRequest = {
    request: {
      url: 'https://api.cloudflare.com/client/v4/user/tokens/verify',
      method: 'GET',
    },
  };
}

// Singleton instance
export const cloudflareApiCredentials = new CloudflareApi();