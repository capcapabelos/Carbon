// app/api/integrations/status/all/route.ts
/**
 * Estado de TODAS las integraciones
 * 
 * v3.1: +Excel, +Azure
 * v3.0: +Box, +Cloudflare, +HubSpot, +Salesforce, +QuickBooks, +Figma
 * 
 * Lee de DOS tablas:
 * - api_connections → OAuth services
 * - user_credentials → Credential services
 */

import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { supabaseRLS as supabase } from '@/lib/db/supabase-rls';

// ============================================================================
// SERVICE DEFINITIONS
// ============================================================================

// OAuth services - api_connections
const OAUTH_SERVICES = [
  'shopify',
  'calendar',
  'outlook',
  'salesforce',
  'quickbooks',
];

// Credential services - user_credentials
const CREDENTIAL_SERVICES = [
  'oracle',
  'mysql',
  'postgresql',
  'supabase',
  'sqlserver',
  'dynamodb',
  // API Token
  'hubspot',
  // Microsoft Excel + Azure
  'excel',
  'azure',
  // 🆕 v6.2 sources
  's3',
  'snowflake',
  'hbase',
  'kafka',
  'jdbc',
  'restapi',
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
  credentialId?: string;
}

// One entry per credential ROW, not per service_type — a user can have
// several sources of the same type (e.g. two Postgres connections), each
// with its own id and its own name (the source's project_files entry).
export interface CredentialInstance {
  id: string;
  name: string;
  connected: 'connected' | 'disconnected';
  lastUsed: string | null;
  credentialType?: string;
}

// ============================================================================
// ROUTE HANDLER
// ============================================================================

export async function GET(_request: Request) {
  try {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;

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
    
    const DB_TO_API_MAP: Record<string, string> = {};

    const API_TO_DB_MAP: Record<string, string> = {};

    const dbServiceTypes = OAUTH_SERVICES.map(s => API_TO_DB_MAP[s] || s);
    
    const { data: oauthConnections, error: oauthError } = await supabase
      .from('api_connections')
      .select('*')
      .eq('created_by', userId)
      .in('service_type', dbServiceTypes);

    if (oauthError) {
      console.error('[Status All] Error fetching OAuth connections:', oauthError);
    }

    for (const conn of oauthConnections || []) {
      let serviceType = conn.service_type;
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
    // Ordered most-recent-first: a service_type can now have more than one
    // row (multiple sources of the same type), so `allStatuses[serviceType]`
    // below deterministically ends up holding the most recently updated one
    // instead of whichever row the DB happened to return last.
    const { data: credentials, error: credError } = await supabase
      .from('user_credentials')
      .select('*')
      .eq('created_by', userId)
      .in('service_type', CREDENTIAL_SERVICES)
      .order('updated_at', { ascending: false });

    if (credError) {
      console.error('[Status All] Error fetching credentials:', credError);
    }

    // Fetch the real source name for every credential — the UI must never
    // fall back to a hardcoded "Data Gateway — <type>" label when the user
    // gave the source its own name. Two possible homes for that name:
    // legacy `project_files` (old flow) and current `file_items` (the
    // connect route creates the source row there now, with the credential id
    // cached at `metadata.credentialId` — no FK column, so filtered in JS).
    const credentialIds = (credentials || []).map(c => c.id);
    const nameByCredentialId = new Map<string, string>();
    if (credentialIds.length > 0) {
      const credentialIdSet = new Set(credentialIds);
      const [{ data: sourceFiles }, { data: sourceItems }] = await Promise.all([
        supabase.from('project_files').select('source_id, name')
          .eq('type', 'source').eq('trash_status', 'active').in('source_id', credentialIds),
        supabase.from('file_items').select('name, metadata')
          .eq('kind', 'source'),
      ]);
      for (const f of sourceFiles || []) {
        if (f.source_id && f.name) nameByCredentialId.set(f.source_id, f.name);
      }
      for (const f of sourceItems || []) {
        const credId = (f.metadata as Record<string, any> | null)?.credentialId;
        if (credId && credentialIdSet.has(credId) && f.name) nameByCredentialId.set(credId, f.name);
      }
    }

    const credentialsByService: Record<string, CredentialInstance[]> = {};
    const singleSlotAssigned = new Set<string>();

    for (const cred of credentials || []) {
      const serviceType = cred.service_type;

      if (!CREDENTIAL_SERVICES.includes(serviceType)) continue;

      const hasCredentials = !!cred.encrypted_data;

      // Single-slot view (back-compat): first row per type wins, since the
      // query above is ordered most-recent-first.
      if (!singleSlotAssigned.has(serviceType)) {
        singleSlotAssigned.add(serviceType);
        allStatuses[serviceType] = {
          connected: hasCredentials ? 'connected' : 'disconnected',
          lastUsed: cred.updated_at ? new Date(cred.updated_at).toISOString() : null,
          expiresAt: null,
          credentialType: cred.credential_type,
          credentialId: cred.id,
        };
      }

      // Multi-instance view: one entry per credential row.
      (credentialsByService[serviceType] ||= []).push({
        id: cred.id,
        name: nameByCredentialId.get(cred.id) || '',
        connected: hasCredentials ? 'connected' : 'disconnected',
        lastUsed: cred.updated_at ? new Date(cred.updated_at).toISOString() : null,
        credentialType: cred.credential_type,
      });
    }

    return NextResponse.json({ ...allStatuses, credentialsByService });

  } catch (error: any) {
    console.error('[Status All] General error:', error);
    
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
