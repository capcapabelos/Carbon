// lib/nodes/credentials/testers/microsoftTeams.tester.ts
// Tester de credenciales para Microsoft Teams

import { BaseTester, TestResult } from './base';

const GRAPH_API_BASE = 'https://graph.microsoft.com/v1.0';

export class MicrosoftTeamsTester extends BaseTester {
  service = 'microsoftteams';
  supportedTypes = ['oAuth2', 'microsoftTeamsOAuth2Api'];
  
  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    return this.testOAuth2(credentials);
  }
  
  private async testOAuth2(credentials: Record<string, any>): Promise<TestResult> {
    const { clientId, clientSecret, accessToken } = credentials;
    
    // Si tenemos accessToken, probamos directamente
    if (accessToken) {
      return this.testWithAccessToken(accessToken);
    }
    
    // Si no, validamos que existan las credenciales OAuth2
    if (!clientId || !clientSecret) {
      return { success: false, error: 'Client ID and Client Secret are required' };
    }
    
    return {
      success: true,
      data: {
        message: 'OAuth2 credentials format is valid. Full authentication requires user authorization.',
        clientId: clientId.substring(0, 8) + '...',
        requiredScopes: [
          'openid',
          'offline_access', 
          'User.Read.All',
          'Group.ReadWrite.All',
          'Chat.ReadWrite',
          'ChannelMessage.Read.All',
        ],
      },
    };
  }
  
  private async testWithAccessToken(accessToken: string): Promise<TestResult> {
    try {
      // Probar obteniendo los teams del usuario
      const response = await this.fetchWithTimeout(`${GRAPH_API_BASE}/me/joinedTeams`, {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        return { 
          success: false, 
          error: error.error?.message || `Teams API error: ${response.status}` 
        };
      }

      const data = await response.json();
      
      // También obtener info del usuario
      const userResponse = await this.fetchWithTimeout(`${GRAPH_API_BASE}/me`, {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
      });
      
      const userInfo = userResponse.ok ? await userResponse.json() : null;

      return {
        success: true,
        data: {
          user: userInfo ? {
            id: userInfo.id,
            displayName: userInfo.displayName,
            email: userInfo.mail || userInfo.userPrincipalName,
          } : null,
          teamsCount: data.value?.length || 0,
          teams: data.value?.slice(0, 5).map((team: any) => ({
            id: team.id,
            displayName: team.displayName,
            description: team.description,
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
}

export const microsoftTeamsTester = new MicrosoftTeamsTester();
