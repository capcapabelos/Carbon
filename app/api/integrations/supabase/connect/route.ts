// app/api/integrations/supabase/connect/route.ts
/**
 * Supabase Connect Route - v2 with INLINE Discovery
 * 
 * Flow:
 * 1. Receive credentials (host + serviceRole)
 * 2. Test connection via REST API
 * 3. ✨ INLINE DISCOVERY - fetch tables immediately via OpenAPI spec
 * 4. Save credentials + tables to user_credentials.metadata
 * 5. Return credentialId → modal can show tables immediately
 * 
 * NO WORKER DEPENDENCY for discovery!
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

// ============================================================================
// ENCRYPTION (AES-256-GCM)
// ============================================================================

function encryptCredentials(credentials: Record<string, any>): {
  data: string;
  iv: string;
  authTag: string;
} {
  const key = process.env.CREDENTIALS_ENCRYPTION_KEY || process.env.NEXTAUTH_SECRET || 'default-dev-key-32-chars-long!!';
  const keyBuffer = crypto.scryptSync(key, 'salt', 32);
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBuffer, iv);
  
  let encrypted = cipher.update(JSON.stringify(credentials), 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag();

  return {
    data: encrypted,
    iv: iv.toString('hex'),
    authTag: authTag.toString('hex'),
  };
}

// ============================================================================
// INLINE DISCOVERY - No worker needed
// ============================================================================

interface DiscoveredTable {
  name: string;
  schema: string;
  rows: number;
  columns_count: number;
  has_timestamp: boolean;
  timestamp_column?: string;
}

async function discoverTablesInline(host: string, serviceRole: string): Promise<DiscoveredTable[]> {
  const tables: DiscoveredTable[] = [];
  
  try {
    // Fetch OpenAPI spec from PostgREST
    const specUrl = `${host}/rest/v1/`;
    const res = await fetch(specUrl, {
      headers: {
        'apikey': serviceRole,
        'Authorization': `Bearer ${serviceRole}`,
      },
    });

    if (!res.ok) {
      console.warn('[Supabase Discovery] Failed to fetch OpenAPI spec:', res.status);
      return tables;
    }

    const spec = await res.json();
    const definitions = spec.definitions || {};
    const paths = spec.paths || {};

    // Create Supabase client for row counts
    const { createClient } = await import('@supabase/supabase-js');
    const supabase = createClient(host, serviceRole, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Extract tables from definitions
    for (const [tableName, definition] of Object.entries(definitions)) {
      // Skip internal/system tables
      if (tableName.startsWith('_') || tableName.startsWith('pg_')) continue;
      
      const def = definition as any;
      const properties = def.properties || {};
      const columns = Object.keys(properties);
      
      // Detect timestamp columns
      const timestampCandidates = ['updated_at', 'created_at', 'modified_at', 'timestamp', 'date_modified'];
      const timestampColumn = timestampCandidates.find(col => columns.includes(col));
      
      // Get row count
      let rowCount = 0;
      try {
        const { count, error } = await supabase
          .from(tableName)
          .select('*', { count: 'exact', head: true });
        if (!error && count !== null) {
          rowCount = count;
        }
      } catch {
        // Ignore - some tables may not be accessible
      }

      tables.push({
        name: tableName,
        schema: 'public',
        rows: rowCount,
        columns_count: columns.length,
        has_timestamp: !!timestampColumn,
        timestamp_column: timestampColumn,
      });
    }

    // Sort by row count descending
    tables.sort((a, b) => b.rows - a.rows);

    console.log(`[Supabase Discovery] Found ${tables.length} tables`);
    return tables;

  } catch (err: any) {
    console.error('[Supabase Discovery] Error:', err.message);
    return tables;
  }
}

// ============================================================================
// POST - Connect + Inline Discovery
// ============================================================================

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { userId, credentials } = body;

    if (!userId) {
      return NextResponse.json({ error: 'userId is required' }, { status: 400 });
    }

    if (!credentials?.host || !credentials?.serviceRole) {
      return NextResponse.json({ 
        error: 'Missing credentials. Required: host (Project URL) and serviceRole (Service Role Key)' 
      }, { status: 400 });
    }

    // Sanitize host URL
    let host = credentials.host.trim();
    if (!host.startsWith('http')) {
      host = `https://${host}`;
    }
    host = host.replace(/\/$/, ''); // Remove trailing slash

    const serviceRole = credentials.serviceRole.trim();

    // ── TEST CONNECTION ──
    console.log(`[Supabase Connect] Testing connection to ${host}...`);
    
    try {
      const testRes = await fetch(`${host}/rest/v1/`, {
        headers: {
          'apikey': serviceRole,
          'Authorization': `Bearer ${serviceRole}`,
        },
      });

      if (!testRes.ok) {
        const errorText = await testRes.text().catch(() => '');
        console.error(`[Supabase Connect] Test failed: ${testRes.status}`, errorText);
        return NextResponse.json({ 
          error: `Connection failed (${testRes.status}). Check your Project URL and Service Role Key.`,
          details: errorText.substring(0, 200),
        }, { status: 400 });
      }
    } catch (connErr: any) {
      console.error('[Supabase Connect] Connection error:', connErr.message);
      return NextResponse.json({ 
        error: `Cannot reach Supabase: ${connErr.message}. Check your Project URL.` 
      }, { status: 400 });
    }

    console.log('[Supabase Connect] ✅ Connection test passed');

    // ── INLINE DISCOVERY ──
    console.log('[Supabase Connect] Starting inline discovery...');
    const tables = await discoverTablesInline(host, serviceRole);
    console.log(`[Supabase Connect] ✅ Discovered ${tables.length} tables`);

    // ── ENCRYPT & SAVE ──
    const encryptedData = encryptCredentials({ host, serviceRole });

    // Check for existing credential
    const { data: existing } = await supabaseAdmin
      .from('user_credentials')
      .select('id')
      .eq('user_id', userId)
      .eq('service_type', 'supabase')
      .single();

    let credentialId: string;

    if (existing) {
      // Update existing
      credentialId = existing.id;
      await supabaseAdmin
        .from('user_credentials')
        .update({
          encrypted_data: encryptedData,
          credential_type: 'service_role',
          metadata: {
            status: 'verified',
            discovered_at: new Date().toISOString(),
            tables_count: tables.length,
            tables: tables,
            host_masked: host.replace(/https?:\/\//, '').split('.')[0] + '.supabase.co',
          },
          updated_at: new Date().toISOString(),
        })
        .eq('id', credentialId);

      console.log(`[Supabase Connect] Updated existing credential ${credentialId}`);
    } else {
      // Create new
      const { data: newCred, error: insertError } = await supabaseAdmin
        .from('user_credentials')
        .insert({
          user_id: userId,
          service_type: 'supabase',
          credential_type: 'service_role',
          encrypted_data: encryptedData,
          metadata: {
            status: 'verified',
            discovered_at: new Date().toISOString(),
            tables_count: tables.length,
            tables: tables,
            host_masked: host.replace(/https?:\/\//, '').split('.')[0] + '.supabase.co',
          },
        })
        .select('id')
        .single();

      if (insertError || !newCred) {
        console.error('[Supabase Connect] Insert error:', insertError);
        return NextResponse.json({ error: 'Failed to save credentials' }, { status: 500 });
      }

      credentialId = newCred.id;
      console.log(`[Supabase Connect] Created new credential ${credentialId}`);
    }

    return NextResponse.json({
      success: true,
      credentialId,
      tablesDiscovered: tables.length,
      message: `Connected to Supabase. ${tables.length} tables discovered.`,
    });

  } catch (err: any) {
    console.error('[Supabase Connect] Error:', err);
    return NextResponse.json({ 
      error: err.message || 'Internal server error' 
    }, { status: 500 });
  }
}