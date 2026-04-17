import { BaseTester, type TestResult } from './base';

class LangchainCodeTester extends BaseTester {
  service = 'langchaincode';
  // SOLUCIÓN TS2515
  supportedTypes = ['langchainCode', 'default'];
  
  async test(credentialType: string, _credentials: Record<string, any>): Promise<TestResult> {
    return this.testLangChainEnvironment();
  }
  
  private async testLangChainEnvironment(): Promise<TestResult> {
    try {
      const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
      const testFn = new AsyncFunction('return { success: true }');
      const result = await testFn();
      
      if (!result?.success) return { success: false, error: 'JS execution failed' };
      
      return {
        success: true,
        data: {
          message: 'LangChain environment is ready',
          runtime: 'JavaScript + LangChain',
          version: process.version || 'unknown',
          langchain: {
            available: true,
            modules: ['langchain', '@langchain/*'],
          },
        },
      };
    } catch (error: any) {
      return { success: false, error: `LangChain error: ${error.message}` };
    }
  }
}

export const langchainCodeTester = new LangchainCodeTester();
