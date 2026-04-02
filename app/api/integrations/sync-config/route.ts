// app/api/integrations/sync-config/route.ts
/**
 * Sync Configuration API
 *
 * Reads and writes the user's sync schedule configuration.
 * Stored in user_credentials.metadata.sync_schedule
 *
 * GET  /api/integrations/sync-config?userId=X&credentialId=Y
 *   → Returns { syncSchedule, syncStatus }
 *
 * PUT  /api/integrations/sync-config
 *   Body: { userId, credentialId, serviceType, syncSchedule }
 *   → Merges syncSchedule into metadata, updates next_sync_at
 *
 * PARADIGM:
 *   The polling-scheduler checks metadata.sync_schedule.enabled before
 *   enqueuing any automatic sync job. If not enabled, the credential
 *   is skipped. The user's interval_minutes overrides the adaptive default.
 *
 *   Workers (oracle-polling, mysql-polling, etc.) are NOT affected.
 *   They execute jobs the same way — only the scheduling trigger changes.
 */

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

// ============================================================================
// GET — Read current sync config + status
// ============================================================================

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const userId = sp.get('userId');
  const credentialId = sp.get('credentialId');
  const serviceType = sp.get('serviceType');

  if (!userId) {
    return NextResponse.json({ error: 'userId required' }, { status: 400 });
  }

  // ── PATH A: Read from api_connections (OAuth services) ──
  if (serviceType && !credentialId) {
    const { data: conn, error } = await supabaseAdmin
      .from('api_connections')
      .select('data')
      .eq('user_id', userId)
      .eq('service_type', serviceType)
      .single();

    if (error || !conn) {
      return NextResponse.json({ error: 'Connection not found' }, { status: 404 });
    }

    const connData = (conn.data as Record<string, any>) || {};
    return NextResponse.json({
      output_folder: connData.output_folder || null,
      connectionData: connData,
      syncStatus: {
        last_full_sync: connData.last_full_sync || null,
        last_incremental_sync: connData.last_incremental_sync || null,
        adaptive_interval_minutes: connData.adaptive_interval_minutes || null,
      },
    });
  }

  // ── PATH B: Read from user_credentials (DB services) ──
  if (!credentialId) {
    return NextResponse.json({ error: 'credentialId or serviceType required' }, { status: 400 });
  }

  const { data, error } = await supabaseAdmin
    .from('user_credentials')
    .select('metadata, next_sync_at')
    .eq('id', credentialId)
    .eq('user_id', userId)
    .single();

  if (error || !data) {
    return NextResponse.json({ error: 'Credential not found' }, { status: 404 });
  }

  const meta = data.metadata || {};

  return NextResponse.json({
    output_folder: meta.output_folder || null,
    syncSchedule: meta.sync_schedule || null,
    syncStatus: {
      last_full_sync: meta.last_full_sync || null,
      last_incremental_sync: meta.last_incremental_sync || null,
      last_sync_stats: meta.last_sync_stats || null,
      adaptive_interval_minutes: meta.adaptive_interval_minutes || null,
      next_sync_at: data.next_sync_at || null,
    },
  });
}

// ============================================================================
// PUT — Save sync config
// ============================================================================

export async function PUT(request: NextRequest) {
  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { userId, credentialId, serviceType, syncSchedule, dataUpdate } = body;

  // ── PATH A: Update api_connections.data (OAuth services) ──
  if (userId && serviceType && dataUpdate && !credentialId) {
    const { data: conn } = await supabaseAdmin
      .from('api_connections')
      .select('data')
      .eq('user_id', userId)
      .eq('service_type', serviceType)
      .single();

    if (!conn) {
      return NextResponse.json({ error: 'Connection not found' }, { status: 404 });
    }

    const merged = { ...((conn.data as Record<string, any>) || {}), ...dataUpdate };

    const { error } = await supabaseAdmin
      .from('api_connections')
      .update({ data: merged, updated_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('service_type', serviceType);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      message: `Updated ${serviceType} connection data`,
    });
  }

  // ── PATH B: Update user_credentials sync schedule (DB services) ──
  if (!userId || !credentialId || !syncSchedule) {
    return NextResponse.json(
      { error: 'userId, credentialId, and syncSchedule required' },
      { status: 400 }
    );
  }

  // Validate syncSchedule
  const isEnabled = !!syncSchedule.enabled;
  const validSchedule = {
    enabled: isEnabled,
    interval_minutes: isEnabled
      ? Math.max(5, syncSchedule.interval_minutes || 30)
      : 0,
    transaction_type: ['SNAPSHOT', 'UPDATE', 'APPEND'].includes(syncSchedule.transaction_type)
      ? syncSchedule.transaction_type
      : 'UPDATE',
    configured_at: syncSchedule.configured_at || new Date().toISOString(),
    configured_by: 'user',
  };

  // ── 1. Read current metadata ──
  const { data: current, error: readErr } = await supabaseAdmin
    .from('user_credentials')
    .select('metadata')
    .eq('id', credentialId)
    .eq('user_id', userId)
    .single();

  if (readErr || !current) {
    return NextResponse.json({ error: 'Credential not found' }, { status: 404 });
  }

  // ── 2. Merge sync_schedule into metadata ──
  const updatedMeta = {
    ...(current.metadata || {}),
    sync_schedule: validSchedule,
    // Override adaptive interval with user's choice
    adaptive_interval_minutes: validSchedule.interval_minutes,
  };

  // ── 3. Compute next_sync_at if enabled ──
  let nextSyncAt: string | null = null;
  if (validSchedule.enabled) {
    const jitter = Math.floor(Math.random() * 60_000); // up to 1 min jitter
    const delayMs = validSchedule.interval_minutes * 60 * 1000 + jitter;
    nextSyncAt = new Date(Date.now() + delayMs).toISOString();
  }

  // ── 4. Update credential ──
  const updatePayload: Record<string, any> = { metadata: updatedMeta };
  if (nextSyncAt) {
    updatePayload.next_sync_at = nextSyncAt;
  } else {
    // If disabled, set next_sync_at far in the future to prevent scheduler picking it up
    updatePayload.next_sync_at = new Date('2099-01-01T00:00:00Z').toISOString();
  }

  const { error: updateErr } = await supabaseAdmin
    .from('user_credentials')
    .update(updatePayload)
    .eq('id', credentialId)
    .eq('user_id', userId);

  if (updateErr) {
    console.error('[SyncConfig] Update error:', updateErr);
    return NextResponse.json({ error: updateErr.message }, { status: 500 });
  }

  return NextResponse.json({
    success: true,
    syncSchedule: validSchedule,
    nextSyncAt,
    message: validSchedule.enabled
      ? `Sync scheduled every ${validSchedule.interval_minutes} minutes`
      : 'Automatic sync disabled — manual trigger only',
  });
}