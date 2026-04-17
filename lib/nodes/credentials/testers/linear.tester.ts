// lib/nodes/credentials/testers/linear.tester.ts
import { BaseTester, type TestResult } from './base';

class LinearTester extends BaseTester {
  service = 'linear';
  
  supportedTypes = ['apiToken', 'oauth2', 'linearApi', 'linearOAuth2Api'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const type = credentialType.toLowerCase().replace(/[^a-z0-9]/g, '');
    
    if (type.includes('oauth')) {
      return this.testOAuth2(credentials);
    }
    
    return this.testApiToken(credentials);
  }

  async testApiToken(credentials: Record<string, any>): Promise<TestResult> {
    const { apiKey } = credentials;
    
    if (!apiKey) {
      return { success: false, error: 'API Key is required' };
    }

    try {
      // Linear uses GraphQL API
      const query = `
        query {
          viewer {
            id
            name
            email
          }
        }
      `;

      const response = await fetch('https://api.linear.app/graphql', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': apiKey,
        },
        body: JSON.stringify({ query }),
      });

      if (!response.ok) {
        return {
          success: false,
          error: `HTTP ${response.status}: ${response.statusText}`,
        };
      }

      const data = await response.json();
      
      if (data.errors && data.errors.length > 0) {
        const errorMessage = data.errors[0]?.extensions?.code === 'AUTHENTICATION_ERROR'
          ? 'Invalid API key or authentication failed'
          : data.errors[0]?.message || 'GraphQL error';
        return {
          success: false,
          error: errorMessage,
        };
      }

      const viewer = data.data?.viewer;
      
      return {
        success: true,
        data: {
          user: {
            id: viewer?.id || 'Unknown',
            name: viewer?.name || 'Unknown',
            email: viewer?.email || 'N/A',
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

  async testOAuth2(credentials: Record<string, any>): Promise<TestResult> {
    const { accessToken } = credentials;
    
    if (!accessToken) {
      return { success: false, error: 'Access token is required' };
    }

    // Test using the access token as bearer
    try {
      const query = `
        query {
          viewer {
            id
            name
            email
          }
        }
      `;

      const response = await fetch('https://api.linear.app/graphql', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ query }),
      });

      if (!response.ok) {
        return {
          success: false,
          error: `HTTP ${response.status}: ${response.statusText}`,
        };
      }

      const data = await response.json();
      
      if (data.errors && data.errors.length > 0) {
        return {
          success: false,
          error: data.errors[0]?.message || 'Authentication failed',
        };
      }

      const viewer = data.data?.viewer;
      
      return {
        success: true,
        data: {
          user: {
            id: viewer?.id || 'Unknown',
            name: viewer?.name || 'Unknown',
            email: viewer?.email || 'N/A',
          },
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

export const linearTester = new LinearTester();
