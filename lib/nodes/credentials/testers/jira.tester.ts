// lib/nodes/credentials/testers/jira.tester.ts
// Tester para credenciales de Jira Software

import { BaseTester, type TestResult } from './base';

/**
 * Jira Credential Tester
 * 
 * Valida credenciales de Jira Software:
 * - jiraSoftwareCloudApi (cloud): email + apiToken + domain
 * - jiraSoftwareServerApi (server): email + password + domain
 * - jiraSoftwareServerPatApi (serverPat): personalAccessToken + domain
 * 
 * Test real via Jira API: GET /rest/api/2/myself
 * 
 * @example
 * const result = await jiraTester.test('cloud', {
 *   email: 'user@example.com',
 *   apiToken: 'your-api-token',
 *   domain: 'https://yourcompany.atlassian.net',
 * });
 */
class JiraTester extends BaseTester {
  service = 'jira';
  
  supportedTypes = ['cloud', 'server', 'serverPat', 'jiraSoftwareCloudApi', 'jiraSoftwareServerApi', 'jiraSoftwareServerPatApi'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const normalizedType = this.normalizeCredentialType(credentialType);
    
    switch (normalizedType) {
      case 'cloud':
        return this.testCloudCredentials(credentials);
      case 'server':
        return this.testServerCredentials(credentials);
      case 'serverPat':
        return this.testServerPatCredentials(credentials);
      default:
        return {
          success: false,
          error: `Unsupported credential type: ${credentialType}. Supported: cloud, server, serverPat`,
        };
    }
  }

  /**
   * Test Jira Cloud credentials (email + API Token)
   */
  private async testCloudCredentials(credentials: Record<string, any>): Promise<TestResult> {
    const { email, apiToken, domain } = credentials;

    // Validar email
    if (!email || typeof email !== 'string' || email.trim() === '') {
      return {
        success: false,
        error: 'Email is required',
      };
    }

    // Validar formato email
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return {
        success: false,
        error: 'Invalid email format',
      };
    }

    // Validar apiToken
    if (!apiToken || typeof apiToken !== 'string' || apiToken.trim() === '') {
      return {
        success: false,
        error: 'API Token is required',
      };
    }

    // Validar domain
    const domainValidation = this.validateDomain(domain, 'cloud');
    if (!domainValidation.valid) {
      return { success: false, error: domainValidation.error! };
    }

