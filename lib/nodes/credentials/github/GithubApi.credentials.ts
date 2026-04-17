// lib/nodes/credentials/github/GithubApi.credentials.ts
import type { ICredentialType, ICredentialTestRequest, IAuthenticateGeneric } from '../types';

export class GithubApi implements ICredentialType {
  name = 'githubApi';
  displayName = 'GitHub API';
  authValue = 'accessToken';
  documentationUrl = 'https://github.com/settings/tokens';
  
  properties = [
    {
      displayName: 'GitHub Server',
      name: 'server',
      type: 'string' as const,
      default: 'https://api.github.com',
      description: 'GitHub API server URL. Use default for github.com or your enterprise URL.',
    },
    {
      displayName: 'User',
      name: 'user',
      type: 'string' as const,
      default: '',
      required: true,
      description: 'Your GitHub username',
    },
    {
      displayName: 'Access Token',
      name: 'accessToken',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'Personal Access Token with required scopes',
      hint: 'Generate at github.com/settings/tokens → Scopes: repo, read:user',
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: {
      headers: {
        Authorization: 'Bearer {{accessToken}}',
        Accept: 'application/vnd.github.v3+json',
      },
    },
  };

  test: ICredentialTestRequest = {
    request: {
      baseURL: '={{server}}',
      url: '/user',
      method: 'GET',
    },
  };
}

// Singleton instance
export const githubApiCredentials = new GithubApi();
