// lib/nodes/credentials/testers/kafka.tester.ts
// Tester de credenciales para Kafka

import { BaseTester, type TestResult } from './base';

class KafkaTester extends BaseTester {
  service = 'kafka';
  
  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    try {
      // Kafka solo tiene un tipo de credencial
      return this.testKafkaConnection(credentials);
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }
  
  private async testKafkaConnection(credentials: Record<string, any>): Promise<TestResult> {
    const { clientId, brokers, ssl, authentication, username, password, saslMechanism } = credentials;
    
    if (!brokers) {
      return { success: false, error: 'Brokers are required (e.g., kafka1:9092,kafka2:9092)' };
    }
    
    // Validar formato de brokers
    const brokerList = brokers.split(',').map((b: string) => b.trim());
    for (const broker of brokerList) {
      if (!broker.includes(':')) {
        return { 
          success: false, 
          error: `Invalid broker format: ${broker}. Expected format: host:port` 
        };
      }
    }
    
    // Si authentication está habilitada, validar username y password
    if (authentication) {
      if (!username || !password) {
        return { 
          success: false, 
          error: 'Username and Password are required when authentication is enabled' 
        };
      }
      
      // Validar SASL mechanism
      const validMechanisms = ['plain', 'scram-sha-256', 'scram-sha-512'];
      if (saslMechanism && !validMechanisms.includes(saslMechanism)) {
        return {
          success: false,
          error: `Invalid SASL mechanism. Must be one of: ${validMechanisms.join(', ')}`,
        };
      }
    }
    
    // No podemos hacer un test real de conexión desde el browser
    // Solo validamos los campos
    return {
      success: true,
      message: `Kafka credentials configured for ${brokerList.length} broker(s)${clientId ? ` as ${clientId}` : ''}`,
    };
  }
}

export const kafkaTester = new KafkaTester();