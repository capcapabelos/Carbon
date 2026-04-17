// lib/nodes/credentials/supabase/SupabaseApi.credentials.ts

import type { ICredentialType, INodeProperties, ICredentialTestRequest, IAuthenticateGeneric } from '../types';

export class SupabaseApi implements ICredentialType {
  name = 'supabaseApi';
  displayName = 'Supabase API';
  documentationUrl = 'https://supabase.com/docs/guides/api';
  
  authValue = 'serviceRole';

  properties: INodeProperties[] = [
    {
      displayName: 'Host',
      name: 'host',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'https://your_account.supabase.co',
      description: 'Your Supabase project URL',
    },
    {
      displayName: 'Service Role Secret',
      name: 'serviceRole',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'Service role key from your Supabase project settings',
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: {
      headers: {
        apikey: '={{$credentials.serviceRole}}',
        Authorization: '=Bearer {{$credentials.serviceRole}}',
      },
    },
  };

  test: ICredentialTestRequest = {
    request: {
      baseURL: '={{$credentials.host}}/rest/v1',
      headers: {
        Prefer: 'return=representation',
      },
      url: '/',
    },
  };
}

export const supabaseApiCredentials = new SupabaseApi();
