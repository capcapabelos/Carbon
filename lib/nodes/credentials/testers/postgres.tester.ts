// lib/nodes/credentials/testers/postgres.tester.ts
// Tester para credenciales de Postgres

import { BaseTester, type TestResult } from './base';

/**
 * Postgres Credential Tester
 * 
 * Valida credenciales de PostgreSQL:
 * - postgres: host, port, database, user, password
 * 
 * @example
 * const result = await postgresTester.test('postgres', {
 *   host: 'localhost',
 *   port: 5432,
 *   database: 'mydb',
 *   user: 'postgres',
 *   password: 'secret',
 * });
 */
class PostgresTester extends BaseTester {
  service = 'postgres';
  
  supportedTypes = ['postgres'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const normalizedType = this.normalizeCredentialType(credentialType);
    
    if (normalizedType === 'postgres') {
      return this.testPostgresCredentials(credentials);
    }
    
    return {
      success: false,
      error: `Unsupported credential type: ${credentialType}. Supported: ${this.supportedTypes.join(', ')}`,
    };
  }

  private async testPostgresCredentials(credentials: Record<string, any>): Promise<TestResult> {
    const { host, port, database, user, password, ssl, allowUnauthorizedCerts } = credentials;

    // Validar host
    if (!host || typeof host !== 'string' || host.trim() === '') {
      return {
        success: false,
        error: 'Host is required',
      };
    }

    // Validar que host no tenga protocolo
    if (host.includes('://')) {
      return {
        success: false,
        error: 'Host should not include protocol (remove postgres:// or postgresql://)',
      };
    }

    // Validar port
    const portNum = port ? Number(port) : 5432;
    if (isNaN(portNum) || portNum < 1 || portNum > 65535) {
      return {
        success: false,
        error: 'Port must be a number between 1 and 65535',
      };
    }

    // Validar database
    if (!database || typeof database !== 'string' || database.trim() === '') {
      return {
        success: false,
        error: 'Database name is required',
      };
    }

    // Validar user
    if (!user || typeof user !== 'string' || user.trim() === '') {
      return {
        success: false,
        error: 'Username is required',
      };
    }

    // Password puede estar vacío en algunos casos (trust auth)
    // pero generalmente se requiere
    if (password === undefined) {
      return {
        success: false,
        error: 'Password is required (can be empty string for trust authentication)',
      };
    }

    // Validar SSL options
    const validSslModes = ['allow', 'disable', 'require', 'verify-ca', 'verify-full'];
    if (ssl && !validSslModes.includes(ssl)) {
      return {
        success: false,
        error: `Invalid SSL mode. Valid options: ${validSslModes.join(', ')}`,
      };
    }

    // Test de conexión real (opcional, requiere proxy)
    const testProxyUrl = process.env.POSTGRES_TEST_PROXY_URL;
    if (testProxyUrl) {
      try {
        const response = await this.fetchWithTimeout(testProxyUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            host,
            port: portNum,
            database,
            user,
            password,
            ssl,
            allowUnauthorizedCerts,
          }),
        });

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          return {
            success: false,
            error: errorData.message || `Connection test failed: ${response.status}`,
          };
        }

        const data = await response.json();
        return {
          success: true,
          data: {
            message: 'Connection successful',
            serverVersion: data.serverVersion,
            database: data.database,
            user: data.user,
          },
        };
      } catch (error: any) {
        if (error.name === 'AbortError') {
          return {
            success: false,
            error: 'Connection test timed out',
          };
        }
        return {
          success: false,
          error: `Connection test failed: ${error.message}`,
        };
      }
    }

    // Sin proxy, solo validación de formato
    return {
      success: true,
      data: {
        message: 'Credentials format is valid',
        note: 'Connection test skipped (no test proxy configured)',
        config: {
          host,
          port: portNum,
          database,
          user,
          ssl: ssl || 'disable',
          hasPassword: !!password,
        },
      },
    };
  }

  private normalizeCredentialType(type: string): string {
    const lower = type.toLowerCase().replace(/[^a-z0-9]/g, '');
    const typeMap: Record<string, string> = {
      'postgres': 'postgres',
      'postgresql': 'postgres',
      'postgresdb': 'postgres',
      'postgresapi': 'postgres',
    };
    return typeMap[lower] || lower;
  }
}

export const postgresTester = new PostgresTester();
export default postgresTester;
