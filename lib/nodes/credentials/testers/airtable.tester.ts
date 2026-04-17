import { BaseTester, type TestResult } from './base';

class AirtableTester extends BaseTester {
  service = 'airtable';
  // SOLUCIÓN TS2515
  supportedTypes = ['airtableTokenApi', 'access_token', 'airtableOAuth2Api', 'oauth2', 'airtableApi', 'api_key'];
  
  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    // ... mismo bloque try/catch y switch que ya tenías ...
    try {
      switch (credentialType) {
        case 'airtableTokenApi':
        case 'access_token':
          return this.testAccessToken(credentials);
        case 'airtableOAuth2Api':
        case 'oauth2':
          return this.testOAuth2(credentials);
        case 'airtableApi':
        case 'api_key':
          return {
            success: false,
            error: 'Airtable API Key authentication is deprecated. Please use Personal Access Token instead.',
          };
        default:
          return { success: false, error: `Unknown credential type: ${credentialType}` };
      }
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }
  
  private async testAccessToken(credentials: Record<string, any>): Promise<TestResult> {
    const { accessToken } = credentials;
    if (!accessToken) return { success: false, error: 'Access Token is required' };
    
    const response = await fetch('https://api.airtable.com/v0/meta/whoami', {
      headers: { 'Authorization': `Bearer ${accessToken}` },
    });
    
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      return {
        success: false,
        error: error.error?.message || `Authentication failed: ${response.status}`,
      };
    }
    
    const data = await response.json();
    return {
      success: true,
      // SOLUCIÓN TS2353: Cambiar message por data
      data: { message: `Connected as: ${data.email || 'Airtable User'}` },
    };
  }

  private async testOAuth2(credentials: Record<string, any>): Promise<TestResult> {
    const { clientId, clientSecret, accessToken } = credentials;
    if (!clientId || !clientSecret) return { success: false, error: 'Client ID and Client Secret are required' };
    
    if (accessToken) return this.testAccessToken({ accessToken });
    
    return {
      success: true,
      data: { message: 'OAuth2 credentials configured. Complete authorization flow to test.' },
    };
  }
}

export const airtableTester = new AirtableTester();
