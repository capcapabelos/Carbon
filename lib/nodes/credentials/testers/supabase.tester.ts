// lib/nodes/credentials/testers/supabase.tester.ts

import { BaseTester, type TestResult } from './base';

class SupabaseTester extends BaseTester {
  service = 'supabase';
  supportedTypes = ['serviceRole', 'supabaseApi'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const host = credentials.host;
    const serviceRole = credentials.serviceRole;

    if (!host) {
      return {
        success: false,
        error: 'Host URL is required',
      };
    }

    if (!serviceRole) {
      return {
        success: false,
        error: 'Service Role Secret is required',
      };
    }

    // Validar formato de host
    if (!host.includes('supabase.co') && !host.startsWith('http')) {
      return {
        success: false,
        error: 'Invalid host URL format. Expected format: https://your_project.supabase.co',
      };
    }

    // Normalizar host (quitar trailing slash)
    const normalizedHost = host.replace(/\/$/, '');

    try {
      // Verificar credenciales haciendo una petición al endpoint REST
      const response = await fetch(`${normalizedHost}/rest/v1/`, {
        method: 'GET',
        headers: {
          'apikey': serviceRole,
          'Authorization': `Bearer ${serviceRole}`,
          'Prefer': 'return=representation',
        },
      });

      // Supabase devuelve la definición OpenAPI en la raíz
      if (response.ok) {
        const data = await response.json();
        
        // Contar tablas disponibles
        const paths = data.paths ? Object.keys(data.paths).filter(p => p !== '/') : [];
        
        return {
          success: true,
          message: 'Supabase credentials are valid',
          data: {
            host: normalizedHost,
            tablesAvailable: paths.length,
            tables: paths.slice(0, 10).map(p => p.replace('/', '')), // Primeras 10 tablas
          },
        };
      }

      // Verificar errores específicos
      if (response.status === 401) {
        return {
          success: false,
          error: 'Invalid Service Role Key - authentication failed',
        };
      }

      if (response.status === 404) {
        return {
          success: false,
          error: 'Invalid host URL - Supabase project not found',
        };
      }

      const errorData = await response.json().catch(() => ({}));
      return {
        success: false,
        error: errorData.message || `Supabase API error (${response.status})`,
      };
    } catch (error: any) {
      // Distinguir errores de conexión
      if (error.cause?.code === 'ENOTFOUND' || error.message?.includes('fetch failed')) {
        return {
          success: false,
          error: 'Could not connect to Supabase host. Please check the URL.',
        };
      }

      return {
        success: false,
        error: error.message || 'Failed to connect to Supabase',
      };
    }
  }
}

export const supabaseTester = new SupabaseTester();