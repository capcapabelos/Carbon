// lib/nodes/credentials/testers/redis.tester.ts
// Tester de credenciales para Redis

import { BaseTester, TestResult } from './base';

/**
 * Redis Tester
 * 
 * Nota: No podemos hacer una conexión TCP real a Redis desde el navegador/edge.
 * Este tester valida el formato de las credenciales y, si hay un endpoint de proxy,
 * puede intentar una conexión real.
 */
export class RedisTester extends BaseTester {
  service = 'redis';
  supportedTypes = ['redis'];
  
  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    return this.testRedisCredentials(credentials);
  }
  
  private async testRedisCredentials(credentials: Record<string, any>): Promise<TestResult> {
    const { host, port, password, user, database, ssl, disableTlsVerification } = credentials;
    
    // Validar campos requeridos
    if (!host) {
      return { success: false, error: 'Host is required' };
    }
    
    // Validar formato del host
    if (host.includes('://')) {
      return { 
        success: false, 
        error: 'Host should not include protocol (remove redis:// or rediss://)' 
      };
    }
    
    // Validar puerto
    const portNum = port ? Number(port) : 6379;
    if (isNaN(portNum) || portNum < 1 || portNum > 65535) {
      return { success: false, error: 'Port must be a valid number between 1 and 65535' };
    }
    
    // Validar número de base de datos
    const dbNum = database !== undefined ? Number(database) : 0;
    if (isNaN(dbNum) || dbNum < 0 || dbNum > 15) {
      return { success: false, error: 'Database number must be between 0 and 15' };
    }
    
    // Validar configuración SSL
    if (disableTlsVerification && !ssl) {
      return { 
        success: false, 
        error: 'Cannot disable TLS verification when SSL is not enabled' 
      };
    }
    
    // Intentar conexión real si hay un proxy endpoint disponible
    const proxyEndpoint = process.env.REDIS_TEST_PROXY_URL;
    if (proxyEndpoint) {
      try {
        const response = await this.fetchWithTimeout(proxyEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            host,
            port: portNum,
            password,
            user,
            database: dbNum,
            ssl,
          }),
        });
        
        if (!response.ok) {
          const error = await response.json().catch(() => ({}));
          return { 
            success: false, 
            error: error.message || `Redis connection failed: ${response.status}` 
          };
        }
        
        const result = await response.json();
        return {
          success: true,
          data: {
            connected: true,
            host,
            port: portNum,
            database: dbNum,
            ssl: !!ssl,
            serverInfo: result.serverInfo || {},
          },
        };
      } catch (error: any) {
        if (error.name === 'AbortError') {
          return { success: false, error: 'Connection timeout' };
        }
        return { success: false, error: `Connection error: ${error.message}` };
      }
    }
    
    // Sin proxy, solo validamos el formato
    return {
      success: true,
      data: {
        message: 'Credentials format is valid. Full connection test requires a running Redis instance.',
        config: {
          host,
          port: portNum,
          database: dbNum,
          ssl: !!ssl,
          hasPassword: !!password,
          hasUser: !!user,
        },
      },
    };
  }
}

export const redisTester = new RedisTester();
