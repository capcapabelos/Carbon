// lib/nodes/credentials/testers/googleSheets.tester.ts
import { BaseTester, type TestResult } from './base';

class GoogleSheetsTester extends BaseTester {
  service = 'googlesheets';
  
  supportedTypes = ['oauth2', 'trigger_oauth2', 'access_token'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    return this.testOAuth2(credentials);
  }

  async testOAuth2(credentials: Record<string, any>): Promise<TestResult> {
    const { accessToken, clientId, clientSecret } = credentials;
    
    // Si no hay accessToken, verificar que al menos tengan clientId/clientSecret
    if (!accessToken && !clientId) {
      return { 
        success: false, 
        error: 'Either Access Token or Client ID/Secret is required' 
      };
    }

    // Si solo hay clientId/clientSecret pero no accessToken, es una configuración parcial
    if (!accessToken && clientId && clientSecret) {
      return {
        success: true,
        data: {
          status: 'configured',
          message: 'OAuth2 credentials configured. Complete the OAuth flow to get access token.',
          needsOAuthFlow: true,
        },
      };
    }

    try {
      const response = await fetch(
        'https://sheets.googleapis.com/v4/spreadsheets?pageSize=1',
        {
          method: 'GET',
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
        }
      );

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        
        // Token expirado
        if (response.status === 401) {
          return {
            success: false,
            error: 'Access token expired. Please refresh the token.',
          };
        }
        
        return {
          success: false,
          error: error.error?.message || `HTTP ${response.status}: ${response.statusText}`,
        };
      }

      const data = await response.json();
      
      return {
        success: true,
        data: {
          status: 'connected',
          sheetsAccess: true,
          filesFound: data.files?.length || 0,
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

export const googleSheetsTester = new GoogleSheetsTester();
