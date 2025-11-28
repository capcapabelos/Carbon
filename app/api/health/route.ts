// app/api/health/route.ts
/**
 * Health Check Endpoint
 * Provides detailed health status for monitoring systems
 */

import { NextResponse } from 'next/server';
import { performHealthCheck, getSimpleHealthStatus } from '@/lib/monitoring/health-check';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/health
 * Returns comprehensive health status
 */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const simple = url.searchParams.get('simple') === 'true';
    
    if (simple) {
      // Simple health check for load balancers
      const status = await getSimpleHealthStatus();
      
      return NextResponse.json(status, {
        status: status.status === 'ok' ? 200 : 503,
      });
    }
    
    // Detailed health check
    const health = await performHealthCheck();
    
    const statusCode = 
      health.status === 'healthy' ? 200 :
      health.status === 'degraded' ? 200 :
      503;
    
    return NextResponse.json(health, {
      status: statusCode,
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    });
  } catch (error) {
    console.error('Error performing health check:', error);
    
    return NextResponse.json(
      {
        status: 'unhealthy',
        timestamp: new Date().toISOString(),
        error: error instanceof Error ? error.message : 'Health check failed',
      },
      { status: 503 }
    );
  }
}
