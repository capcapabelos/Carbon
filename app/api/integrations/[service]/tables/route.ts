// app/api/integrations/[service]/tables/route.ts
/**
 * Database Table Selection API
 * 
 * GET  → Returns discovered tables for a credential
 * PUT  → Saves user's table selections and triggers selective sync
 * 
 * Flow:
 * 1. User connects → discovery runs → tables stored in credential metadata
 * 2. GET /tables → returns discovered tables for user to pick
 * 3. PUT /tables → saves selected tables → triggers sync for selected only
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

// ============================================================================
// GET — List discovered tables for a service
// ============================================================================

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ service: string }> }
) {
  const { service } = await params;
  const credentialId = request.nextUrl.searchParams.get('credentialId');
  const userId = request.nextUrl.searchParams.get('userId');

  if (!credentialId) {
    return NextResponse.json({ error: 'credentialId required' }, { status: 400 });
  }

  // Build query - if userId provided, verify ownership
  let query = supabaseAdmin
    .from('user_credentials')
    .select('id, user_id, metadata, updated_at')
    .eq('id', credentialId)
    .eq('service_type', service);

  if (userId) {
    query = query.eq('user_id', userId);
  }

  const { data: credential, error } = await query.single();

  if (error || !credential) {
    return NextResponse.json({ error: 'Credential not found' }, { status: 404 });
  }

  const metadata = credential.metadata as Record<string, any> || {};
  const tables = metadata.tables || [];
  const selectedTables = metadata.selected_tables || [];
  const syncConfig = metadata.sync_config || {};
  const discoveredAt = metadata.discovered_at;
  const status = metadata.status;

  // Discovery not yet complete
  if (!discoveredAt || tables.length === 0) {
    return NextResponse.json({
      credentialId: credential.id,
      status: status || 'discovering',
      tables: [],
      selectedTables: [],
      syncConfig: {},
      discoveredAt: null,
      message: 'Discovery in progress. Tables will be available shortly.',
    });
  }

  return NextResponse.json({
    credentialId: credential.id,
    status: 'ready',
    tables: tables.map((t: any) => ({
      name: t.name,
      schema: t.schema || 'public',
      estimatedRows: t.rows || 0,
      columnsCount: t.columns_count || 0,
      hasTimestamp: t.has_timestamp || false,
      timestampColumn: t.timestamp_column,
    })),
    selectedTables,
    syncConfig,
    discoveredAt,
    totalTables: tables.length,
    lastSyncAt: metadata.last_full_sync || metadata.last_incremental_sync || null,
  });
}

// ============================================================================
// PUT — Save table selections and trigger selective sync
// ============================================================================

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ service: string }> }
) {
  const { service } = await params;

  const body = await request.json();
  const { userId, credentialId, selectedTables, syncConfig } = body;

  if (!userId) {
    return NextResponse.json({ error: 'userId required' }, { status: 400 });
  }

  if (!credentialId || !Array.isArray(selectedTables)) {
    return NextResponse.json({ error: 'credentialId and selectedTables[] required' }, { status: 400 });
  }

  // Validate limits
  const MAX_TABLES = 20;
  const MAX_ROWS_PER_TABLE = 500;

  if (selectedTables.length > MAX_TABLES) {
    return NextResponse.json({ 
      error: `Maximum ${MAX_TABLES} tables allowed. You selected ${selectedTables.length}.` 
    }, { status: 400 });
  }

  // Build sync config with defaults
  const finalSyncConfig: Record<string, any> = {};
  for (const table of selectedTables) {
    finalSyncConfig[table] = {
      enabled: true,
      rowLimit: Math.min(
        syncConfig?.[table]?.rowLimit || MAX_ROWS_PER_TABLE, 
        MAX_ROWS_PER_TABLE
      ),
      includeAggregations: syncConfig?.[table]?.includeAggregations ?? true,
      includeSampleRows: syncConfig?.[table]?.includeSampleRows ?? true,
    };
  }

  // Update credential metadata
  const { data: current } = await supabaseAdmin
    .from('user_credentials')
    .select('metadata')
    .eq('id', credentialId)
    .eq('user_id', userId)
    .single();

  if (!current) {
    return NextResponse.json({ error: 'Credential not found' }, { status: 404 });
  }

  const updatedMetadata = {
    ...(current.metadata as Record<string, any> || {}),
    selected_tables: selectedTables,
    sync_config: finalSyncConfig,
    tables_selected_at: new Date().toISOString(),
  };

  await supabaseAdmin
    .from('user_credentials')
    .update({ metadata: updatedMetadata, updated_at: new Date().toISOString() })
    .eq('id', credentialId);

  // Trigger selective sync
  try {
    const queueName = `${service}-polling`;
    const queue = new Queue(queueName, { connection: getRedisConnection() });
    await queue.add(`${service}-selective-sync-${credentialId}`, {
      credentialId,
      userId,
      serviceType: service,
      jobType: 'full_sync',
      triggeredAt: new Date().toISOString(),
    }, { priority: 1 });

    console.log(`[Tables API] Enqueued selective sync for ${service} with ${selectedTables.length} tables`);
  } catch (e) {
    console.warn('[Tables API] Queue not available:', e);
  }

  return NextResponse.json({
    success: true,
    selectedTables,
    syncConfig: finalSyncConfig,
    message: `${selectedTables.length} tables selected. Sync starting...`,
  });
}