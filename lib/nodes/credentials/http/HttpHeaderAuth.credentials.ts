// lib/nodes/credentials/http/HttpHeaderAuth.credentials.ts
import type { ICredentialType, ICredentialTestRequest, IAuthenticateGeneric } from '../types';

export class HttpHeaderAuth implements ICredentialType {
  name = 'httpHeaderAuth';
  displayName = 'Header Auth';
  authValue = 'httpHeaderAuth';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/httprequest/';

  properties = [
    {
      displayName: 'Header Name',
      name: 'name',
      type: 'string' as const,
      default: '',
      required: true,
      placeholder: 'e.g. X-API-Key',
      description: 'Name of the header to send',
    },
    {
      displayName: 'Header Value',
      name: 'value',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'Value of the header',
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: {
      headers: {
        '={{$credentials.name}}': '={{$credentials.value}}',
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

export const httpHeaderAuthCredentials = new HttpHeaderAuth();