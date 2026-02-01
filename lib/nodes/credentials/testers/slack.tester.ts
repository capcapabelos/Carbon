// lib/nodes/credentials/testers/slack.tester.ts
// Tester de credenciales para Slack

import { BaseTester, TestResult } from './base';

const SLACK_API_BASE = 'https://slack.com/api';

export class SlackTester extends BaseTester {
  service = 'slack';
  supportedTypes = ['accessToken', 'oAuth2', 'slackApi', 'slackOAuth2Api'];
  
  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const normalizedType = this.normalizeCredentialType(credentialType);
    
    switch (normalizedType) {
      case 'accessToken':
        return this.testAccessToken(credentials);
      case 'oAuth2':
        return this.testOAuth2(credentials);
      default:
        return { success: false, error: `Unknown credential type: ${credentialType}` };
    }
  }
  
  private normalizeCredentialType(type: string): string {
    if (type === 'slackApi' || type === 'accessToken' || type === 'bot_token') return 'accessToken';
    if (type === 'slackOAuth2Api' || type === 'oAuth2' || type === 'oauth2') return 'oAuth2';
    return type;
  }
  
  /**
   * Test Slack Access Token (Bot or User token)
   */
  private async testAccessToken(credentials: Record<string, any>): Promise<TestResult> {
    const accessToken = credentials.accessToken || credentials.botToken || credentials.token;
    
    if (!accessToken) {
      return { success: false, error: 'Access Token is required' };
    }
    
    // Validar formato del token
    if (!accessToken.startsWith('xoxb-') && !accessToken.startsWith('xoxp-') && !accessToken.startsWith('xoxa-')) {
      return { 
        success: false, 
        error: 'Invalid token format. Slack tokens should start with xoxb- (bot), xoxp- (user), or xoxa- (app)' 
      };
    }

    try {
      // Usar auth.test para verificar el token
      const response = await this.fetchWithTimeout(`${SLACK_API_BASE}/auth.test`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
      });

      if (!response.ok) {
        return { 
          success: false, 
          error: `Slack API error: ${response.status}` 
        };
      }

      const data = await response.json();
      
      if (!data.ok) {
        return { 
          success: false, 
          error: data.error === 'invalid_auth' 
            ? 'Invalid access token' 
            : `Slack error: ${data.error}` 
        };
      }

      // Obtener información adicional del workspace
      let workspaceInfo: any = {};
      try {
        const teamResponse = await this.fetchWithTimeout(`${SLACK_API_BASE}/team.info`, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
        });
        
        if (teamResponse.ok) {
          const teamData = await teamResponse.json();
          if (teamData.ok) {
            workspaceInfo = {
              name: teamData.team?.name,
              domain: teamData.team?.domain,
              icon: teamData.team?.icon?.image_68,
            };
          }
        }
      } catch {
        // Ignorar errores al obtener info del workspace
      }

      return {
        success: true,
        data: {
          user: {
            id: data.user_id,
            name: data.user,
          },
          team: {
            id: data.team_id,
            name: data.team,
            ...workspaceInfo,
          },
          bot: data.bot_id ? {
            id: data.bot_id,
          } : undefined,
          tokenType: accessToken.startsWith('xoxb-') ? 'bot' : 
                     accessToken.startsWith('xoxp-') ? 'user' : 'app',
          url: data.url,
        },
      };

    } catch (error: any) {
      if (error.name === 'AbortError') {
        return { success: false, error: 'Connection timeout' };
      }
      return { success: false, error: `Connection error: ${error.message}` };
    }
  }
  
  /**
   * Test OAuth2 credentials
   */
  private async testOAuth2(credentials: Record<string, any>): Promise<TestResult> {
    const { clientId, clientSecret, accessToken, refreshToken } = credentials;
    
    // Si tenemos un accessToken, probarlo
    if (accessToken) {
      return this.testAccessToken({ accessToken });
    }
    
    // Si solo tenemos clientId y clientSecret, validar formato
    if (!clientId || !clientSecret) {
      return { success: false, error: 'Client ID and Client Secret are required' };
    }
    
    // Validar formato del Client ID (debe ser numérico)
    if (!/^\d+\.\d+$/.test(clientId) && !/^\d+$/.test(clientId)) {
      // Algunos client IDs pueden tener formato diferente, solo advertimos
      console.warn('Slack Client ID format may be unusual:', clientId.substring(0, 10) + '...');
    }
    
    return {
      success: true,
      data: {
        message: 'OAuth2 credentials format is valid. Full authentication requires user authorization.',
        clientId: clientId.substring(0, 8) + '...',
        hasRefreshToken: !!refreshToken,
      },
    };
  }
}

export const slackTester = new SlackTester();