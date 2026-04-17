// lib/credentials/testers/salesforce.tester.ts
// Tester de credenciales para Salesforce

import { BaseTester, TestResult } from './base';

export class SalesforceTester extends BaseTester {
  service = 'salesforce';
  supportedTypes = ['oauth2', 'salesforceOAuth2Api', 'jwt', 'salesforceJwtApi'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const normalizedType = this.normalizeCredentialType(credentialType);

    switch (normalizedType) {
      case 'oauth2':
        return this.testOAuth2(credentials);
      case 'jwt':
        return this.testJwt(credentials);
      default:
        return { success: false, error: `Unknown credential type: ${credentialType}` };
    }
  }

  private normalizeCredentialType(type: string): string {
    if (type === 'salesforceOAuth2Api' || type === 'oauth2') return 'oauth2';
    if (type === 'salesforceJwtApi' || type === 'jwt') return 'jwt';
    return type;
  }

  private getBaseUrl(environment?: string): string {
    return environment === 'sandbox'
      ? 'https://test.salesforce.com'
      : 'https://login.salesforce.com';
  }

  private async testJwt(credentials: Record<string, any>): Promise<TestResult> {
    const { clientId, privateKey, username, email, environment } = credentials;

    if (!clientId) {
      return { success: false, error: 'Client ID (Consumer Key) is required' };
    }
    if (!privateKey) {
      return { success: false, error: 'Private Key is required' };
    }
    const user = username || email;
    if (!user) {
      return { success: false, error: 'Username/Email is required' };
    }

    // JWT flow requires server-side signing which we can't fully test here
    // Validate the format of the private key
    const keyStr = typeof privateKey === 'string' ? privateKey.trim() : '';
    if (!keyStr.includes('BEGIN') || !keyStr.includes('PRIVATE KEY')) {
      return {
        success: false,
        error: 'Private Key must be in PEM format (-----BEGIN PRIVATE KEY----- or -----BEGIN RSA PRIVATE KEY-----)',
      };
    }

    const baseUrl = this.getBaseUrl(environment);

    return {
      success: true,
      data: {
        message: 'JWT credentials format is valid. Full authentication requires server-side JWT signing.',
        environment: environment || 'production',
        loginUrl: baseUrl,
        clientId: clientId.substring(0, 8) + '...',
        username: user,
      },
    };
  }

  private async testOAuth2(credentials: Record<string, any>): Promise<TestResult> {
    const { clientId, clientSecret, environment } = credentials;

    if (!clientId) {
      return { success: false, error: 'Client ID is required' };
    }
    if (!clientSecret) {
      return { success: false, error: 'Client Secret is required' };
    }

    const baseUrl = this.getBaseUrl(environment);

    return {
      success: true,
      data: {
        message: 'OAuth2 credentials format is valid. Full authentication requires user authorization.',
        environment: environment || 'production',
        loginUrl: baseUrl,
        clientId: clientId.substring(0, 8) + '...',
      },
    };
  }
}

export const salesforceTester = new SalesforceTester();
