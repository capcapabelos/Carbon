// lib/nodes/credentials/git/GitPassword.credentials.ts
import type { ICredentialType, ICredentialTestRequest, IAuthenticateGeneric } from '../types';

export class GitPassword implements ICredentialType {
  name = 'gitPassword';
  displayName = 'Git Password / Token';
  authValue = 'gitPassword';
  documentationUrl = 'https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/creating-a-personal-access-token';
  
  properties = [
    {
      displayName: 'Username',
      name: 'username',
      type: 'string' as const,
      default: '',
      required: true,
      description: 'Git username or email',
    },
    {
      displayName: 'Password / Token',
      name: 'password',
      type: 'string' as const,
      default: '',
      required: true,
      typeOptions: { password: true },
      description: 'Password or Personal Access Token',
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: {},
  };

  test: ICredentialTestRequest = {
    request: {
      url: 'https://api.github.com/user',
      method: 'GET',
    },
  };
}

// Singleton instance
export const gitPasswordCredentials = new GitPassword();
