// lib/nodes/credentials/testers/woocommerce.tester.ts
import { BaseTester, type TestResult } from './base';

class WooCommerceTester extends BaseTester {
  service = 'woocommerce';
  
  supportedTypes = ['wooCommerceApi', 'api'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    return this.testApi(credentials);
  }

  async testApi(credentials: Record<string, any>): Promise<TestResult> {
    const { consumerKey, consumerSecret, url, includeCredentialsInQuery } = credentials;
    
    if (!consumerKey) {
      return { success: false, error: 'Consumer Key is required' };
    }
    
    if (!consumerSecret) {
      return { success: false, error: 'Consumer Secret is required' };
    }
    
    if (!url) {
      return { success: false, error: 'Store URL is required' };
    }

    try {
      // Normalizar URL
      let baseUrl = url.trim();
      if (!baseUrl.startsWith('http')) {
        baseUrl = `https://${baseUrl}`;
      }
      baseUrl = baseUrl.replace(/\/+$/, ''); // Remover trailing slashes

      // WooCommerce REST API endpoint
      const endpoint = `${baseUrl}/wp-json/wc/v3/system_status`;
      
      let fetchUrl: string;
      let headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };

      if (includeCredentialsInQuery) {
        // Query params authentication (for HTTP sites)
        fetchUrl = `${endpoint}?consumer_key=${encodeURIComponent(consumerKey)}&consumer_secret=${encodeURIComponent(consumerSecret)}`;
      } else {
        // Basic auth (for HTTPS sites)
        fetchUrl = endpoint;
        const auth = Buffer.from(`${consumerKey}:${consumerSecret}`).toString('base64');
        headers['Authorization'] = `Basic ${auth}`;
      }

      const response = await fetch(fetchUrl, {
        method: 'GET',
        headers,
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        
        // Handle common WooCommerce errors
        if (response.status === 401) {
          return {
            success: false,
            error: 'Authentication failed. Check your Consumer Key and Secret.',
          };
        }
        if (response.status === 404) {
          return {
            success: false,
            error: 'WooCommerce REST API not found. Ensure WooCommerce is installed and permalinks are configured.',
          };
        }
        
        return {
          success: false,
          error: error.message || `HTTP ${response.status}: ${response.statusText}`,
        };
      }

      const data = await response.json();

      return {
        success: true,
        data: {
          store: {
            url: baseUrl,
            woocommerceVersion: data.environment?.version || 'Unknown',
            wordpressVersion: data.environment?.wp_version || 'Unknown',
            phpVersion: data.environment?.php_version || 'Unknown',
          },
          theme: {
            name: data.theme?.name || 'Unknown',
            version: data.theme?.version || 'Unknown',
          },
          activePlugins: data.active_plugins?.length || 0,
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

export const wooCommerceTester = new WooCommerceTester();
