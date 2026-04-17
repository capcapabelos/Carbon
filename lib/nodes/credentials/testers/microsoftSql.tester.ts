// lib/nodes/credentials/testers/microsoftSql.tester.ts
// Tester de credenciales para Microsoft SQL Server

import { BaseTester, TestResult } from './base';

export class MicrosoftSqlTester extends BaseTester {
  service = 'microsoftsql';
  supportedTypes = ['sqlAuth', 'microsoftSql'];
  
  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    return this.testSqlAuth(credentials);
  }
  
  private async testSqlAuth(credentials: Record<string, any>): Promise<TestResult> {
    const { server, database, user, password, port = 1433, domain } = credentials;
    
    if (!server) {
      return { success: false, error: 'Server is required' };
    }
    
    if (!database) {
      return { success: false, error: 'Database is required' };
    }
    
    if (!user) {
      return { success: false, error: 'User is required' };
    }
    
    if (!password) {
      return { success: false, error: 'Password is required' };
    }
    
    // Validar formato del servidor
    if (server.includes('://')) {
      return { success: false, error: 'Server should not include protocol (remove mssql:// or similar)' };
    }
    
    // Validar puerto
    const portNum = parseInt(port, 10);
    if (isNaN(portNum) || portNum < 1 || portNum > 65535) {
      return { success: false, error: 'Port must be a number between 1 and 65535' };
    }
    
    // No podemos hacer una conexión real desde el browser, 
    // pero validamos que los campos están correctos
    return {
      success: true,
      data: {
        message: 'SQL Server credentials format is valid. Connection test requires server-side execution.',
        server,
        database,
        user,
        port: portNum,
        domain: domain || '(not specified)',
        connectionString: `Server=${server},${portNum};Database=${database};User Id=${user};`,
      },
    };
  }
}

export const microsoftSqlTester = new MicrosoftSqlTester();
