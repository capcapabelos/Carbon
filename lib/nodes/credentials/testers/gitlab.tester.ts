// lib/credentials/testers/gitlab.tester.ts
// Tester de credenciales para GitLab

import { BaseTester, TestResult } from './base';

export class GitlabTester extends BaseTester {
  service = 'gitlab';
  supportedTypes = ['gitlabApi', 'gitlabOAuth2Api', 'access_token', 'oauth2'];
  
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
    if (type === 'gitlabApi' || type === 'access_token') return 'access_token';
    if (type === 'gitlabOAuth2Api' || type === 'oauth2') return 'oauth2';
    return type;
  }
  
  private async testAccessToken(credentials: Record<string, any>): Promise<TestResult> {
    const accessToken = credentials.accessToken || credentials.token;
    const server = credentials.server || 'https://gitlab.com';
    const apiBase = `${server.replace(/\/$/, '')}/api/v4`;
    
    if (!accessToken) {
      return { success: false, error: 'Access Token is required' };
    }

    try {
      // Obtener info del usuario autenticado
      const response = await this.fetchWithTimeout(`${apiBase}/user`, {
        headers: {
          'PRIVATE-TOKEN': accessToken,
        },
      });

      if (!response.ok) {
        if (response.status === 401) {
          return { success: false, error: 'Invalid or expired access token' };
        }
        if (response.status === 403) {
          return { success: false, error: 'Access forbidden - check token scopes' };
        }
        return { success: false, error: `GitLab API error: ${response.status}` };
      }

      const userInfo = await response.json();
      
      // Obtener proyectos para mostrar info útil
      const projectsResponse = await this.fetchWithTimeout(
        `${apiBase}/projects?membership=true&per_page=5&order_by=updated_at`, 
        {
          headers: {
            'PRIVATE-TOKEN': accessToken,
          },
        }
      );

      const projects = projectsResponse.ok ? await projectsResponse.json() : [];

      // Verificar scopes del token (GitLab Personal Access Token)
      // Los scopes no están disponibles en headers, pero podemos inferirlos probando endpoints

      return {
        success: true,
        data: {
          user: {
            id: userInfo.id,
            username: userInfo.username,
            name: userInfo.name,
            avatar_url: userInfo.avatar_url,
            state: userInfo.state,
            is_admin: userInfo.is_admin,
          },
          server: server,
          recentProjects: projects.slice(0, 5).map((p: any) => ({
            id: p.id,
            name: p.path_with_namespace,
            visibility: p.visibility,
            updated_at: p.last_activity_at,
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
      return { success: false, error: 'Application ID and Secret are required' };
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

export const gitlabTester = new GitlabTester();
