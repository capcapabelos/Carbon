// lib/nodes/credentials/http/HttpBasicAuth.credentials.ts
import type { ICredentialType, ICredentialTestRequest, IAuthenticateGeneric } from '../types';

export class HttpBasicAuth implements ICredentialType {
  name = 'httpBasicAuth';
  displayName = 'Basic Auth';
  authValue = 'httpBasicAuth';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/httprequest/';

  properties = [
    {
      displayName: 'User',
      name: 'user',
      type: 'string' as const,
      default: '',
      required: true,
      description: 'The username for authentication',
    },
    {
      displayName: 'Password',
      name: 'password',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'The password for authentication',
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: {
      headers: {
        Authorization:
          '=Basic {{Buffer.from($credentials.user + ":" + $credentials.password).toString("base64")}}',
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

export const httpBasicAuthCredentials = new HttpBasicAuth();