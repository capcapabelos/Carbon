// lib/nodes/credentials/gitlab/GitlabApi.credentials.ts
import type { ICredentialType, INodeProperties, ICredentialTestRequest, IAuthenticateGeneric } from '../types';

export class GitlabApi implements ICredentialType {
  name = 'gitlabApi';
  displayName = 'GitLab API';
  authValue = 'accessToken';
  documentationUrl = 'https://gitlab.com/-/profile/personal_access_tokens';
  
  properties = [
    {
      displayName: 'GitLab Server',
      name: 'server',
      type: 'string' as const,
      default: 'https://gitlab.com',
      description: 'GitLab server URL.',
    },
    {
      displayName: 'Access Token',
      name: 'accessToken',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'Personal Access Token with required scopes',
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: {
      headers: {
        'PRIVATE-TOKEN': '{{accessToken}}',
      },
    },
  };

  test: ICredentialTestRequest = {
    request: {
      baseURL: '={{server}}/api/v4',
      url: '/user',
      method: 'GET',
    },
  };
}

// Singleton instance
export const gitlabApiCredentials = new GitlabApi();
