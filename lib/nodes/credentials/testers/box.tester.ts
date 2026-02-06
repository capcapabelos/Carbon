// lib/credentials/testers/box.tester.ts
// Tester de credenciales para Box

import { BaseTester, TestResult } from './base';

const BOX_API_BASE = 'https://api.box.com/2.0';

export class BoxTester extends BaseTester {
  service = 'box';
  supportedTypes = ['oauth2', 'boxOAuth2Api', 'developerToken'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const normalizedType = this.normalizeCredentialType(credentialType);

    switch (normalizedType) {
      case 'developerToken':
        return this.testDeveloperToken(credentials);
      case 'oauth2':
        return this.testOAuth2(credentials);
      default:
        return { success: false, error: `Unknown credential type: ${credentialType}` };
    }
  }

  private normalizeCredentialType(type: string): string {
    if (type === 'boxOAuth2Api' || type === 'oauth2') return 'oauth2';
    if (type === 'developerToken') return 'developerToken';
    return type;
  }

  private async testDeveloperToken(credentials: Record<string, any>): Promise<TestResult> {
    const token = credentials.developerToken;

    if (!token) {
      return { success: false, error: 'Developer Token is required' };
    }

    try {
      const response = await this.fetchWithTimeout(`${BOX_API_BASE}/users/me`, {
        headers: {
          'Authorization': `Bearer ${token}`,
        },
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        return {
          success: false,
          error: error.message || `Box API error: ${response.status}`,
        };
      }

      const userInfo = await response.json();

      return {
        success: true,
        data: {
          user: {
            id: userInfo.id,
            name: userInfo.name,
            login: userInfo.login,
            spaceAmount: userInfo.space_amount,
            spaceUsed: userInfo.space_used,
          },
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

export const boxTester = new BoxTester();