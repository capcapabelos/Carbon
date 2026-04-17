// Tester de credenciales para NPM Registry API

import { BaseTester, type TestResult } from './base';

/**
 * NPM Registry Credential Tester
 * * Tests NPM API credentials by calling the /-/whoami endpoint
 * which returns the authenticated user's username.
 * * Supported credential types:
 * - npmApi: Access Token authentication
 */
class NpmTester extends BaseTester {
  service = 'npm';
  // SOLUCIÓN TS2515
  supportedTypes = ['npmapi', 'api', 'accesstoken'];
  
  /**
   * Test NPM credentials
   */
  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const type = credentialType.toLowerCase();
    
    switch (type) {
      case 'npmapi':
      case 'api':
      case 'accesstoken':
        return this.testAccessToken(credentials);
      default:
        return {
          success: false,
          error: `Unknown credential type: ${credentialType}. Supported: npmApi, api, accessToken`,
        };
    }
  }
  
  private async testAccessToken(credentials: Record<string, any>): Promise<TestResult> {
    const { accessToken, registryUrl = 'https://registry.npmjs.org' } = credentials;
    
    if (!accessToken) {
      return { success: false, error: 'Access token is required' };
    }
    
    const baseUrl = registryUrl.replace(/\/+$/, '');
    
    try {
      const whoamiResponse = await fetch(`${baseUrl}/-/whoami`, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Accept': 'application/json',
        },
      });
      
      if (!whoamiResponse.ok) {
        if (whoamiResponse.status === 401) return { success: false, error: 'Invalid or expired access token' };
        if (whoamiResponse.status === 403) return { success: false, error: 'Access token does not have permission' };
        
        const errorText = await whoamiResponse.text().catch(() => 'Unknown error');
        return { success: false, error: `NPM API error (${whoamiResponse.status}): ${errorText}` };
      }
      
      const whoamiData = await whoamiResponse.json();
      const username = whoamiData.username;
      
      return {
        success: true,
        // SOLUCIÓN TS2353: 'message' movido a 'data'
        data: {
          message: `Authenticated as: ${username}`,
          username,
          registryUrl: baseUrl,
          scopes: this.detectTokenScopes(accessToken),
        },
      };
      
    } catch (error: any) {
      return { success: false, error: `Connection error: ${error.message}` };
    }
  }
  
  private detectTokenScopes(token: string): { type: string; info: string } {
    if (token.startsWith('npm_')) {
      if (token.length > 50) return { type: 'granular', info: 'Granular access token' };
      return { type: 'classic', info: 'Classic automation token' };
    }
    return { type: 'legacy', info: 'Legacy token format' };
  }
}

export const npmTester = new NpmTester();
