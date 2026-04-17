// lib/nodes/credentials/testers/n8n.tester.ts
// Tester de credenciales para n8n API

import { BaseTester, TestResult } from './base';

export class N8nTester extends BaseTester {
  service = 'n8n';
  supportedTypes = ['apiKey', 'n8nApi'];
  
  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    return this.testApiKey(credentials);
  }
  
  private async testApiKey(credentials: Record<string, any>): Promise<TestResult> {
    const { apiKey, baseUrl } = credentials;
    
    if (!apiKey) {
      return { success: false, error: 'API Key is required' };
    }
    
    if (!baseUrl) {
      return { success: false, error: 'Base URL is required' };
    }
    
    // Validar formato de URL
    if (!baseUrl.includes('://')) {
      return { success: false, error: 'Base URL must include protocol (https://)' };
    }
    
    // Normalizar URL (quitar trailing slash)
    const normalizedUrl = baseUrl.replace(/\/+$/, '');

    try {
      // Probar obteniendo los workflows
      const response = await this.fetchWithTimeout(`${normalizedUrl}/api/v1/workflows`, {
        headers: {
          'X-N8N-API-KEY': apiKey,
          'Accept': 'application/json',
        },
      });

      if (!response.ok) {
        if (response.status === 401) {
          return { success: false, error: 'Invalid API Key' };
        }
        if (response.status === 403) {
          return { success: false, error: 'API Key does not have sufficient permissions' };
        }
        const error = await response.json().catch(() => ({}));
        return { 
          success: false, 
          error: error.message || `n8n API error: ${response.status}` 
        };
      }

      const data = await response.json();
      
      // Obtener también las credenciales disponibles
      const credsResponse = await this.fetchWithTimeout(`${normalizedUrl}/api/v1/credentials`, {
        headers: {
          'X-N8N-API-KEY': apiKey,
          'Accept': 'application/json',
        },
      });
      
      const credsData = credsResponse.ok ? await credsResponse.json() : { data: [] };

      return {
        success: true,
        data: {
          baseUrl: normalizedUrl,
          workflowsCount: data.data?.length || 0,
          workflows: data.data?.slice(0, 5).map((wf: any) => ({
            id: wf.id,
            name: wf.name,
            active: wf.active,
          })),
          credentialsCount: credsData.data?.length || 0,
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

export const n8nTester = new N8nTester();
