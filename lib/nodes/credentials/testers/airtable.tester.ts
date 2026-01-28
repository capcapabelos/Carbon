// lib/nodes/credentials/testers/airtable.tester.ts
// Tester de credenciales para Airtable

import { BaseTester, type TestResult } from './base';

class AirtableTester extends BaseTester {
  service = 'airtable';
  
  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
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
          // API Key está deprecado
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
    
    if (!accessToken) {
      return { success: false, error: 'Access Token is required' };
    }
    
    // Test con el endpoint whoami
    const response = await fetch('https://api.airtable.com/v0/meta/whoami', {
      headers: {
        'Authorization': `Bearer ${accessToken}`,
      },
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
      message: `Connected as: ${data.email || 'Airtable User'}`,
    };
  }
  
  private async testOAuth2(credentials: Record<string, any>): Promise<TestResult> {
    const { clientId, clientSecret, accessToken } = credentials;
    
    if (!clientId || !clientSecret) {
      return { success: false, error: 'Client ID and Client Secret are required' };
    }
    
    // Si hay accessToken, verificar que funciona
    if (accessToken) {
      return this.testAccessToken({ accessToken });
    }
    
    // Solo validar que los campos existen
    return {
      success: true,
      message: 'OAuth2 credentials configured. Complete authorization flow to test.',
    };
  }
}

export const airtableTester = new AirtableTester();