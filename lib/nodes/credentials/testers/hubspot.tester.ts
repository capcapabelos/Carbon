// lib/credentials/testers/hubspot.tester.ts
// Tester de credenciales para HubSpot

import { BaseTester, TestResult } from './base';

const HUBSPOT_API_BASE = 'https://api.hubapi.com';

export class HubspotTester extends BaseTester {
  service = 'hubspot';
  supportedTypes = [
    'accessToken', 'hubSpotApi',
    'oauth2', 'hubSpotOAuth2Api',
    'apiKey', 'hubSpotDeveloperApi',
    'appToken', 'hubspotAppToken',
  ];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const normalizedType = this.normalizeCredentialType(credentialType);

    switch (normalizedType) {
      case 'accessToken':
        return this.testAccessToken(credentials);
      case 'appToken':
        return this.testAppToken(credentials);
      case 'apiKey':
        return this.testApiKey(credentials);
      case 'oauth2':
        return this.testOAuth2(credentials);
      default:
        return { success: false, error: `Unknown credential type: ${credentialType}` };
    }
  }

  private normalizeCredentialType(type: string): string {
    if (type === 'hubSpotApi' || type === 'accessToken') return 'accessToken';
    if (type === 'hubspotAppToken' || type === 'appToken') return 'appToken';
    if (type === 'hubSpotDeveloperApi' || type === 'apiKey') return 'apiKey';
    if (type === 'hubSpotOAuth2Api' || type === 'oauth2') return 'oauth2';
    return type;
  }

  private async testAccessToken(credentials: Record<string, any>): Promise<TestResult> {
    const accessToken = credentials.accessToken;

    if (!accessToken) {
      return { success: false, error: 'Access Token (Private App Token) is required' };
    }

    try {
      const response = await this.fetchWithTimeout(`${HUBSPOT_API_BASE}/account-info/v3/details`, {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        return {
          success: false,
          error: error.message || `HubSpot API error: ${response.status}`,
        };
      }

      const accountInfo = await response.json();

      return {
        success: true,
        data: {
          account: {
            portalId: accountInfo.portalId,
            accountType: accountInfo.accountType,
            timeZone: accountInfo.timeZone,
            currency: accountInfo.currency,
            utcOffset: accountInfo.utcOffset,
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

  private async testAppToken(credentials: Record<string, any>): Promise<TestResult> {
    const appToken = credentials.appToken;

    if (!appToken) {
      return { success: false, error: 'App Token is required' };
    }

    try {
      const response = await this.fetchWithTimeout(`${HUBSPOT_API_BASE}/account-info/v3/details`, {
        headers: {
          'Authorization': `Bearer ${appToken}`,
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        return {
          success: false,
          error: error.message || `HubSpot API error: ${response.status}`,
        };
      }

      const accountInfo = await response.json();

      return {
        success: true,
        data: {
          account: {
            portalId: accountInfo.portalId,
            accountType: accountInfo.accountType,
            timeZone: accountInfo.timeZone,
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

  private async testApiKey(credentials: Record<string, any>): Promise<TestResult> {
    const apiKey = credentials.apiKey;

    if (!apiKey) {
      return { success: false, error: 'API Key is required' };
    }

    try {
      const response = await this.fetchWithTimeout(
        `${HUBSPOT_API_BASE}/account-info/v3/details?hapikey=${apiKey}`,
        {
          headers: { 'Content-Type': 'application/json' },
        }
      );

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        return {
          success: false,
          error: error.message || `HubSpot API error: ${response.status}`,
        };
      }

      const accountInfo = await response.json();

      return {
        success: true,
        data: {
          account: {
            portalId: accountInfo.portalId,
            accountType: accountInfo.accountType,
          },
          warning: 'API Keys are deprecated since Nov 2022. Consider migrating to Private App Tokens.',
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

export const hubspotTester = new HubspotTester();
