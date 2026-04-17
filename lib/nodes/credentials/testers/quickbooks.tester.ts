// lib/credentials/testers/quickbooks.tester.ts
// Tester de credenciales para QuickBooks Online

import { BaseTester, TestResult } from './base';

export class QuickBooksTester extends BaseTester {
  service = 'quickbooks';
  supportedTypes = ['oauth2', 'quickBooksOAuth2Api'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const normalizedType = this.normalizeCredentialType(credentialType);

    switch (normalizedType) {
      case 'oauth2':
        return this.testOAuth2(credentials);
      default:
        return { success: false, error: `Unknown credential type: ${credentialType}` };
    }
  }

  private normalizeCredentialType(type: string): string {
    if (type === 'quickBooksOAuth2Api' || type === 'oauth2') return 'oauth2';
    return type;
  }

  private getBaseUrl(environment?: string): string {
    return environment === 'sandbox'
      ? 'https://sandbox-quickbooks.api.intuit.com'
      : 'https://quickbooks.api.intuit.com';
  }

  private async testOAuth2(credentials: Record<string, any>): Promise<TestResult> {
    const { clientId, clientSecret, environment } = credentials;

    if (!clientId) {
      return { success: false, error: 'Client ID is required' };
    }
    if (!clientSecret) {
      return { success: false, error: 'Client Secret is required' };
    }

    const validEnvs = ['production', 'sandbox'];
    if (environment && !validEnvs.includes(environment)) {
      return {
        success: false,
        error: `Environment must be one of: ${validEnvs.join(', ')}`,
      };
    }

    const baseUrl = this.getBaseUrl(environment);

    return {
      success: true,
      data: {
        message: 'OAuth2 credentials format is valid. Full authentication requires user authorization via Intuit.',
        environment: environment || 'production',
        apiBaseUrl: baseUrl,
        authorizationUrl: 'https://appcenter.intuit.com/connect/oauth2',
        clientId: clientId.substring(0, 8) + '...',
      },
    };
  }
}

export const quickbooksTester = new QuickBooksTester();
