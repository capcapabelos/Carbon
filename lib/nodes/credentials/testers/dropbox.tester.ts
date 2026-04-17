// lib/nodes/credentials/testers/dropbox.tester.ts
import { BaseTester, type TestResult } from './base';

class DropboxTester extends BaseTester {
  service = 'dropbox';
  
  supportedTypes = ['access_token', 'oauth2', 'bot_token', 'api_key'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const type = credentialType.toLowerCase().replace(/[^a-z0-9]/g, '');
    
    if (type.includes('oauth') || type.includes('token') || type.includes('api')) {
      return this.testAccessToken(credentials);
    }
    
    return this.testAccessToken(credentials);
  }

  async testAccessToken(credentials: Record<string, any>): Promise<TestResult> {
    const { accessToken } = credentials;
    
    if (!accessToken) {
      return { success: false, error: 'Access token is required' };
    }

    try {
      const response = await fetch('https://api.dropboxapi.com/2/users/get_current_account', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        return {
          success: false,
          error: error.error_summary || `HTTP ${response.status}: ${response.statusText}`,
        };
      }

      const data = await response.json();
      
      return {
        success: true,
        data: {
          user: {
            name: data.name?.display_name || 'Unknown',
            email: data.email || 'N/A',
            accountId: data.account_id,
          },
          accountType: data.account_type?.['.tag'] || 'unknown',
        },
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Connection failed',
      };
    }
  }
}

export const dropboxTester = new DropboxTester();
