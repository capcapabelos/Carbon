import { BaseTester, type TestResult } from './base';

class KafkaTester extends BaseTester {
  service = 'kafka';
  // SOLUCIÓN TS2515: Implementar supportedTypes
  supportedTypes = ['kafkaApi', 'default']; 
  
  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    try {
      return this.testKafkaConnection(credentials);
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }
  
  private async testKafkaConnection(credentials: Record<string, any>): Promise<TestResult> {
    const { clientId, brokers, authentication, username, password, saslMechanism } = credentials;
    
    if (!brokers) return { success: false, error: 'Brokers are required' };
    
    const brokerList = brokers.split(',').map((b: string) => b.trim());
    for (const broker of brokerList) {
      if (!broker.includes(':')) {
        return { success: false, error: `Invalid broker format: ${broker}` };
      }
    }
    
    if (authentication && (!username || !password)) {
      return { success: false, error: 'Username and Password are required for auth' };
    }
    
    return {
      success: true,
      data: {
        message: `Kafka credentials configured for ${brokerList.length} broker(s)${clientId ? ` as ${clientId}` : ''}`,
      },
    };
  }
}

export const kafkaTester = new KafkaTester();
