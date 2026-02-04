// app/api/integrations/status/all/route.ts
/**
 * Estado de TODAS las integraciones
 * 
 * v2.0: Alineación de 'meta' (antes 'facebook') con IntegrationRegistry
 * 
 * Lee de DOS tablas:
 * - api_connections → OAuth services (8)
 * - user_credentials → Credential services (6 databases)
 */

import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

// Supabase admin client
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

// ============================================================================
// SERVICE DEFINITIONS
// ============================================================================

// OAuth services - api_connections
// ✅ Cambiado 'facebook' → 'meta' para alinear con IntegrationRegistry
const OAUTH_SERVICES = [
  'shopify',
  'calendar',
  'outlook',
  'meta',  // ✅ Cambiado de 'facebook'
  'gmail',
  'drive',
  'notion',
  'slack',
];

// Credential services - user_credentials
const CREDENTIAL_SERVICES = [
  'oracle',
  'mysql',
  'postgresql',
  'supabase',
  'sqlserver',
  'dynamodb',
];

const ALL_SERVICES = [...OAUTH_SERVICES, ...CREDENTIAL_SERVICES];

// ============================================================================
// TYPES
// ============================================================================

interface IntegrationStatusResponse {
  connected: 'connected' | 'disconnected' | 'error' | 'pending';
  lastUsed: string | null;
  expiresAt: string | null;
  error?: string | null;
  credentialType?: string;
  credentialId?: string;  // For databases - enables table selector
}

// ============================================================================
// ROUTE HANDLER
// ============================================================================

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const userId = searchParams.get('userId');

    if (!userId) {
      return NextResponse.json(
        { message: 'User ID is required' },
        { status: 400 }
      );
    }

    // Inicializar todos como disconnected
    const allStatuses: Record<string, IntegrationStatusResponse> = {};
    for (const service of ALL_SERVICES) {
      allStatuses[service] = {
        connected: 'disconnected',
        lastUsed: null,
        expiresAt: null,
      };
    }

    // ================================================================
    // 1. FETCH OAUTH SERVICES from api_connections
    // ================================================================
    
    // ✅ Mapeo para buscar en DB: la DB puede tener 'facebook' pero devolvemos 'meta'
    const DB_TO_API_MAP: Record<string, string> = {
      'facebook': 'meta',  // DB tiene 'facebook', API devuelve 'meta'
    };
    
    const API_TO_DB_MAP: Record<string, string> = {
      'meta': 'facebook',  // Para buscar en DB
    };
    
    // Construir lista de service_types para buscar en DB
    const dbServiceTypes = OAUTH_SERVICES.map(s => API_TO_DB_MAP[s] || s);
    
    const { data: oauthConnections, error: oauthError } = await supabase
      .from('api_connections')
      .select('*')
      .eq('user_id', userId)
      .in('service_type', dbServiceTypes);

    if (oauthError) {
      console.error('[Status All] Error fetching OAuth connections:', oauthError);
    }

    // Procesar OAuth connections
    for (const conn of oauthConnections || []) {
      let serviceType = conn.service_type;
      
      // ✅ Mapear de DB a API (facebook → meta)
      serviceType = DB_TO_API_MAP[serviceType] || serviceType;
      
      if (!OAUTH_SERVICES.includes(serviceType)) continue;

      const expires_at = conn.expires_at ? new Date(conn.expires_at) : null;
      const connection_status = conn.connection_status;
      const isExpired = expires_at && expires_at < new Date();
      
      allStatuses[serviceType] = {
        connected: isExpired 
          ? 'pending' 
          : (connection_status === 'connected' ? 'connected' : 'disconnected'),
        lastUsed: conn.last_used_at ? new Date(conn.last_used_at).toISOString() : null,
        expiresAt: expires_at?.toISOString() ?? null,
        error: conn.error || null,
      };
    }

    // ================================================================
    // 2. FETCH CREDENTIAL SERVICES from user_credentials
    // ================================================================
    const { data: credentials, error: credError } = await supabase
      .from('user_credentials')
      .select('*')
      .eq('user_id', userId)
      .in('service_type', CREDENTIAL_SERVICES);

    if (credError) {
      console.error('[Status All] Error fetching credentials:', credError);
    }

    // Procesar credentials
    for (const cred of credentials || []) {
      const serviceType = cred.service_type;
      
      if (!CREDENTIAL_SERVICES.includes(serviceType)) continue;

      // Si tiene encrypted_data, está conectado
      const hasCredentials = !!cred.encrypted_data;
      
      allStatuses[serviceType] = {
        connected: hasCredentials ? 'connected' : 'disconnected',
        lastUsed: cred.updated_at ? new Date(cred.updated_at).toISOString() : null,
        expiresAt: null, // Las credenciales no expiran
        credentialType: cred.credential_type,
        credentialId: cred.id,  // Include credential ID for table selector
      };
    }

    return NextResponse.json(allStatuses);

  } catch (error: any) {
    console.error('[Status All] General error:', error);
    
    // Devolver todos como error
    const errorStatuses: Record<string, IntegrationStatusResponse> = {};
    for (const service of ALL_SERVICES) {
      errorStatuses[service] = {
        connected: 'error',
        lastUsed: null,
        expiresAt: null,
        error: 'Server error',
      };
    }
    return NextResponse.json(errorStatuses, { status: 500 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}