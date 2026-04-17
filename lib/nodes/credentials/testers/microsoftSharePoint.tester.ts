// lib/nodes/credentials/testers/microsoftSharePoint.tester.ts
// Tester de credenciales para Microsoft SharePoint

import { BaseTester, TestResult } from './base';

const GRAPH_API_BASE = 'https://graph.microsoft.com/v1.0';

export class MicrosoftSharePointTester extends BaseTester {
  service = 'microsoftsharepoint';
  supportedTypes = ['oAuth2', 'microsoftSharePointOAuth2Api'];
  
  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    return this.testOAuth2(credentials);
  }
  
  private async testOAuth2(credentials: Record<string, any>): Promise<TestResult> {
    const { clientId, clientSecret, accessToken, subdomain } = credentials;
    
    // Si tenemos accessToken, probamos directamente
    if (accessToken) {
      return this.testWithAccessToken(accessToken, subdomain);
    }
    
    // Si no, validamos que existan las credenciales OAuth2
    if (!clientId || !clientSecret) {
      return { success: false, error: 'Client ID and Client Secret are required' };
    }
    
    if (!subdomain) {
      return { success: false, error: 'SharePoint subdomain is required' };
    }
    
    return {
      success: true,
      data: {
        message: 'OAuth2 credentials format is valid. Full authentication requires user authorization.',
        clientId: clientId.substring(0, 8) + '...',
        subdomain,
        sharePointUrl: `https://${subdomain}.sharepoint.com`,
      },
    };
  }
  
  private async testWithAccessToken(accessToken: string, subdomain?: string): Promise<TestResult> {
    try {
      // Probar obteniendo los sites del usuario
      const response = await this.fetchWithTimeout(`${GRAPH_API_BASE}/sites?search=*`, {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        return { 
          success: false, 
          error: error.error?.message || `SharePoint API error: ${response.status}` 
        };
      }

      const data = await response.json();

      return {
        success: true,
        data: {
          sitesCount: data.value?.length || 0,
          sites: data.value?.slice(0, 3).map((site: any) => ({
            id: site.id,
            name: site.displayName,
            webUrl: site.webUrl,
          })),
          subdomain,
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

export const microsoftSharePointTester = new MicrosoftSharePointTester();