    // Test real con la API de Jira
    return this.testJiraApi(domainValidation.normalizedDomain!, {
      type: 'basic',
      username: email,
      password: apiToken,
    });
  }

  /**
   * Test Jira Server credentials (email + password)
   */
  private async testServerCredentials(credentials: Record<string, any>): Promise<TestResult> {
    const { email, password, domain } = credentials;

    // Validar email/username
    if (!email || typeof email !== 'string' || email.trim() === '') {
      return {
        success: false,
        error: 'Email/Username is required',
      };
    }

    // Validar password
    if (!password || typeof password !== 'string' || password.trim() === '') {
      return {
        success: false,
        error: 'Password is required',
      };
    }

    // Validar domain
    const domainValidation = this.validateDomain(domain, 'server');
    if (!domainValidation.valid) {
      return { success: false, error: domainValidation.error! };
    }

    // Test real con la API de Jira
    return this.testJiraApi(domainValidation.normalizedDomain!, {
      type: 'basic',
      username: email,
      password: password,
    });
  }

  /**
   * Test Jira Server PAT credentials (Personal Access Token)
   */
  private async testServerPatCredentials(credentials: Record<string, any>): Promise<TestResult> {
    const { personalAccessToken, domain } = credentials;

    // Validar personalAccessToken
    if (!personalAccessToken || typeof personalAccessToken !== 'string' || personalAccessToken.trim() === '') {
      return {
        success: false,
        error: 'Personal Access Token is required',
      };
    }

    // Validar domain
    const domainValidation = this.validateDomain(domain, 'server');
    if (!domainValidation.valid) {
      return { success: false, error: domainValidation.error! };
    }

    // Test real con la API de Jira
    return this.testJiraApi(domainValidation.normalizedDomain!, {
      type: 'bearer',
      token: personalAccessToken,
    });
  }

  /**
   * Validar y normalizar domain
   */
  private validateDomain(domain: string | undefined, type: 'cloud' | 'server'): { valid: boolean; error?: string; normalizedDomain?: string } {
    if (!domain || typeof domain !== 'string' || domain.trim() === '') {
      return { valid: false, error: 'Domain is required' };
    }

    let normalizedDomain = domain.trim();

    // Añadir https:// si no tiene protocolo
    if (!normalizedDomain.startsWith('http://') && !normalizedDomain.startsWith('https://')) {
      normalizedDomain = `https://${normalizedDomain}`;
    }

    // Eliminar trailing slash
    normalizedDomain = normalizedDomain.replace(/\/+$/, '');

    // Para Cloud, verificar que sea un dominio de Atlassian
    if (type === 'cloud') {
      if (!normalizedDomain.includes('atlassian.net')) {
        return { 
          valid: false, 
          error: 'For Jira Cloud, domain should be your Atlassian URL (e.g., https://yourcompany.atlassian.net)' 
        };
      }
    }

    return { valid: true, normalizedDomain };
  }

  /**
   * Test real con la API de Jira
   */
  private async testJiraApi(
    baseUrl: string,
    auth: { type: 'basic'; username: string; password: string } | { type: 'bearer'; token: string }
  ): Promise<TestResult> {
    try {
      const headers: Record<string, string> = {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
      };

      if (auth.type === 'basic') {
        const encoded = Buffer.from(`${auth.username}:${auth.password}`).toString('base64');
        headers['Authorization'] = `Basic ${encoded}`;
      } else {
        headers['Authorization'] = `Bearer ${auth.token}`;
      }

      const response = await this.fetchWithTimeout(`${baseUrl}/rest/api/2/myself`, {
        method: 'GET',
        headers,
      });

      if (!response.ok) {
        const statusText = response.statusText || 'Unknown error';
        
        switch (response.status) {
          case 401:
            return {
              success: false,
              error: 'Authentication failed. Please verify your credentials.',
            };
          case 403:
            return {
              success: false,
              error: 'Access forbidden. Check your permissions or API token scope.',
            };
          case 404:
            return {
              success: false,
              error: 'Jira API endpoint not found. Please verify your domain URL.',
            };
          default:
            return {
              success: false,
              error: `Jira API error: ${response.status} ${statusText}`,
            };
        }
      }

      const data = await response.json();

      return {
        success: true,
        data: {
          message: 'Jira credentials are valid',
          accountId: data.accountId,
          emailAddress: data.emailAddress,
          displayName: data.displayName,
          active: data.active,
          timeZone: data.timeZone,
        },
      };

    } catch (error: any) {
      if (error.name === 'AbortError') {
        return {
          success: false,
          error: 'Connection timeout. Please check your domain URL and network.',
        };
      }

      // Error de red
      if (error.code === 'ENOTFOUND' || error.message?.includes('getaddrinfo')) {
        return {
          success: false,
          error: 'Could not resolve domain. Please check your domain URL.',
        };
      }

      return {
        success: false,
        error: `Connection error: ${error.message}`,
      };
    }
  }

  private normalizeCredentialType(type: string): string {
    const lower = type.toLowerCase().replace(/[^a-z0-9]/g, '');
    const typeMap: Record<string, string> = {
      'cloud': 'cloud',
      'jirasoftwarecloudapi': 'cloud',
      'jiracloud': 'cloud',
      'server': 'server',
      'jirasoftwareserverapi': 'server',
      'jiraserver': 'server',
      'serverpat': 'serverPat',
      'jirasoftwareserverpatapi': 'serverPat',
      'jiraserverpat': 'serverPat',
      'pat': 'serverPat',
    };
    return typeMap[lower] || lower;
  }
}

export const jiraTester = new JiraTester();
export default jiraTester;
