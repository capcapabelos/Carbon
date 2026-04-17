import { BaseTester, type TestResult } from './base';

class SupabaseTester extends BaseTester {
  service = 'supabase';
  supportedTypes = ['serviceRole', 'supabaseApi'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const host = credentials.host;
    const serviceRole = credentials.serviceRole;

    if (!host) return { success: false, error: 'Host URL is required' };
    if (!serviceRole) return { success: false, error: 'Service Role Secret is required' };

    if (!host.includes('supabase.co') && !host.startsWith('http')) {
      return {
        success: false,
        error: 'Invalid host URL format. Expected format: https://your_project.supabase.co',
      };
    }

    const normalizedHost = host.replace(/\/$/, '');

    try {
      const response = await fetch(`${normalizedHost}/rest/v1/`, {
        method: 'GET',
        headers: {
          'apikey': serviceRole,
          'Authorization': `Bearer ${serviceRole}`,
          'Prefer': 'return=representation',
        },
      });

      if (response.ok) {
        const data = await response.json();
        const paths = data.paths ? Object.keys(data.paths).filter(p => p !== '/') : [];
        
        return {
          success: true,
          // SOLUCIÓN TS2353
          data: {
            message: 'Supabase credentials are valid',
            host: normalizedHost,
            tablesAvailable: paths.length,
            tables: paths.slice(0, 10).map(p => p.replace('/', '')),
          },
        };
      }

      if (response.status === 401) return { success: false, error: 'Invalid Service Role Key' };
      if (response.status === 404) return { success: false, error: 'Invalid host URL - Project not found' };

      const errorData = await response.json().catch(() => ({}));
      return { success: false, error: errorData.message || `Supabase API error (${response.status})` };
    } catch (error: any) {
      return { success: false, error: error.message || 'Failed to connect to Supabase' };
    }
  }
}

export const supabaseTester = new SupabaseTester();
