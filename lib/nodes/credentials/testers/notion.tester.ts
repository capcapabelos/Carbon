// lib/nodes/credentials/testers/notion.tester.ts
// Tester de credenciales para Notion

import { BaseTester, TestResult } from './base';

export class NotionTester extends BaseTester {
  service = 'notion';
  supportedTypes = ['notionApi', 'notionOAuth2Api', 'apiKey', 'oauth2'];
  
  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const normalizedType = this.normalizeCredentialType(credentialType);
    
    switch (normalizedType) {
      case 'apiKey':
        return this.testApiKey(credentials);
      case 'oauth2':
        return this.testOAuth2(credentials);
      default:
        return { success: false, error: `Unknown credential type: ${credentialType}` };
    }
  }
  
  private normalizeCredentialType(type: string): string {
    if (type === 'notionApi' || type === 'apiKey') return 'apiKey';
    if (type === 'notionOAuth2Api' || type === 'oauth2') return 'oauth2';
    return type;
  }
  
  /**
   * Test Internal Integration Secret (API Key)
   */
  private async testApiKey(credentials: Record<string, any>): Promise<TestResult> {
    const apiKey = credentials.apiKey;
    
    if (!apiKey) {
      return { success: false, error: 'Internal Integration Secret is required' };
    }
    
    // Validate format
    if (!apiKey.startsWith('secret_')) {
      return { success: false, error: 'Invalid format - Notion secrets start with "secret_"' };
    }

    try {
      // Test by getting the bot user info
      const response = await this.fetchWithTimeout('https://api.notion.com/v1/users/me', {
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Notion-Version': '2022-02-22',
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        if (response.status === 401) {
          return { success: false, error: 'Invalid or expired integration secret' };
        }
        if (response.status === 403) {
          return { success: false, error: 'Access forbidden - check integration permissions' };
        }
        return { success: false, error: `Notion API error: ${response.status}` };
      }

      const botInfo = await response.json();
      
      // Also try to list some databases to show useful info
      const dbResponse = await this.fetchWithTimeout('https://api.notion.com/v1/search', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Notion-Version': '2022-02-22',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          filter: { property: 'object', value: 'database' },
          page_size: 5,
        }),
      });

      let databases: any[] = [];
      if (dbResponse.ok) {
        const dbData = await dbResponse.json();
        databases = (dbData.results || []).map((db: any) => ({
          id: db.id,
          title: db.title?.[0]?.plain_text || 'Untitled',
        }));
      }

      return {
        success: true,
        data: {
          bot: {
            id: botInfo.id,
            name: botInfo.name || botInfo.bot?.owner?.user?.name || 'Integration',
            type: botInfo.type,
            avatarUrl: botInfo.avatar_url,
          },
          accessibleDatabases: databases.length,
          databases: databases.slice(0, 5),
          message: `Connected as: ${botInfo.name || 'Integration'}`,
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
    const { clientId, clientSecret, accessToken } = credentials;
    
    if (!clientId || !clientSecret) {
      return { success: false, error: 'Client ID and Client Secret are required' };
    }
    
    // If we have an access token, test it
    if (accessToken) {
      try {
        const response = await this.fetchWithTimeout('https://api.notion.com/v1/users/me', {
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Notion-Version': '2022-02-22',
            'Content-Type': 'application/json',
          },
        });

        if (!response.ok) {
          if (response.status === 401) {
            return { success: false, error: 'Access token invalid or expired' };
          }
          return { success: false, error: `Notion API error: ${response.status}` };
        }

        const userInfo = await response.json();

        return {
          success: true,
          data: {
            authenticated: true,
            user: {
              id: userInfo.id,
              name: userInfo.name,
              type: userInfo.type,
              avatarUrl: userInfo.avatar_url,
            },
            message: `Connected as: ${userInfo.name || 'Notion User'}`,
          },
        };

      } catch (error: any) {
        if (error.name === 'AbortError') {
          return { success: false, error: 'Connection timeout' };
        }
        return { success: false, error: `Connection error: ${error.message}` };
      }
    }
    
    // No access token, validate format only
    return {
      success: true,
      data: {
        message: 'OAuth2 credentials format is valid. Complete OAuth flow to authenticate.',
        clientId: clientId.substring(0, 10) + '...',
        hasAccessToken: false,
      },
    };
  }
}

export const notionTester = new NotionTester();