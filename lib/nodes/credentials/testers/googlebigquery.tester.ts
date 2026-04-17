// lib/nodes/credentials/testers/googlebigquery.tester.ts
import { BaseTester, type TestResult } from './base';

class GoogleBigQueryTester extends BaseTester {
  service = 'googlebigquery';
  
  supportedTypes = ['oauth2', 'googleBigQueryOAuth2Api'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    return this.testOAuth2(credentials);
  }

  async testOAuth2(credentials: Record<string, any>): Promise<TestResult> {
    const { accessToken } = credentials;
    
    if (!accessToken) {
      return { success: false, error: 'Access token is required' };
    }

    try {
      // Test by listing projects the user has access to
      const response = await fetch(
        'https://bigquery.googleapis.com/bigquery/v2/projects?maxResults=5',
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
        
        if (response.status === 401) {
          return {
            success: false,
            error: 'Authentication failed. Token may be expired or invalid.',
          };
        }
        if (response.status === 403) {
          return {
            success: false,
            error: 'Access denied. Ensure BigQuery API is enabled and you have proper permissions.',
          };
        }
        
        return {
          success: false,
          error: error.error?.message || `HTTP ${response.status}: ${response.statusText}`,
        };
      }

      const data = await response.json();

      // Obtener info del token/usuario
      const userInfoResponse = await fetch(
        'https://www.googleapis.com/oauth2/v2/userinfo',
        {
          method: 'GET',
          headers: {
            'Authorization': `Bearer ${accessToken}`,
          },
        }
      );

      let userInfo: any = {};
      if (userInfoResponse.ok) {
        userInfo = await userInfoResponse.json();
      }

      const projects = data.projects || [];
      
      return {
        success: true,
        data: {
          user: {
            id: userInfo.id || 'Unknown',
            email: userInfo.email || 'N/A',
            name: userInfo.name || 'Unknown',
          },
          bigquery: {
            projectCount: projects.length,
            projects: projects.slice(0, 5).map((p: any) => ({
              id: p.id,
              friendlyName: p.friendlyName || p.id,
            })),
          },
          scopes: {
            bigquery: true,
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
}

export const googleBigQueryTester = new GoogleBigQueryTester();
