// lib/credentials/testers/cloudflare.tester.ts
// Tester de credenciales para Cloudflare

import { BaseTester, TestResult } from './base';

const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';

export class CloudflareTester extends BaseTester {
  service = 'cloudflare';
  supportedTypes = ['apiToken', 'cloudflareApi', 'apiKey', 'cloudflareApiKeyApi'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const normalizedType = this.normalizeCredentialType(credentialType);

    switch (normalizedType) {
      case 'apiToken':
        return this.testApiToken(credentials);
      case 'apiKey':
        return this.testApiKey(credentials);
      default:
        return { success: false, error: `Unknown credential type: ${credentialType}` };
    }
  }

  private normalizeCredentialType(type: string): string {
    if (type === 'cloudflareApi' || type === 'apiToken') return 'apiToken';
    if (type === 'cloudflareApiKeyApi' || type === 'apiKey') return 'apiKey';
    return type;
  }

  private async testApiToken(credentials: Record<string, any>): Promise<TestResult> {
    const apiToken = credentials.apiToken;

    if (!apiToken) {
      return { success: false, error: 'API Token is required' };
    }

    try {
      const response = await this.fetchWithTimeout(`${CLOUDFLARE_API_BASE}/user/tokens/verify`, {
        headers: {
          'Authorization': `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        return {
          success: false,
          error: error.errors?.[0]?.message || `Cloudflare API error: ${response.status}`,
        };
      }

      const result = await response.json();

      return {
        success: true,
        data: {
          token: {
            status: result.result?.status,
            id: result.result?.id,
          },
          message: 'API Token is valid',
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
    const { apiKey, email } = credentials;

    if (!apiKey) {
      return { success: false, error: 'API Key is required' };
    }
    if (!email) {
      return { success: false, error: 'Email is required for API Key authentication' };
    }

    try {
      const response = await this.fetchWithTimeout(`${CLOUDFLARE_API_BASE}/user`, {
        headers: {
          'X-Auth-Key': apiKey,
          'X-Auth-Email': email,
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        return {
          success: false,
          error: error.errors?.[0]?.message || `Cloudflare API error: ${response.status}`,
        };
      }

      const result = await response.json();

      return {
        success: true,
        data: {
          user: {
            id: result.result?.id,
            email: result.result?.email,
            username: result.result?.username,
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
}

export const cloudflareTester = new CloudflareTester();