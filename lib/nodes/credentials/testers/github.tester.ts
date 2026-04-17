// lib/credentials/testers/github.tester.ts
// Tester de credenciales para GitHub

import { BaseTester, TestResult } from './base';

export class GithubTester extends BaseTester {
  service = 'github';
  supportedTypes = ['githubApi', 'githubOAuth2Api', 'access_token', 'oauth2'];
  
  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const normalizedType = this.normalizeCredentialType(credentialType);
    
    switch (normalizedType) {
      case 'access_token':
        return this.testAccessToken(credentials);
      case 'oauth2':
        return this.testOAuth2(credentials);
      default:
        return { success: false, error: `Unknown credential type: ${credentialType}` };
    }
  }
  
  private normalizeCredentialType(type: string): string {
    if (type === 'githubApi' || type === 'access_token') return 'access_token';
    if (type === 'githubOAuth2Api' || type === 'oauth2') return 'oauth2';
    return type;
  }
  
  private async testAccessToken(credentials: Record<string, any>): Promise<TestResult> {
    const accessToken = credentials.accessToken || credentials.token;
    const server = credentials.server || 'https://api.github.com';
    
    if (!accessToken) {
      return { success: false, error: 'Access Token is required' };
    }

    try {
      // Obtener info del usuario autenticado
      const response = await this.fetchWithTimeout(`${server}/user`, {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Accept': 'application/vnd.github.v3+json',
          'User-Agent': 'n8n-credential-tester',
        },
      });

      if (!response.ok) {
        if (response.status === 401) {
          return { success: false, error: 'Invalid or expired access token' };
        }
        if (response.status === 403) {
          const rateLimitRemaining = response.headers.get('X-RateLimit-Remaining');
          if (rateLimitRemaining === '0') {
            return { success: false, error: 'GitHub API rate limit exceeded' };
          }
          return { success: false, error: 'Access forbidden - check token scopes' };
        }
        return { success: false, error: `GitHub API error: ${response.status}` };
      }

      const userInfo = await response.json();
      
      // Obtener repos para mostrar info útil
      const reposResponse = await this.fetchWithTimeout(`${server}/user/repos?per_page=5&sort=updated`, {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Accept': 'application/vnd.github.v3+json',
          'User-Agent': 'n8n-credential-tester',
        },
      });

      const repos = reposResponse.ok ? await reposResponse.json() : [];

      // Verificar scopes del token
      const scopes = response.headers.get('X-OAuth-Scopes') || '';

      return {
        success: true,
        data: {
          user: {
            id: userInfo.id,
            login: userInfo.login,
            name: userInfo.name,
            avatar_url: userInfo.avatar_url,
            type: userInfo.type,
          },
          scopes: scopes.split(', ').filter(Boolean),
          reposCount: userInfo.public_repos + (userInfo.total_private_repos || 0),
          recentRepos: repos.slice(0, 5).map((r: any) => ({
            name: r.full_name,
            private: r.private,
            updated_at: r.updated_at,
          })),
        },
      };

    } catch (error: any) {
      if (error.name === 'AbortError') {
        return { success: false, error: 'Connection timeout' };
      }
      return { success: false, error: `Connection error: ${error.message}` };
    }
  }
  
  private async testOAuth2(credentials: Record<string, any>): Promise<TestResult> {
    const { clientId, clientSecret } = credentials;
    
    if (!clientId || !clientSecret) {
      return { success: false, error: 'Client ID and Client Secret are required' };
    }
    
    return {
      success: true,
      data: {
        message: 'OAuth2 credentials format is valid. Full authentication requires user authorization.',
        clientId: clientId.substring(0, 8) + '...',
      },
    };
  }
}

export const githubTester = new GithubTester();
