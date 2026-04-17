import { BaseTester, type TestResult } from './base';

/**
 * Code Node Tester
 * * The Code node doesn't require external credentials.
 * This tester validates the execution environment is ready.
 */
class CodeTester extends BaseTester {
  service = 'code';
  // Implementación obligatoria de supportedTypes
  supportedTypes = ['code', 'javascript', 'js', 'python', 'pythonnative'];
  
  /**
   * Test Code node environment
   */
  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const type = credentialType.toLowerCase();
    
    switch (type) {
      case 'code':
      case 'javascript':
      case 'js':
        return this.testJavaScriptEnvironment();
      case 'python':
      case 'pythonnative':
        return this.testPythonEnvironment();
      default:
        // Default to JavaScript test
        return this.testJavaScriptEnvironment();
    }
  }
  
  /**
   * Test JavaScript execution environment
   */
  private async testJavaScriptEnvironment(): Promise<TestResult> {
    try {
      // Test basic JavaScript execution capability
      const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
      const testFn = new AsyncFunction('return { success: true }');
      const result = await testFn();
      
      if (result?.success) {
        return {
          success: true,
          data: {
            message: 'JavaScript environment is ready',
            runtime: 'JavaScript',
            version: process.version || 'unknown',
            environment: 'ready',
            features: {
              asyncAwait: true,
              esModules: true,
            },
            allowedBuiltins: process.env.NODE_FUNCTION_ALLOW_BUILTIN?.split(',') || [],
            allowedExternal: process.env.NODE_FUNCTION_ALLOW_EXTERNAL?.split(',') || [],
          },
        };
      }
      
      return {
        success: false,
        error: 'JavaScript execution test failed',
      };
    } catch (error: any) {
      return {
        success: false,
        error: `JavaScript environment error: ${error.message}`,
      };
    }
  }
  
  /**
   * Test Python execution environment
   */
  private async testPythonEnvironment(): Promise<TestResult> {
    const pythonEnabled = process.env.N8N_PYTHON_ENABLED !== 'false';
    
    if (!pythonEnabled) {
      return {
        success: false,
        error: 'Python execution is disabled. Set N8N_PYTHON_ENABLED=true to enable.',
      };
    }
    
    return {
      success: true,
      data: {
        message: 'Python environment is configured',
        runtime: 'Python',
        enabled: pythonEnabled,
        environment: 'configured',
        note: 'Python execution requires a configured task runner',
      },
    };
  }
}

export const codeTester = new CodeTester();
