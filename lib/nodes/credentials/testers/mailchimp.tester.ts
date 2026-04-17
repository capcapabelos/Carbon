// lib/nodes/credentials/testers/mailchimp.tester.ts
import { BaseTester, type TestResult } from './base';

class MailchimpTester extends BaseTester {
  service = 'mailchimp';
  
  supportedTypes = ['apiKey', 'oauth2', 'mailchimpApi', 'mailchimpOAuth2Api'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const type = credentialType.toLowerCase().replace(/[^a-z0-9]/g, '');
    
    if (type.includes('oauth')) {
      return this.testOAuth2(credentials);
    }
    
    return this.testApiKey(credentials);
  }

  async testApiKey(credentials: Record<string, any>): Promise<TestResult> {
    const { apiKey } = credentials;
    
    if (!apiKey) {
      return { success: false, error: 'API Key is required' };
    }

    // Extract datacenter from API key (format: xxx-us1)
    const datacenter = apiKey.split('-').pop();
    if (!datacenter) {
      return { 
        success: false, 
        error: 'Invalid API Key format. Expected format: xxx-us1' 
      };
    }

    try {
      const response = await fetch(
        `https://${datacenter}.api.mailchimp.com/3.0/ping`,
        {
          method: 'GET',
          headers: {
            'Authorization': `Basic ${Buffer.from(`anystring:${apiKey}`).toString('base64')}`,
            'Content-Type': 'application/json',
          },
        }
      );

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        return {
          success: false,
          error: error.detail || `HTTP ${response.status}: ${response.statusText}`,
        };
      }

      const data = await response.json();
      
      // Obtener info del usuario
      const userResponse = await fetch(
        `https://${datacenter}.api.mailchimp.com/3.0/`,
        {
          method: 'GET',
          headers: {
            'Authorization': `Basic ${Buffer.from(`anystring:${apiKey}`).toString('base64')}`,
            'Content-Type': 'application/json',
          },
        }
      );

      let userData = {};
      if (userResponse.ok) {
        userData = await userResponse.json();
      }

      return {
        success: true,
        data: {
          health: data.health_status || 'OK',
          account: {
            id: (userData as any).account_id || 'Unknown',
            name: (userData as any).account_name || 'Unknown',
            email: (userData as any).email || 'N/A',
          },
          datacenter,
        },
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Connection failed',
      };
    }
  }

  async testOAuth2(credentials: Record<string, any>): Promise<TestResult> {
    const { accessToken } = credentials;
    
    if (!accessToken) {
      return { success: false, error: 'Access token is required for OAuth2' };
    }

    try {
      // Para OAuth2, primero obtenemos el datacenter del metadata
      const metadataResponse = await fetch(
        'https://login.mailchimp.com/oauth2/metadata',
        {
          method: 'GET',
          headers: {
            'Authorization': `OAuth ${accessToken}`,
          },
        }
      );

      if (!metadataResponse.ok) {
        return {
          success: false,
          error: `Failed to get OAuth metadata: ${metadataResponse.statusText}`,
        };
      }

      const metadata = await metadataResponse.json();
      const datacenter = metadata.dc;

      // Ahora probamos la conexión con el datacenter correcto
      const response = await fetch(
        `https://${datacenter}.api.mailchimp.com/3.0/`,
        {
          method: 'GET',
          headers: {
            'Authorization': `OAuth ${accessToken}`,
            'Content-Type': 'application/json',
          },
        }
      );

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        return {
          success: false,
          error: error.detail || `HTTP ${response.status}: ${response.statusText}`,
        };
      }

      const data = await response.json();

      return {
        success: true,
        data: {
          account: {
            id: data.account_id || 'Unknown',
            name: data.account_name || 'Unknown',
            email: data.email || 'N/A',
          },
          datacenter,
          authType: 'OAuth2',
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

export const mailchimpTester = new MailchimpTester();
