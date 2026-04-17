// Tester de credenciales para Shopify

import { BaseTester, type TestResult } from './base';

class ShopifyTester extends BaseTester {
  service = 'shopify';
  // SOLUCIÓN TS2515
  supportedTypes = ['shopifyAccessTokenApi', 'accessToken', 'shopifyApi', 'apiKey', 'shopifyOAuth2Api', 'oauth2', 'oAuth2'];
  
  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    try {
      switch (credentialType) {
        case 'shopifyAccessTokenApi':
        case 'accessToken':
          return this.testAccessToken(credentials);
        
        case 'shopifyApi':
        case 'apiKey':
          return this.testApiKey(credentials);
        
        case 'shopifyOAuth2Api':
        case 'oauth2':
        case 'oAuth2':
          return this.testOAuth2(credentials);
        
        default:
          return { success: false, error: `Unknown credential type: ${credentialType}` };
      }
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }
  
  private async testAccessToken(credentials: Record<string, any>): Promise<TestResult> {
    const { shopSubdomain, accessToken } = credentials;
    
    if (!shopSubdomain) return { success: false, error: 'Shop Subdomain is required' };
    if (!accessToken) return { success: false, error: 'Access Token is required' };
    
    const response = await fetch(
      `https://${shopSubdomain}.myshopify.com/admin/api/2024-07/shop.json`,
      {
        headers: { 'X-Shopify-Access-Token': accessToken },
      }
    );
    
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      return {
        success: false,
        error: error.errors || `Authentication failed: ${response.status}`,
      };
    }
    
    const data = await response.json();
    
    return {
      success: true,
      // SOLUCIÓN TS2353: 'message' movido a 'data'
      data: {
        message: `Connected to: ${data.shop?.name || shopSubdomain}`,
        shopName: data.shop?.name,
        domain: data.shop?.domain,
      },
    };
  }
  
  private async testApiKey(credentials: Record<string, any>): Promise<TestResult> {
    const { shopSubdomain, apiKey, password } = credentials;
    
    if (!shopSubdomain) return { success: false, error: 'Shop Subdomain is required' };
    if (!apiKey || !password) return { success: false, error: 'API Key and Password are required' };
    
    const auth = btoa(`${apiKey}:${password}`);
    
    const response = await fetch(
      `https://${shopSubdomain}.myshopify.com/admin/api/2024-07/shop.json`,
      {
        headers: { 'Authorization': `Basic ${auth}` },
      }
    );
    
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      return {
        success: false,
        error: error.errors || `Authentication failed: ${response.status}`,
      };
    }
    
    const data = await response.json();
    
    return {
      success: true,
      data: {
        message: `Connected to: ${data.shop?.name || shopSubdomain}`,
      },
    };
  }
  
  private async testOAuth2(credentials: Record<string, any>): Promise<TestResult> {
    const { shopSubdomain, clientId, clientSecret, accessToken } = credentials;
    
    if (!shopSubdomain) return { success: false, error: 'Shop Subdomain is required' };
    if (!clientId || !clientSecret) return { success: false, error: 'Client ID and Client Secret are required' };
    
    if (accessToken) {
      return this.testAccessToken({ shopSubdomain, accessToken });
    }
    
    return {
      success: true,
      data: {
        message: 'OAuth2 credentials configured. Complete authorization flow to test.',
      },
    };
  }
}

export const shopifyTester = new ShopifyTester();
