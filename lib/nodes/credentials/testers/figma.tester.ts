// lib/credentials/testers/figma.tester.ts
// Tester de credenciales para Figma

import { BaseTester, TestResult } from './base';

const FIGMA_API_BASE = 'https://api.figma.com/v1';

export class FigmaTester extends BaseTester {
  service = 'figma';
  supportedTypes = ['accessToken', 'figmaApi', 'oauth2', 'figmaOAuth2Api'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const normalizedType = this.normalizeCredentialType(credentialType);

    switch (normalizedType) {
      case 'accessToken':
        return this.testAccessToken(credentials);
      case 'oauth2':
        return this.testOAuth2(credentials);
      default:
        return { success: false, error: `Unknown credential type: ${credentialType}` };
    }
  }

  private normalizeCredentialType(type: string): string {
    if (type === 'figmaApi' || type === 'accessToken') return 'accessToken';
    if (type === 'figmaOAuth2Api' || type === 'oauth2') return 'oauth2';
    return type;
  }

  private async testAccessToken(credentials: Record<string, any>): Promise<TestResult> {
    const accessToken = credentials.accessToken;

    if (!accessToken) {
      return { success: false, error: 'Access Token is required' };
    }

    try {
      const response = await this.fetchWithTimeout(`${FIGMA_API_BASE}/me`, {
        headers: {
          'X-Figma-Token': accessToken,
        },
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        return {
          success: false,
          error: error.message || error.err || `Figma API error: ${response.status}`,
        };
      }

      const userInfo = await response.json();

      return {
        success: true,
        data: {
          user: {
            id: userInfo.id,
            handle: userInfo.handle,
            email: userInfo.email,
            imgUrl: userInfo.img_url,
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

export const figmaTester = new FigmaTester();