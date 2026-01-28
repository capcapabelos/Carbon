// lib/nodes/credentials/testers/facebook.tester.ts
import { BaseTester, type TestResult } from './base';

class FacebookTester extends BaseTester {
  service = 'facebook';
  
  supportedTypes = ['access_token', 'oauth2', 'app_token', 'api_key'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const type = credentialType.toLowerCase().replace(/[^a-z0-9]/g, '');
    
    if (type.includes('app')) {
      return this.testAppToken(credentials);
    }
    
    return this.testAccessToken(credentials);
  }

  async testAccessToken(credentials: Record<string, any>): Promise<TestResult> {
    const { accessToken } = credentials;
    
    if (!accessToken) {
      return { success: false, error: 'Access token is required' };
    }

    try {
      const response = await fetch(
        `https://graph.facebook.com/v18.0/me?access_token=${encodeURIComponent(accessToken)}&fields=id,name,email`,
        { method: 'GET' }
      );

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        return {
          success: false,
          error: error.error?.message || `HTTP ${response.status}: ${response.statusText}`,
        };
      }

      const data = await response.json();
      
      return {
        success: true,
        data: {
          user: {
            id: data.id,
            name: data.name || 'Unknown',
            email: data.email || 'N/A',
          },
        },
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Connection failed',
      };
    }
  }

  async testAppToken(credentials: Record<string, any>): Promise<TestResult> {
    const { accessToken, appSecret } = credentials;
    
    if (!accessToken) {
      return { success: false, error: 'Access token is required' };
    }

    // Test básico del token
    const result = await this.testAccessToken(credentials);
    
    if (result.success && appSecret) {
      result.data = {
        ...result.data,
        appSecretConfigured: true,
      };
    }
    
    return result;
  }
}

export const facebookTester = new FacebookTester();