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
];

// Credential services → user_credentials
const CREDENTIAL_SERVICES = [
  'oracle', 'mysql', 'postgresql', 'supabase', 'sqlserver', 'dynamodb', 'mongodb', 'redis', 'discord',
];

// Services that have polling workers with data_signals to clean up
const SERVICES_WITH_POLLING = [
  'oracle', 'postgresql', 'mysql', 'supabase', 'sqlserver',
];

const ALL_SERVICES = [...OAUTH_SERVICES, ...CREDENTIAL_SERVICES];

/**
 * Directly deletes data_signals for a service/user.
 * 
 * Previous approach enqueued a cleanup job to the polling worker, but that
 * failed because:
 * 1. credentialId was empty string → processJob threw before reaching cleanup handler
 * 2. The credential was already deleted, so even with a valid ID the worker
 *    couldn't look it up
 * 
 * Direct deletion is simpler and more reliable.
 */
async function cleanupDataSignals(service: string, userId: string): Promise<number> {
  if (!SERVICES_WITH_POLLING.includes(service)) return 0;

  try {
    const sourcePattern = `${service}:${userId}:%`;

    // First get count for logging
    const { data: signals } = await supabaseAdmin
      .from('data_signals')
      .select('id')
      .eq('user_id', userId)
      .like('source_id', sourcePattern);

    if (!signals || signals.length === 0) return 0;

    // Delete in batches of 100
    for (let i = 0; i < signals.length; i += 100) {
      const batch = signals.slice(i, i + 100).map(s => s.id);
      await supabaseAdmin.from('data_signals').delete().in('id', batch);
    }

    console.log(`[Disconnect] Cleaned up ${signals.length} data_signals for ${service}/${userId}`);
    return signals.length;
  } catch (err: any) {
    // Don't fail disconnect if cleanup fails
    console.error(`[Disconnect] Failed to cleanup data_signals for ${service}:`, err.message);
    return 0;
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

    // 1. Delete credential/connection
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

    // 2. Cleanup data_signals directly (no worker needed)
    const deletedCount = await cleanupDataSignals(service, userId);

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