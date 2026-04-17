// lib/credentials/testers/base.ts
// Interface base para testers de credenciales

export interface TestResult {
  success: boolean;
  error?: string;
  data?: Record<string, any>;
}

export interface CredentialTester {
  /** Nombre del servicio (discord, github, etc.) */
  service: string;
  
  /** Tipos de credenciales soportados */
  supportedTypes: string[];
  
  /** Testear credenciales */
  test(credentialType: string, credentials: Record<string, any>): Promise<TestResult>;
}

/**
 * Clase base abstracta para testers
 * Extiende esta clase para crear nuevos testers
 */
export abstract class BaseTester implements CredentialTester {
  abstract service: string;
  abstract supportedTypes: string[];
  
  abstract test(credentialType: string, credentials: Record<string, any>): Promise<TestResult>;
  
  /**
   * Helper para hacer fetch con timeout
   */
  protected async fetchWithTimeout(
    url: string, 
    options: RequestInit = {}, 
    timeoutMs: number = 30000  // 30 segundos para evitar timeout
  ): Promise<Response> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    
    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal,
      });
      return response;
    } finally {
      clearTimeout(timeout);
    }
  }
  
  /**
   * Helper para validar campos requeridos
   */
  protected validateRequired(
    credentials: Record<string, any>, 
    fields: string[]
  ): { valid: boolean; missing?: string } {
    for (const field of fields) {
      if (!credentials[field]) {
        return { valid: false, missing: field };
      }
    }
    return { valid: true };
  }
}
