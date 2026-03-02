// lib/nodes/credentials/http/HttpQueryAuth.credentials.ts
import type { ICredentialType, ICredentialTestRequest, IAuthenticateGeneric } from '../types';

export class HttpQueryAuth implements ICredentialType {
  name = 'httpQueryAuth';
  displayName = 'Query Auth';
  authValue = 'httpQueryAuth';
  documentationUrl = 'https://docs.n8n.io/integrations/builtin/credentials/httprequest/';

  properties = [
    {
      displayName: 'Parameter Name',
      name: 'name',
      type: 'string' as const,
      default: '',
      required: true,
      placeholder: 'e.g. api_key',
      description: 'Name of the query parameter to send',
    },
    {
      displayName: 'Parameter Value',
      name: 'value',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'Value of the query parameter',
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: {
      qs: {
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

export const httpQueryAuthCredentials = new HttpQueryAuth();