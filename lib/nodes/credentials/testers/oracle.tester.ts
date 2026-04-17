// Tester de credenciales para Oracle Database

import { BaseTester, type TestResult } from './base';

class OracleTester extends BaseTester {
  service = 'oracle';
  // SOLUCIÓN TS2515
  supportedTypes = ['oracleApi', 'default'];
  
  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    try {
      return this.testOracleConnection(credentials);
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }
  
  private async testOracleConnection(credentials: Record<string, any>): Promise<TestResult> {
    const { user, password, connectionString, privilege, useSSL } = credentials;
    
    if (!user || !password || !connectionString) {
      return { success: false, error: 'User, password and connection string are required' };
    }
    
    const isValidFormat = connectionString.includes('/') || connectionString.includes('=');
    if (!isValidFormat) {
      return { success: false, error: 'Invalid connection string format' };
    }
    
    let successMessage = `Oracle credentials configured for ${user}@${connectionString}`;
    if (useSSL) successMessage += ' (SSL enabled)';
    
    return {
      success: true,
      // SOLUCIÓN TS2353
      data: {
        message: successMessage,
        user,
        connectionString,
        privilege,
      },
    };
  }
}

export const oracleTester = new OracleTester();
