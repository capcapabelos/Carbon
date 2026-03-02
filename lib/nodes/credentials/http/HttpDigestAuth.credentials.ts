// lib/nodes/credentials/http/HttpDigestAuth.credentials.ts
import type { ICredentialType, ICredentialTestRequest, IAuthenticateGeneric } from '../types';

export class HttpDigestAuth implements ICredentialType {
  name = 'httpDigestAuth';
  displayName = 'Digest Auth';
  authValue = 'httpDigestAuth';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/httprequest/';

  properties = [
    {
      displayName: 'User',
      name: 'user',
      type: 'string' as const,
      default: '',
      required: true,
      description: 'The username for digest authentication',
    },
    {
      displayName: 'Password',
      name: 'password',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'The password for digest authentication',
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: {
      auth: {
        username: '={{$credentials.user}}',
        password: '={{$credentials.password}}',
        type: 'digest',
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

export const httpDigestAuthCredentials = new HttpDigestAuth();