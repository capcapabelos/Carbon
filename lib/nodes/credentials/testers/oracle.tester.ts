// lib/nodes/credentials/testers/oracle.tester.ts
// Tester de credenciales para Oracle Database

import { BaseTester, type TestResult } from './base';

class OracleTester extends BaseTester {
  service = 'oracle';
  
  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    try {
      // Oracle solo tiene un tipo de credencial
      return this.testOracleConnection(credentials);
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }
  
  private async testOracleConnection(credentials: Record<string, any>): Promise<TestResult> {
    const { 
      user, 
      password, 
      connectionString,
      privilege,
      useThickMode,
      useSSL,
      walletPassword,
      walletContent,
    } = credentials;
    
    if (!user) {
      return { success: false, error: 'Database user is required' };
    }
    
    if (!password) {
      return { success: false, error: 'Database password is required' };
    }
    
    if (!connectionString) {
      return { success: false, error: 'Connection string is required (e.g., localhost/orcl)' };
    }
    
    // Validar formato básico del connection string
    // Puede ser: host/service, host:port/service, o TNS
    const isValidFormat = 
      connectionString.includes('/') || 
      connectionString.includes('=');
    
    if (!isValidFormat) {
      return {
        success: false,
        error: 'Invalid connection string format. Expected: host/service, host:port/service, or TNS format',
      };
    }
    
    // Si SSL está habilitado, validar wallet
    if (useSSL && !useThickMode) {
      if (!walletContent) {
        return {
          success: false,
          error: 'Wallet content is required for SSL connections in thin mode',
        };
      }
    }
    
    // No podemos hacer un test real de conexión desde el browser
    // Solo validamos los campos
    const privilegeNames: Record<number, string> = {
      32768: 'SYSASM',
      131072: 'SYSBACKUP',
      2: 'SYSDBA',
      262144: 'SYSDG',
      524288: 'SYSKM',
      4: 'SYSOPER',
      8: 'SYSPRELIM',
      1048576: 'SYSRAC',
    };
    
    let message = `Oracle credentials configured for ${user}@${connectionString}`;
    
    if (privilege && privilegeNames[privilege]) {
      message += ` with ${privilegeNames[privilege]} privilege`;
    }
    
    if (useSSL) {
      message += ' (SSL enabled)';
    }
    
    return {
      success: true,
      message,
    };
  }
}

export const oracleTester = new OracleTester();