// app/api/integrations/[service]/disconnect/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

// OAuth services → api_connections
const OAUTH_SERVICES = [
  'shopify', 'calendar', 'outlook', 'facebook', 'gmail', 'drive', 'notion', 'slack',
  'box',
];

// Credential services → user_credentials
const CREDENTIAL_SERVICES = [
  'oracle', 'mysql', 'postgresql', 'supabase', 'sqlserver', 'dynamodb', 'mongodb', 'redis', 'discord',
  'cloudflare', 'hubspot', 'figma',
];

// Services that persist data_signals (polling workers, inline ingestion, OR cloud API workers)
const SERVICES_WITH_DATA_SIGNALS = [
  // Database polling
  'oracle', 'postgresql', 'mysql', 'supabase', 'sqlserver',
  // Storage
  'box',
  // Cloud API services (v2.1)
  'cloudflare', 'hubspot', 'figma',
];

const ALL_SERVICES = [...OAUTH_SERVICES, ...CREDENTIAL_SERVICES];

// Cloud API services use source_table like '{service}_*' and source_id like '{service}:{userId}:*'
const CLOUD_API_SERVICES = new Set(['cloudflare', 'hubspot', 'figma', 'box']);

/**
 * Deletes data_signals for a service/user.
 * 
 * Supports three patterns:
 * - DB services:    source_id LIKE '{service}:{userId}:%'
 * - Box:            source_table LIKE 'box_%'
 * - Cloud API:      source_id LIKE '{service}:{userId}:%'
 */
async function cleanupDataSignals(service: string, userId: string): Promise<number> {
  if (!SERVICES_WITH_DATA_SIGNALS.includes(service)) return 0;

  try {
    let signals: { id: string }[] | null = null;

    if (CLOUD_API_SERVICES.has(service)) {
      // Cloud API + Box: source_id pattern is '{service}:{userId}:{resourceKey}'
      const { data } = await supabaseAdmin
        .from('data_signals')
        .select('id')
        .eq('user_id', userId)
        .like('source_id', `${service}:${userId}:%`);
      signals = data;
    } else {
      // DB services: source_id like '{service}:{userId}:{table}:{rowId}'
      const { data } = await supabaseAdmin
        .from('data_signals')
        .select('id')
        .eq('user_id', userId)
        .like('source_id', `${service}:${userId}:%`);
      signals = data;
    }

    if (!signals || signals.length === 0) return 0;

    // Batch delete in chunks of 100
    for (let i = 0; i < signals.length; i += 100) {
      const batch = signals.slice(i, i + 100).map(s => s.id);
      await supabaseAdmin.from('data_signals').delete().in('id', batch);
    }

    console.log(`[Disconnect] Cleaned up ${signals.length} data_signals for ${service}/${userId}`);
    return signals.length;
  } catch (err: any) {
    console.error(`[Disconnect] Failed to cleanup data_signals for ${service}:`, err.message);
    return 0;
  }
}

/**
 * For Box: also clear the cached discovery/selection from api_connections.data
 */
async function cleanupBoxMetadata(userId: string): Promise<void> {
  try {
    await supabaseAdmin
      .from('api_connections')
      .update({
        data: null,
        connection_status: 'disconnected',
      })
      .eq('user_id', userId)
      .eq('service_type', 'box');
  } catch {
    // Non-critical
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ service: string }> }
) {
  try {
    const { service: rawService } = await context.params;
    const service = rawService.toLowerCase();

    if (!ALL_SERVICES.includes(service)) {
      return NextResponse.json(
        { success: false, error: `Service "${service}" not recognized` },
        { status: 400 }
      );
    }

    let userId: string | null = null;
    try {
      const body = await request.json();
      userId = body.userId;
    } catch {
      userId = request.nextUrl.searchParams.get('userId');
    }

    if (!userId) {
      return NextResponse.json(
        { success: false, error: 'User ID is required' },
        { status: 400 }
      );
    }

    const isOAuth = OAUTH_SERVICES.includes(service);
    const tableName = isOAuth ? 'api_connections' : 'user_credentials';

    // 1. Service-specific cleanup
    if (service === 'box') {
      await cleanupBoxMetadata(userId);
    }

    // 2. Delete credential/connection
    const { error: deleteError } = await supabaseAdmin
      .from(tableName)
      .delete()
      .eq('user_id', userId)
      .eq('service_type', service);

    if (deleteError) {
      console.error(`[Disconnect] Error deleting ${service}:`, deleteError);
      return NextResponse.json(
        { success: false, error: 'Failed to disconnect' },
        { status: 500 }
      );
    }

    // 3. Cleanup data_signals
    const deletedCount = await cleanupDataSignals(service, userId);

    console.log(`[Disconnect] ✅ ${service} disconnected for ${userId} (${deletedCount} signals cleaned)`);

    return NextResponse.json({
      success: true,
      message: `${service} disconnected successfully`,
      cleanedUp: deletedCount,
    });

  } catch (error: any) {
    console.error('[Disconnect] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ service: string }> }
) {
  return DELETE(request, context);
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}