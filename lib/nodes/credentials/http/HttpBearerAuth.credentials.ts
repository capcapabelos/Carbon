// lib/nodes/credentials/http/HttpBearerAuth.credentials.ts
import type { ICredentialType, ICredentialTestRequest, IAuthenticateGeneric } from '../types';

export class HttpBearerAuth implements ICredentialType {
  name = 'httpBearerAuth';
  displayName = 'Bearer Auth';
  authValue = 'httpBearerAuth';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/httprequest/';

  properties = [
    {
      displayName: 'Token',
      name: 'token',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'The bearer token for authentication',
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: {
      headers: {
        Authorization: 'Bearer {{token}}',
      },
    },
  };

  test: ICredentialTestRequest = {
    request: {
      url: '',
      method: 'GET',
    },
  };
}

export const httpBearerAuthCredentials = new HttpBearerAuth();