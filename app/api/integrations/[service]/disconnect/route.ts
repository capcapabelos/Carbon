// app/api/integrations/[service]/disconnect/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { Queue } from 'bullmq';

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
const SERVICES_WITH_CLEANUP: Record<string, string> = {
  oracle: 'oracle-polling',
  postgresql: 'postgresql-polling',
  mysql: 'mysql-polling',
  supabase: 'supabase-polling',
  sqlserver: 'sqlserver-polling',
};

const ALL_SERVICES = [...OAUTH_SERVICES, ...CREDENTIAL_SERVICES];

/**
 * Encola un job de cleanup para que el worker borre los data_signals
 * asociados a este servicio/usuario.
 */
async function enqueueCleanup(service: string, userId: string): Promise<void> {
  const queueName = SERVICES_WITH_CLEANUP[service];
  if (!queueName) return;

  try {
    const { getRedisConnection } = await import('@/lib/queues/redis');
    const queue = new Queue(queueName, { connection: getRedisConnection() });

    await queue.add(`${service}-cleanup-${userId}`, {
      userId,
      serviceType: service,
      jobType: 'cleanup',
      credentialId: '',
      triggeredAt: new Date().toISOString(),
    }, {
      priority: 1,
      removeOnComplete: true,
    });

    console.log(`[Disconnect] Enqueued cleanup job for ${service}/${userId}`);
  } catch (err: any) {
    // Don't fail disconnect if cleanup enqueue fails
    console.error(`[Disconnect] Failed to enqueue cleanup for ${service}:`, err.message);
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

    // 2. Enqueue cleanup → worker borra data_signals de este servicio
    await enqueueCleanup(service, userId);

    return NextResponse.json({
      success: true,
      message: `${service} disconnected successfully`,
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