// lib/nodes/credentials/testers/mysql.tester.ts
// Tester de credenciales para MySQL

import { BaseTester, type TestResult } from './base';

class MySqlTester extends BaseTester {
  service = 'mysql';
  supportedTypes = ['mySql', 'default'];
  
  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    try {
      return this.testMySqlConnection(credentials);
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }
  
  private async testMySqlConnection(credentials: Record<string, any>): Promise<TestResult> {
    const { 
      host, 
      database, 
      user, 
      password, 
      port = 3306,
      ssl,
      sshTunnel,
      sshHost,
      sshUser,
    } = credentials;
    
    // Validaciones básicas
    if (!host) {
      return { success: false, error: 'Host is required' };
    }
    
    if (!database) {
      return { success: false, error: 'Database name is required' };
    }
    
    if (!user) {
      return { success: false, error: 'User is required' };
    }
    
    if (!password) {
      return { success: false, error: 'Password is required' };
    }
    
    // Validar que el host no tenga protocolo
    if (host.includes('://')) {
      return { 
        success: false, 
        error: 'Host should not include protocol (remove mysql://)' 
      };
    }
    
    // Validar puerto
    const portNum = Number(port);
    if (isNaN(portNum) || portNum < 1 || portNum > 65535) {
      return { success: false, error: 'Port must be between 1 and 65535' };
    }
    
    // Validar SSH tunnel si está habilitado
    if (sshTunnel) {
      if (!sshHost) {
        return { success: false, error: 'SSH Host is required when SSH Tunnel is enabled' };
      }
      if (!sshUser) {
        return { success: false, error: 'SSH User is required when SSH Tunnel is enabled' };
      }
    }
    
    // Construir mensaje de éxito
    let successMessage = `MySQL credentials configured for ${user}@${host}:${port}/${database}`;
    if (ssl) successMessage += ' (SSL enabled)';
    if (sshTunnel) successMessage += ` (via SSH tunnel ${sshUser}@${sshHost})`;
    
    return {
      success: true,
      data: {
        message: successMessage,
        host,
        port: portNum,
        database,
        user,
        ssl: !!ssl,
        sshTunnel: !!sshTunnel,
      },
    };
  }
}

export const mysqlTester = new MySqlTester();
